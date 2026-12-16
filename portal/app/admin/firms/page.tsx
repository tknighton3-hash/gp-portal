import Link from "next/link";
import { db } from "@/lib/supabase/admin";
import { approveDraftAction, approvePageAction } from "../actions";
import FirmTags from "@/components/FirmTags";
import Pager from "@/components/Pager";

const PAGE = 50;

export default async function AdminFirms({ searchParams }: PageProps<"/admin/firms">) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const show = one("show") ?? "needs";
  const term = (one("q") ?? "").replace(/[%_,()\\]/g, " ").trim();
  const page = Math.max(1, Number(one("page")) || 1);
  let q = db().from("firms").select("id, name, gp_type, stage, summary_client, summary_client_draft, hidden_from_clients", { count: "exact" });
  if (show === "needs") q = q.is("summary_client", null).not("summary_client_draft", "is", null).eq("hidden_from_clients", false);
  if (show === "approved") q = q.not("summary_client", "is", null);
  if (show === "hidden") q = q.eq("hidden_from_clients", true);
  if (show === "redraft") q = q.not("summary_client", "is", null).not("summary_draft_updated_at", "is", null);
  if (term) q = q.ilike("name", `%${term}%`);
  const { data, count } = await q.order("name").range((page - 1) * PAGE, page * PAGE - 1);
  const tab = (key: string, label: string) => (
    <Link className={`btn small${show === key ? " primary" : ""}`} href={`?show=${key}`}>{label}</Link>
  );
  return (
    <>
      <h1>GP summaries and visibility</h1>
      <p className="muted">Clients only see a summary once you approve it. The AI draft and your internal notes are never shown to clients.</p>
      <div className="row" style={{ margin: "1rem 0" }}>
        {tab("needs", "Summary to review")}{tab("approved", "Approved")}{tab("redraft", "New draft since approval")}{tab("hidden", "Hidden from clients")}{tab("all", "All")}
        <form className="row"><input type="hidden" name="show" value={show} /><input name="q" placeholder="Search name" defaultValue={term} /><button className="btn small">Search</button></form>
        <span className="muted small">{(count ?? 0).toLocaleString()} GPs</span>
      </div>
      <table className="list">
        <thead><tr><th>GP</th><th>Client summary</th><th /></tr></thead>
        <tbody>
          {(data ?? []).map((f) => (
            <tr key={f.id}>
              <td style={{ minWidth: 200 }}><Link href={`/admin/firms/${f.id}`}><strong>{f.name}</strong></Link><div><FirmTags gpType={f.gp_type} stage={f.stage} hidden={f.hidden_from_clients} /></div></td>
              <td className="small">
                {f.summary_client ? f.summary_client : <><span className="tag gold">Draft</span> {f.summary_client_draft ?? <span className="muted">No draft</span>}</>}
              </td>
              <td className="num" style={{ whiteSpace: "nowrap" }}>
                {!f.summary_client && f.summary_client_draft && (
                  <form action={approveDraftAction} style={{ display: "inline" }}>
                    <input type="hidden" name="id" value={f.id} /><button className="btn small">Approve draft</button>
                  </form>
                )}{" "}
                <Link className="btn small" href={`/admin/firms/${f.id}`}>Edit</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {show === "needs" && (data ?? []).length > 0 && (
        <form action={approvePageAction} className="row" style={{ marginTop: "1rem" }}>
          <input type="hidden" name="ids" value={(data ?? []).map((f) => f.id).join(",")} />
          <button className="btn">Approve all {(data ?? []).length} drafts on this page</button>
          <span className="muted small">Only do this after reading them.</span>
        </form>
      )}
      <Pager page={page} total={count ?? 0} pageSize={PAGE} params={{ show, q: term || undefined }} />
    </>
  );
}
