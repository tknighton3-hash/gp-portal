import { db } from "@/lib/supabase/admin";
import LogTable, { type LogRow } from "./LogTable";
import Pager from "@/components/Pager";

const PAGE = 100;

export default async function AccessLog({ searchParams }: PageProps<"/admin/log">) {
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const client = one("client");
  const action = one("action");
  const page = Math.max(1, Number(one("page")) || 1);
  let q = db().from("access_log")
    .select("id, at, action, actor_email, detail, ip, firm_id, document_id, firms(name), documents(file_name, is_nda), clients(name)", { count: "exact" });
  if (client && /^\d+$/.test(client)) q = q.eq("client_id", Number(client));
  if (action) q = q.eq("action", action);
  const [{ data, count }, { data: clients }] = await Promise.all([
    q.order("at", { ascending: false }).range((page - 1) * PAGE, page * PAGE - 1),
    db().from("clients").select("id, name").order("name"),
  ]);
  return (
    <>
      <h1>Access log</h1>
      <p className="muted">Every sign-in, GP page view, document view and download, and refused request.</p>
      <form className="filters">
        <label className="field"><span>Client</span>
          <select name="client" defaultValue={client ?? ""}>
            <option value="">All</option>
            {(clients ?? []).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <label className="field"><span>Action</span>
          <select name="action" defaultValue={action ?? ""}>
            <option value="">All</option>
            <option value="view_document">Viewed document</option><option value="download_document">Downloaded document</option>
            <option value="document_denied">Document refused</option><option value="view_firm">Viewed GP</option>
            <option value="sign_in">Signed in</option><option value="sign_in_denied">Sign-in refused</option>
            <option value="admin_change">Admin change</option>
          </select>
        </label>
        <button className="btn primary">Filter</button>
      </form>
      <LogTable rows={(data ?? []) as unknown as LogRow[]} showClient />
      <Pager page={page} total={count ?? 0} pageSize={PAGE} params={{ client, action }} />
    </>
  );
}
