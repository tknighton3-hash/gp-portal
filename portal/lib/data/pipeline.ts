import "server-only";
import { unzipSync, strFromU8 } from "fflate";
import { drivePrefix, graphToken } from "@/lib/docs/source";
import { GRAPH } from "@/lib/sync/graph";
import { unescapeHtml } from "@/lib/sync/parse";
import type { Viewer } from "@/lib/viewer";
import { db } from "@/lib/supabase/admin";
import firstSeen from "./pipeline-first-seen.json";

/**
 * The "Pipeline Summary" sheet of Trey's GPE_Manager Pipeline workbook, read
 * from OneDrive on each visit so the tab always matches the workbook. Only this
 * one sheet is read; nothing else in the workbook reaches the page.
 */

// Relative to the OneDrive root. PIPELINE_WORKBOOK_PATH overrides it if the file moves.
const DEFAULT_PATH = "GPE Projects/Manager Pipeline/GPE_Manager Pipeline.xlsx";
const SHEET = "Pipeline Summary";

// Columns clients don't see: Trey's ratings and his candid comments. Take a
// name out of this list to show that column to clients too.
import { comparePriority } from "@/lib/pipeline-sort";
export { comparePriority };

export const CLIENT_HIDDEN_PIPELINE_COLUMNS = ["Priority", "Other"];

export type PipelineCell = string | number | null;
export type PipelineRow = {
  cells: PipelineCell[];
  firmId: number | null; // the GP's portal page, when the sheet's name matches one
  dateEstimate: "deal" | "firm" | null; // Date is our estimate, of the deal/fund or only of the firm
  dateBasis: string | null; // what the estimate rests on (admin only)
};
export type Pipeline = {
  columns: string[];
  rows: PipelineRow[];
  key: { label: string; meaning: string }[]; // the priority key above the table
  updatedAt: string | null;
};

/** The whole workbook from OneDrive, fetched fresh, with when it was last saved. */
export async function readWorkbook(): Promise<{ bytes: Uint8Array; updatedAt: string | null }> {
  const path = (process.env.PIPELINE_WORKBOOK_PATH || DEFAULT_PATH).split("/").map(encodeURIComponent).join("/");
  const auth = { authorization: `Bearer ${await graphToken()}` };
  const meta = await fetch(`${GRAPH}/${drivePrefix()}/root:/${path}?$select=lastModifiedDateTime`, { headers: auth, cache: "no-store" });
  const res = await fetch(`${GRAPH}/${drivePrefix()}/root:/${path}:/content`, { headers: auth, cache: "no-store" });
  if (!res.ok) throw new Error(`Couldn't read the pipeline workbook from OneDrive (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const updatedAt = meta.ok ? ((await meta.json()) as { lastModifiedDateTime?: string }).lastModifiedDateTime ?? null : null;
  return { bytes, updatedAt };
}

/** Reads one sheet of the workbook: "Pipeline Summary" by default, or "Big Recent Fund I's". */
export async function readPipeline(
  v: Viewer,
  sheet: string | RegExp = SHEET,
  // Columns clients don't see on this sheet.
  clientHidden: string[] = CLIENT_HIDDEN_PIPELINE_COLUMNS,
  keyForClients = false, // show the sheet's priority key to clients too
): Promise<Pipeline> {
  const { bytes, updatedAt } = await readWorkbook();
  const grid = readSheet(bytes, sheet);

  // The table starts at the row with "Priority" and "Project" (or "Firm"); the key sits above it.
  const head = grid.findIndex((r) => r.includes("Priority") && (r.includes("Project") || r.includes("Firm")));
  if (head < 0) throw new Error(`The "${sheet}" sheet has no header row with Priority and Project`);
  const first = grid[head].findIndex((c) => c !== null && c !== "");
  const last = grid[head].length - 1 - [...grid[head]].reverse().findIndex((c) => c !== null && c !== "");
  const prioCol = grid[head].indexOf("Priority");
  const columns = grid[head].slice(first, last + 1).map((c) => String(c ?? "").trim().replace(/\s+/g, " "));
  // The firm names sit right after Priority. If that heading was overtyped in the sheet, keep calling it Firm.
  if (!columns.includes("Firm") && columns[prioCol - first + 1] !== undefined) columns[prioCol - first + 1] = "Firm";

  const key = grid.slice(0, head)
    // Each key row is a label then its meaning, wherever they sit; the "Key" heading cell is skipped.
    .map((r) => r.map((c) => String(c ?? "").trim()).filter((c) => c && c.toLowerCase() !== "key"))
    .map((c) => ({ label: c[0] ?? "", meaning: c[1] ?? "" }))
    .filter((k) => k.label && k.meaning);

  let rows = grid.slice(head + 1)
    .map((r) => columns.map((_, i) => r[first + i] ?? null))
    .filter((r) => r.some((c) => c !== null && c !== ""));
  // Priority 1 first, then 2, 3…; text priorities after the numbers, as Excel's A→Z sort does.
  // Rows with the same priority keep the workbook's order.
  const p = columns.indexOf("Priority");
  rows = rows.map((r, i) => ({ r, i })).sort((a, b) => comparePriority(a.r[p], b.r[p]) || a.i - b.i).map((x) => x.r);

  // Excel stores dates as day numbers; show them as dates.
  const d = columns.findIndex((c) => /\bdate\b/i.test(c)); // "Date" or "Initial Review Date"
  if (d >= 0) for (const r of rows) if (typeof r[d] === "number") r[d] = excelDate(r[d] as number);

  // Link each firm to its GP page, and where the sheet has no date, use our
  // estimate of when Trey first saw the deal or fund (a date in the sheet wins).
  const f = columns.indexOf("Firm"), pr = columns.indexOf("Project");
  const est = new Map((firstSeen as FirstSeen[]).map((e) => [seenKey(e.firm, e.project), e]));
  const byName = await firmsByName();
  const visible = v.kind === "client" ? await clientVisibleFirms() : null;
  const out: PipelineRow[] = rows.map((cells) => {
    const name = String(cells[f] ?? "").trim();
    const e = est.get(seenKey(name, String(cells[pr] ?? "")));
    let firmId = e?.firmId ?? byName.get(name.toLowerCase()) ?? null;
    if (firmId && visible && !visible.has(firmId)) firmId = null;
    let dateEstimate: PipelineRow["dateEstimate"] = null, dateBasis: string | null = null;
    // Trey now fills in Initial Review Date himself and leaves some rows blank on purpose
    // (GPs that may not be raising now), so our estimates are off unless USE_DATE_ESTIMATES is set.
    if (USE_DATE_ESTIMATES && d >= 0 && (cells[d] === null || cells[d] === "") && e?.firstSeen) {
      cells[d] = e.firstSeen;
      dateEstimate = e.level === "deal/fund" ? "deal" : "firm";
      dateBasis = v.kind === "admin" ? e.basis : null;
    }
    return { cells, firmId, dateEstimate, dateBasis };
  });

  if (v.kind === "client") {
    const keep = columns.map((c) => !clientHidden.includes(c));
    return {
      columns: columns.filter((_, i) => keep[i]),
      rows: out.map((r) => ({ ...r, cells: r.cells.filter((_, i) => keep[i]) })),
      key: keyForClients ? key : [],
      updatedAt,
    };
  }
  return { columns, rows: out, key, updatedAt };
}

const USE_DATE_ESTIMATES = false;

type FirstSeen = { firm: string; project: string; firmId: number | null; firstSeen: string | null; level: string | null; basis: string | null };
const seenKey = (firm: string, project: string) => `${firm.trim().toLowerCase()}|${project.trim().toLowerCase()}`;

/** Portal GPs by exact name, for sheet rows added after the estimates were made. */
async function firmsByName(): Promise<Map<string, number>> {
  const map = new Map<string, number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("firms").select("id, name").not("folder_path", "is", null).order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) if (!map.has(r.name.toLowerCase())) map.set(r.name.toLowerCase(), r.id);
    if ((data ?? []).length < 1000) return map;
  }
}

async function clientVisibleFirms(): Promise<Set<number>> {
  const ids = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("firms").select("id").eq("hidden_from_clients", false).order("id").range(from, from + 999);
    if (error) throw error;
    for (const r of data ?? []) ids.add(r.id);
    if ((data ?? []).length < 1000) return ids;
  }
}

function excelDate(n: number): string {
  return new Date(Math.round((n - 25569) * 86400000)).toISOString().slice(0, 10);
}

/**
 * One worksheet of an .xlsx as a grid of values (strings and numbers). `name` is the
 * sheet's exact name, or a pattern so a renamed tab (e.g. "Planned Travel" → "TK Travel")
 * still loads; an exact name match wins over the pattern.
 */
export function readSheet(bytes: Uint8Array, name: string | RegExp): PipelineCell[][] {
  const files = unzipSync(bytes);
  const text = (p: string) => (files[p] ? strFromU8(files[p]) : "");
  const attr = (tag: string, a: string) => tag.match(new RegExp(`\\b${a}="([^"]*)"`))?.[1];

  const tags = [...text("xl/workbook.xml").matchAll(/<sheet\b[^>]*>/g)].map((m) => m[0]);
  const sheetName = (t: string) => unescapeHtml(attr(t, "name") ?? "");
  const sheetTag = typeof name === "string"
    ? tags.find((t) => sheetName(t) === name)
    : tags.find((t) => name.test(sheetName(t)));
  if (!sheetTag) throw new Error(`The workbook has no "${name}" sheet (its tabs: ${tags.map(sheetName).join(", ")})`);
  const rid = attr(sheetTag, "r:id");
  const rel = [...text("xl/_rels/workbook.xml.rels").matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0])
    .find((t) => attr(t, "Id") === rid);
  const target = attr(rel ?? "", "Target") ?? "";
  const sheetPath = target.startsWith("/") ? target.slice(1) : `xl/${target}`;

  const tText = (xml: string) => [...xml.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map((m) => unescapeHtml(m[1])).join("");
  const shared = [...text("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => tText(m[1]));

  const grid: PipelineCell[][] = [];
  for (const row of text(sheetPath).matchAll(/<row\b[^>]*?(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(row[0], "r")) - 1;
    const cells: PipelineCell[] = [];
    for (const c of (row[1] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = attr(c[1], "r") ?? "";
      const col = ref.replace(/\d+$/, "").split("").reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
      const t = attr(c[1], "t");
      const inner = c[2] ?? "";
      const v = inner.match(/<v>([\s\S]*?)<\/v>/)?.[1];
      let val: PipelineCell = null;
      if (t === "s" && v !== undefined) val = shared[Number(v)] ?? null;
      else if (t === "inlineStr") val = tText(inner);
      else if (t === "str" || t === "e") val = v !== undefined ? unescapeHtml(v) : null;
      else if (t === "b") val = v === "1" ? "TRUE" : "FALSE";
      else if (v !== undefined) val = Number(v);
      cells[col] = val;
    }
    grid[r] = Array.from(cells, (x) => x ?? null);
  }
  return Array.from(grid, (x) => x ?? []);
}
