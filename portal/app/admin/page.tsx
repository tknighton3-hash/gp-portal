import Link from "next/link";
import { db } from "@/lib/supabase/admin";
import { createClientAction } from "./actions";

export default async function AdminClients() {
  const { data: clients } = await db().from("clients")
    .select("id, name, nda_covered, allow_nda_download, active, client_users(count)").order("name");
  return (
    <>
      <h1>Clients</h1>
      <p className="muted">Each client gets its own logins. Switching a client off cuts every one of its users off on their next click.</p>
      <table className="list" style={{ marginTop: "1rem" }}>
        <thead><tr><th>Client</th><th>Users</th><th>NDA-covered</th><th>NDA downloads</th><th>Status</th></tr></thead>
        <tbody>
          {(clients ?? []).map((c) => (
            <tr key={c.id}>
              <td><Link href={`/admin/clients/${c.id}`}><strong>{c.name}</strong></Link></td>
              <td>{(c.client_users as unknown as { count: number }[])[0]?.count ?? 0}</td>
              <td>{c.nda_covered ? "Yes" : "No"}</td>
              <td>{c.allow_nda_download ? "Allowed" : "Off"}</td>
              <td>{c.active ? <span className="tag VC">Active</span> : <span className="tag nda">Off</span>}</td>
            </tr>
          ))}
          {!clients?.length && <tr><td colSpan={5} className="muted">No clients yet.</td></tr>}
        </tbody>
      </table>
      <h2>Add a client</h2>
      <form action={createClientAction} className="card row">
        <label className="field"><span>Client name</span><input name="name" required /></label>
        <label className="row small"><input type="checkbox" name="nda_covered" /> Under NDA (can see NDA documents)</label>
        <button className="btn primary">Add client</button>
      </form>
    </>
  );
}
