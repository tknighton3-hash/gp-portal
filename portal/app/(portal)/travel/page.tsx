import { requireViewer } from "@/lib/viewer";
import { readTravel } from "@/lib/data/travel";
import { date } from "@/lib/format";
import { db } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/** Temporary: records how the last visit went, so a failure on the live site can be diagnosed. */
async function note(status: object) {
  try {
    const body = JSON.stringify({ at: new Date().toISOString(), ...status });
    await db().storage.from("portal-data").upload("debug/travel-last.json", body, { upsert: true, contentType: "application/json" });
  } catch { /* diagnostics only */ }
}

/** City | Date or Duration | Notes. Other shapes split evenly. */
function colWidth(j: number, n: number): string {
  if (n === 3) return ["32%", "18%", "50%"][j];
  return `${100 / n}%`;
}

export default async function TravelPage() {
  const v = await requireViewer();
  let t: Awaited<ReturnType<typeof readTravel>> | null = null;
  let failure: string | null = null;
  let updated = "";
  try {
    t = await readTravel();
    updated = t.updatedAt ? ` Updated ${date(t.updatedAt)}.` : "";
    await note({ ok: true, blocks: t.blocks.length, updatedAt: t.updatedAt });
  } catch (e) {
    console.error("TK Travel failed to load", e);
    failure = String((e as Error)?.message ?? e);
    await note({ ok: false, error: String((e as Error)?.stack ?? e) });
  }
  if (!t) {
    return (
      <>
        <h1>TK travel</h1>
        <p className="muted">The travel schedule couldn&apos;t be loaded right now. Please try again shortly.</p>
        {v.kind === "admin" && <p className="small"><strong>Admin detail:</strong> {failure}</p>}
      </>
    );
  }
  return (
    <>
      <h1>TK travel</h1>
      <p className="muted">Where we plan to be, and when.{updated}</p>
      {t.blocks.map((b, i) =>
        b.kind === "note" ? (
          <p key={i}><strong>{b.text.replace(/^\*/, "")}</strong></p>
        ) : (
          <section key={i} style={{ margin: "1.5rem 0" }}>
            {b.title && <h2>{b.title}</h2>}
            <div className="card" style={{ overflowX: "auto" }}>
              {/* Same column widths in every table, so they line up down the page. */}
              <table style={{ width: "100%", tableLayout: "fixed", borderCollapse: "collapse" }}>
                <colgroup>{b.columns.map((_, j) => <col key={j} style={{ width: colWidth(j, b.columns.length) }} />)}</colgroup>
                <thead><tr>{b.columns.map((c, j) => <th key={j} style={{ paddingRight: "2rem", textAlign: "left" }}>{c}</th>)}</tr></thead>
                <tbody>
                  {b.rows.map((r, k) => {
                    const total = /^total\b/i.test(r[0] ?? ""); // the "Total Annual Travel" line stands apart
                    return (
                      <tr key={k} style={total ? { fontWeight: 600 } : undefined}>
                        {r.map((c, j) => (
                          <td key={j} style={{ whiteSpace: "pre-line", paddingRight: "2rem", paddingTop: total ? ".75rem" : undefined, borderTop: total ? "2px solid var(--line)" : k > 0 ? "1px dotted var(--line)" : undefined }}>{c}</td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ),
      )}
    </>
  );
}
