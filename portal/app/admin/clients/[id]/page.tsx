import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/supabase/admin";
import { updateClientAction, addUserAction, removeUserAction } from "../../actions";
import LogTable, { type LogRow } from "../../log/LogTable";

export default async function AdminClient({ params }: PageProps<"/admin/clients/[id]">) {
  const id = Number((await params).id);
  const { data: c } = await db().from("clients").select("*").eq("id", id).maybeSingle();
  if (!c) notFound();
  const [{ data: users }, { data: log }] = await Promise.all([
    db().from("client_users").select("id, email, name").eq("client_id", id).order("email"),
    db().from("access_log").select("id, at, action, actor_email, detail, ip, firm_id, document_id, firms(name), documents(file_name, is_nda)")
      .eq("client_id", id).order("at", { ascending: false }).limit(50),
  ]);
  return (
    <>
      <p className="small"><Link href="/admin">← Clients</Link></p>
      <h1>{c.name}</h1>
      <form action={updateClientAction} className="card stack" style={{ maxWidth: 560 }}>
        <input type="hidden" name="id" value={c.id} />
        <label className="field"><span>Name (shown in the watermark)</span><input name="name" defaultValue={c.name} required /></label>
        <label className="row"><input type="checkbox" name="active" defaultChecked={c.active} /> Active (can sign in)</label>
        <label className="row"><input type="checkbox" name="nda_covered" defaultChecked={c.nda_covered} /> Under NDA (can view NDA documents, watermarked)</label>
        <label className="row"><input type="checkbox" name="allow_nda_download" defaultChecked={c.allow_nda_download} /> Allow downloading NDA PDFs (still watermarked)</label>
        <div><button className="btn primary">Save</button></div>
      </form>

      <h2>Users</h2>
      <table className="list">
        <thead><tr><th>Email</th><th>Name</th><th /></tr></thead>
        <tbody>
          {(users ?? []).map((u) => (
            <tr key={u.id}>
              <td>{u.email}</td><td>{u.name}</td>
              <td className="num">
                <form action={removeUserAction}>
                  <input type="hidden" name="id" value={u.id} /><input type="hidden" name="client_id" value={c.id} />
                  <button className="btn small danger">Remove</button>
                </form>
              </td>
            </tr>
          ))}
          {!users?.length && <tr><td colSpan={3} className="muted">No users yet.</td></tr>}
        </tbody>
      </table>
      <form action={addUserAction} className="card row" style={{ marginTop: ".75rem" }}>
        <input type="hidden" name="client_id" value={c.id} />
        <label className="field"><span>Email</span><input name="email" type="email" required /></label>
        <label className="field"><span>Name (optional)</span><input name="name" /></label>
        <button className="btn primary">Add user</button>
        <span className="muted small">They sign in at the portal with a code sent to this email.</span>
      </form>

      <h2>Recent activity</h2>
      <LogTable rows={(log ?? []) as unknown as LogRow[]} />
    </>
  );
}
