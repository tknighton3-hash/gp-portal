// Pipeline ordering shared by the server (default order) and the browser (column menus).
export type PipelineCell = string | number | null;

export const isBlank = (x: PipelineCell) => x === null || (typeof x === "string" && (x.trim() === "" || x.trim() === "---"));

/** The sheet's priority order: numbers ascending, then text in code-point order, then blanks. */
export function comparePriority(a: PipelineCell, b: PipelineCell): number {
  const rank = (x: PipelineCell) => (typeof x === "number" ? 0 : x === null || x === "" ? 2 : 1);
  const ra = rank(a), rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return (a as number) - (b as number);
  if (ra === 1) return String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0;
  return 0;
}

/** Ascending comparison for a column (blanks handled by the caller). */
export function compareCells(a: PipelineCell, b: PipelineCell, col: string): number {
  if (col === "Priority") return comparePriority(a, b);
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).trim().localeCompare(String(b).trim(), "en", { sensitivity: "base", numeric: true });
}
