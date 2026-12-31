import { requireViewer } from "@/lib/viewer";
import { readTravel } from "@/lib/data/travel";
import { date } from "@/lib/format";

export const dynamic = "force-dynamic";

export default async function TravelPage() {
  const v = await requireViewer();
  let t: Awaited<ReturnType<typeof readTravel>>;
  try {
    t = await readTravel();
  } catch (e) {
    console.error("TK Travel failed to load", e);
    return (
      <>
        <h1>TK travel</h1>
        <p className="muted">The travel schedule couldn&apos;t be loaded right now. Please try again shortly.</p>
        {v.kind === "admin" && <p className="small"><strong>Admin detail:</strong> {String((e as Error)?.message ?? e)}</p>}
      </>
    );
  }
  return (
    <>
      <h1>TK travel</h1>
      <p className="muted">Where we plan to be, and when.{t.updatedAt && <> Updated {date(t.updatedAt)}.</>}</p>
      {t.blocks.map((b, i) =>
        b.kind === "note" ? (
          <p key={i}><strong>{b.text.replace(/^\*/, "")}</strong></p>
        ) : (
          <section key={i} style={{ margin: "1.5rem 0" }}>
            {b.title && <h2>{b.title}</h2>}
            <div className="card" style={{ overflowX: "auto" }}>
              <table>
                <thead><tr>{b.columns.map((c, j) => <th key={j}>{c}</th>)}</tr></thead>
                <tbody>
                  {b.rows.map((r, k) => (
                    <tr key={k}>{r.map((c, j) => <td key={j} style={{ whiteSpace: j === 0 ? "nowrap" : "pre-line" }}>{c}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ),
      )}
    </>
  );
}
