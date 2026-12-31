import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { readPipeline, comparePriority, type PipelineCell } from "@/lib/data/pipeline";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";

/** Sorts by a clicked column: numbers by value, text A→Z, blanks always last.
 *  Ties keep the default (priority) order. */
function compareCells(a: PipelineCell, b: PipelineCell, col: string): number {
  const blank = (x: PipelineCell) => x === null || x === "" || x === "---";
  if (blank(a) || blank(b)) return blank(a) === blank(b) ? 0 : blank(a) ? 1 : -1;
  if (col === "Priority") return comparePriority(a, b);
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a).trim().localeCompare(String(b).trim(), "en", { sensitivity: "base", numeric: true });
}

export default async function PipelinePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const v = await requireViewer();
  const sp = await searchParams;
  const p = await readPipeline(v);
  const sort = typeof sp.sort === "string" && p.columns.includes(sp.sort) ? sp.sort : null;
  const desc = sp.dir === "desc";
  if (sort) {
    const i = p.columns.indexOf(sort);
    const blank = (x: PipelineCell) => x === null || x === "" || x === "---";
    p.rows = p.rows.map((r, n) => ({ r, n }))
      .sort((a, b) => {
        // Blanks stay at the bottom in both directions.
        if (blank(a.r.cells[i]) || blank(b.r.cells[i])) return compareCells(a.r.cells[i], b.r.cells[i], sort) || a.n - b.n;
        return (desc ? -1 : 1) * compareCells(a.r.cells[i], b.r.cells[i], sort) || a.n - b.n;
      })
      .map((x) => x.r);
  }
  const headerHref = (c: string) => {
    if (sort === c && !desc) return `/pipeline?sort=${encodeURIComponent(c)}&dir=desc`;
    if (sort === c && desc) return "/pipeline"; // third click: back to the default priority order
    return `/pipeline?sort=${encodeURIComponent(c)}`;
  };
  const firm = p.columns.indexOf("Firm");
  const dateCol = p.columns.indexOf("Date");
  return (
    <>
      <h1>Pipeline summary</h1>
      <p className="muted">
        Deals and funds in our pipeline, {sort ? <>sorted by {sort.toLowerCase()} (<Link href="/pipeline">back to priority order</Link>)</> : <>sorted by priority{v.kind === "admin" ? "" : " (highest first)"}</>}. GPE will be building out a more detailed pipeline during January and February. Click a column heading to sort by it.
        {p.updatedAt && <> Updated {date(p.updatedAt)}.</>}
      </p>
      {p.key.length > 0 && (
        <div className="card" style={{ margin: "1rem 0", maxWidth: 560 }}>
          <table className="plain small">
            <tbody>
              {p.key.map((k) => (
                <tr key={k.label}><td style={{ paddingRight: "1rem", whiteSpace: "nowrap" }}><strong>{k.label}</strong></td><td>{k.meaning}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="muted small">
        Dates marked <em>est.</em> are our estimate of when we first saw the deal or fund, from filed emails, notes and GP materials.
        Marked <em>est. (GP)</em> where only the first contact with the GP could be dated.
      </p>
      <div style={{ overflowX: "auto" }}>
        <table className="list">
          <thead>
            <tr>
              {p.columns.map((c) => (
                <th key={c} style={{ whiteSpace: "nowrap" }}>
                  <Link href={headerHref(c)} style={{ color: "inherit" }} title="Sort by this column">
                    {c}{sort === c ? (desc ? " ↓" : " ↑") : ""}
                  </Link>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {p.rows.map((r, i) => (
              <tr key={i}>
                {r.cells.map((c, j) => (
                  <td key={j} className="small" style={j === dateCol ? { whiteSpace: "nowrap" } : undefined}>
                    {j === firm && r.firmId ? <Link href={`/firms/${r.firmId}`}><strong>{c}</strong></Link>
                      : j === firm ? <strong>{c}</strong>
                      : j === dateCol && c ? <span title={r.dateBasis ?? undefined}>{date(String(c))}{r.dateEstimate && <span className="muted"> est.{r.dateEstimate === "firm" ? " (GP)" : ""}</span>}</span>
                      : c === null || c === "" ? <span className="muted">—</span> : String(c)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}
