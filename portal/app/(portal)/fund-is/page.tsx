import { requireViewer } from "@/lib/viewer";
import { readPipeline } from "@/lib/data/pipeline";
import PipelineTable from "@/components/PipelineTable";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";

// Any tab named like "Big Recent Fund I's", so small renames don't break the page.
const SHEET = /fund\s*i['’]?s\b/i;

export default async function BigFundIsPage() {
  const v = await requireViewer();
  // Clients see every column here, and this sheet's own priority key (Trey's call).
  const p = await readPipeline(v, SHEET, [], true);
  return (
    <>
      <h1>Big recent Fund Is</h1>
      <p className="muted">
        Large first funds raised recently, sorted by priority{v.kind === "admin" ? "" : " (highest first)"}.
        Click a column heading to sort by it. Headings marked ▾ also have Excel-style filters.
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
      <PipelineTable
        columns={p.columns}
        rows={p.rows}
        menuColumns={["Priority", "Region", "Strategy", "Agent"]}
        breakdowns={[]}
        noWrapColumns={["Type", "Launch Year"]}
      />
    </>
  );
}
