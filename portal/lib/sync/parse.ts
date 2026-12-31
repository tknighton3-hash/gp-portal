import "server-only";
import { unzipSync, strFromU8 } from "fflate";
import PostalMime from "postal-mime";

/**
 * Reads Trey's Word notes and saved emails the same way ingest/scan.py does,
 * so the hourly sync and the first full scan produce the same records.
 */

export const TOP_FOLDERS: Record<string, "PE" | "VC"> = { "PE Prelim DD": "PE", "VC Prelim DD": "VC" };
const SKIP_FILES = new Set([".ds_store", "desktop.ini"]);

export const LINKEDIN_RE = /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[A-Za-z0-9\-_%]+\/?/gi;
// Lines that start a meeting entry: '8-13-24 Zoom with Matt Morris', '11/10/26 Meeting in Munich'
const MEETING_RE = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})\s+(.{3,200})$/;
const MEETING_WORDS = /\b(zoom|call|meeting|met|coffee|lunch|dinner|teams|breakfast|drinks|chat|visit)\b/i;
// A folder below the GP folder whose name contains the word "NDA" holds NDA
// material: "NDA", "Dataroom (NDA)", "NDA-Clyde", "Project Vulcan (NDA)".
const NDA_FOLDER_RE = /(^|[^a-z0-9])nda([^a-z0-9]|$)/i;

// A folder below the GP folder that holds Trey's notes: "2026 Notes", "2022 - 2023 Notes".
const NOTES_FOLDER_RE = /(^|[^a-z])notes?([^a-z]|$)/i;

export function skipFile(name: string): boolean {
  return SKIP_FILES.has(name.toLowerCase()) || name.startsWith("~$") || name.startsWith(".");
}

export type FileFacts = {
  firmPath: string; // "PE Prelim DD/Trivara"
  gpType: "PE" | "VC";
  ext: string;
  isNda: boolean;
  isInternalNote: boolean;
};

/** Facts about a file from its path relative to the base folder, or null if it
 *  isn't inside a GP folder under one of the two top folders. */
export function fileFacts(relPath: string): FileFacts | null {
  const parts = relPath.split("/");
  if (parts.length < 3) return null; // a file directly in a top folder belongs to no GP
  const gpType = TOP_FOLDERS[parts[0]];
  if (!gpType) return null;
  const name = parts[parts.length - 1];
  if (skipFile(name)) return null;
  if (parts.slice(1, -1).some((p) => p.startsWith("."))) return null;
  const sub = parts.slice(2, -1); // folders between the GP folder and the file
  const isNda = sub.some((p) => NDA_FOLDER_RE.test(p));
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  // Trey's own note: a Word file at the top of the GP folder, or in a notes folder
  // such as "2026 Notes" or "2024 and 2025 Notes" (Bloom), outside NDA.
  const isInternalNote = ext === "docx" && !isNda && (sub.length === 0 || sub.every((p) => NOTES_FOLDER_RE.test(p)));
  return { firmPath: parts.slice(0, 2).join("/"), gpType, ext, isNda, isInternalNote };
}

/** Firm name and pre-firm flag from a GP folder name, as scan.py does. */
/** GP folders that aren't GPs (Trey: "Acanthus is a placement agent, not a GP"). The sync skips them,
 *  and any folder Trey marks "(placement agent)" in its name. */
export const isNotGpFolder = (firmPath: string) => {
  const folder = (firmPath.split("/")[1] ?? "").normalize("NFC").toLowerCase().trim();
  return /\bplacement agent\b/.test(folder) || folder === "acanthus" || folder.startsWith("acanthus ");
};

export function firmFromFolder(folder: string): { name: string; isPreFirm: boolean } {
  const n = folder.trim();
  const isPreFirm = n.startsWith("(") && n.endsWith(")");
  return { name: n.replace(/^\(+|\)+$/g, "").trim(), isPreFirm };
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
export function unescapeHtml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(cp) && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** Paragraph lines of a .docx, plus its relationships file (hyperlink targets live there). */
export function docxLines(buf: Uint8Array): { lines: string[]; rels: string } {
  const files = unzipSync(buf, {
    filter: (f) => f.name === "word/document.xml" || f.name === "word/_rels/document.xml.rels",
  });
  const doc = files["word/document.xml"];
  if (!doc) throw new Error("not a Word document");
  let xml = strFromU8(doc);
  xml = xml.replaceAll("</w:p>", "\n").replace(/<w:tab\/>/g, " ");
  const text = unescapeHtml(xml.replace(/<[^>]+>/g, ""));
  const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
  const relsBytes = files["word/_rels/document.xml.rels"];
  return { lines, rels: relsBytes ? unescapeHtml(strFromU8(relsBytes)) : "" };
}

export function parseDate(m: string, d: string, y: string): string | null {
  let year = parseInt(y, 10);
  if (year < 100) year += 2000;
  const month = parseInt(m, 10);
  const day = parseInt(d, 10);
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) return null;
  return dt.toISOString().slice(0, 10);
}

export type NoteFacts = {
  text: string;
  links: { url: string; context: string }[];
  meetings: { date: string; title: string }[];
};

/** LinkedIn links and dated meeting lines from one note. `seen` holds
 *  lower-cased links already found in this firm's other notes. */
export function parseNote(buf: Uint8Array, seen: Set<string>): NoteFacts {
  const { lines, rels } = docxLines(buf);
  const links: NoteFacts["links"] = [];
  const meetings: NoteFacts["meetings"] = [];
  const addLink = (url: string, context: string) => {
    const key = url.toLowerCase().replace(/\/+$/, "");
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ url: url.replace(/\/+$/, ""), context: context.slice(0, 300) });
  };
  lines.forEach((line, i) => {
    for (const url of line.match(LINKEDIN_RE) ?? []) addLink(url, lines[i + 1] ?? "");
    const m = MEETING_RE.exec(line);
    if (m && MEETING_WORDS.test(m[4])) {
      const d = parseDate(m[1], m[2], m[3]);
      if (d) meetings.push({ date: d, title: m[4].slice(0, 200) });
    }
  });
  for (const url of rels.match(LINKEDIN_RE) ?? []) addLink(url, "");
  // Notes are kept newest first, so the top dated line is the latest meeting. A later
  // date further down is a plan or a typo, not a meeting that happened after it.
  const top = meetings[0]?.date;
  return { text: lines.join("\n"), links, meetings: top ? meetings.filter((m) => m.date <= top) : meetings };
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** The date as written in the email's own Date header (its own time zone, like scan.py). */
function headerDate(raw: string | undefined): string | null {
  const m = /(\d{1,2})\s+([A-Za-z]{3})[a-z]*\s+(\d{2,4})/.exec(raw || "");
  if (!m) return null;
  const month = MONTHS[m[2].toLowerCase()];
  return month ? parseDate(String(month), m[1], m[3]) : null;
}

export type EmailFacts = { date: string | null; subject: string; sender: string; body: string; text: string };

export async function parseEmail(buf: Uint8Array): Promise<EmailFacts> {
  const msg = await PostalMime.parse(buf);
  const rawDate = msg.headers.find((h) => h.key === "date")?.value;
  const date = headerDate(rawDate) ?? (msg.date ? new Date(msg.date).toISOString().slice(0, 10) : null);
  const subject = (msg.subject || "").trim();
  const sender = msg.from?.name || msg.from?.address || "";
  let body = msg.text || "";
  if (!body && msg.html) {
    body = unescapeHtml(msg.html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " "));
  }
  body = body.replace(/\n\s*\n+/g, "\n\n").replace(/[ \t]+/g, " ").trim();
  return { date, subject, sender, body, text: `From: ${sender}\nDate: ${date}\nSubject: ${subject}\n\n${body}` };
}
