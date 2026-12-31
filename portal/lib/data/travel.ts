import "server-only";
import { readSheet, readWorkbook } from "./pipeline";

/**
 * The "Planned Travel" sheet of the pipeline workbook, read live. The sheet is a
 * few titled tables stacked down the page (a title row, a heading row, then rows
 * until a blank line), plus one-line notes. Shown as-is, in the sheet's order.
 */
export type TravelBlock =
  | { kind: "table"; title: string | null; columns: string[]; rows: string[][] }
  | { kind: "note"; text: string };

// The tab has been "Planned Travel" and "TK Travel"; any tab with "travel" in its name works.
const SHEET = /travel/i;
const text = (c: unknown) => (c === null || c === undefined ? "" : String(c)).replace(/\r\n?/g, "\n").trim();

export async function readTravel(): Promise<{ blocks: TravelBlock[]; updatedAt: string | null }> {
  const { bytes, updatedAt } = await readWorkbook();
  const grid = readSheet(bytes, SHEET).map((r) => r.map(text));
  const width = Math.max(0, ...grid.map((r) => r.length));
  const used = Array.from({ length: width }, (_, j) => grid.some((r) => r[j])); // columns with anything in them
  const rows = grid.map((r) => r.filter((_, j) => used[j]));

  const blocks: TravelBlock[] = [];
  let title: string | null = null;
  let table: Extract<TravelBlock, { kind: "table" }> | null = null;
  for (const r of rows) {
    const filled = r.filter(Boolean);
    if (filled.length === 0) {
      if (table) blocks.push(table);
      else if (title) blocks.push({ kind: "note", text: title }); // a lone line with no table under it
      table = null; title = null; continue;
    }
    if (table) { table.rows.push(table.columns.map((_, j) => r[j] ?? "")); continue; }
    if (filled.length === 1) {
      // A lone cell: the title of the table below it, or a standalone note.
      if (title) blocks.push({ kind: "note", text: title });
      title = filled[0];
      continue;
    }
    // A heading row starts a table.
    const last = r.length - 1 - [...r].reverse().findIndex(Boolean);
    table = { kind: "table", title, columns: r.slice(0, last + 1), rows: [] };
    title = null;
  }
  if (table) blocks.push(table);
  if (title) blocks.push({ kind: "note", text: title });
  return { blocks, updatedAt };
}
