import { requireViewer } from "@/lib/viewer";
import { readPipeline } from "@/lib/data/pipeline";
import PipelineTable from "@/components/PipelineTable";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function PipelinePage() {
  const v = await requireViewer();
  const p = await readPipeline(v);
  return (
    <>
      <h1>Pipeline summary</h1>
      <p className="muted">
        Deals and funds in our pipeline, sorted by priority{v.kind === "admin" ? "" : " (highest first)"}. GPE will be building out a more detailed pipeline during January and February. Click a column heading to sort by it. Headings marked ▾ also have Excel-style filters.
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
      <PipelineTable columns={p.columns} rows={p.rows} />
    </>
  );
}
