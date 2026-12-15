import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/supabase/admin";
import { saveFirmAction } from "../../actions";
import FirmTags from "@/components/FirmTags";

export default async function AdminFirm({ params }: PageProps<"/admin/firms/[id]">) {
  const id = Number((await params).id);
  const { data: f } = await db().from("firms")
    .select("id, name, gp_type, stage, folder_path, summary_internal, summary_client_draft, summary_client, hidden_from_clients")
    .eq("id", id).maybeSingle();
  if (!f) notFound();
  return (
    <>
      <p className="small"><Link href="/admin/firms">← GP summaries</Link></p>
      <h1>{f.name}</h1>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <FirmTags gpType={f.gp_type} stage={f.stage} hidden={f.hidden_from_clients} />
        <span className="muted small">{f.folder_path}</span>
        <Link className="btn small" href={`/firms/${f.id}`}>See client page</Link>
      </div>
      <div className="two">
        <form action={saveFirmAction} className="card stack">
          <input type="hidden" name="id" value={f.id} />
          <label className="field"><span>Client summary (what clients see)</span>
            <textarea name="summary_client" defaultValue={f.summary_client ?? f.summary_client_draft ?? ""} rows={9} />
          </label>
          {!f.summary_client && <p className="muted small" style={{ margin: 0 }}>Pre-filled with the AI draft. Clients see nothing until you save.</p>}
          <label className="row"><input type="checkbox" name="hidden_from_clients" defaultChecked={f.hidden_from_clients} /> Hide this GP from all clients</label>
          <div><button className="btn primary">Save</button></div>
        </form>
        <div className="card">
          <h3>Internal summary <span className="tag">Never shown to clients</span></h3>
          <p className="small" style={{ whiteSpace: "pre-wrap" }}>{f.summary_internal || <span className="muted">None</span>}</p>
        </div>
      </div>
    </>
  );
}
