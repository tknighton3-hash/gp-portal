import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { readPipeline } from "@/lib/data/pipeline";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const v = await requireViewer();
  const p = await readPipeline(v);
  const firm = p.columns.indexOf("Firm");
  const dateCol = p.columns.indexOf("Date");
  return (
    <>
      <h1>Pipeline summary</h1>
      <p className="muted">
        Deals and funds in our pipeline, sorted by priority{v.kind === "admin" ? "" : " (highest first)"}.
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
          <thead><tr>{p.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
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
