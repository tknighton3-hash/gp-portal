import Link from "next/link";
import { notFound } from "next/navigation";
import { db } from "@/lib/supabase/admin";
import { saveFirmAction, savePersonAction, addPersonAction, setPersonHiddenAction } from "../../actions";
import LinkedInLink from "@/components/LinkedInLink";
import FirmTags from "@/components/FirmTags";

export default async function AdminFirm({ params }: PageProps<"/admin/firms/[id]">) {
  const id = Number((await params).id);
  const { data: f } = await db().from("firms")
    .select("id, name, gp_type, stage, strategy, sectors, geography, website, hq_city, hq_state, hq_country, region, hq_estimated, other_offices, edited_fields, folder_path, linkedin_url, linkedin_source, email_domains, summary_internal, summary_client_draft, summary_client, summary_draft_updated_at, hidden_from_clients, notes_hidden_from_clients")
    .eq("id", id).maybeSingle();
  if (!f) notFound();
  const { data: people } = await db().from("people")
    .select("id, name, role, linkedin_url, manual, hidden_from_clients").eq("firm_id", id).order("id");
  return (
    <>
      <p className="small"><Link href="/admin/firms">← GP summaries</Link></p>
      <h1>{f.name}</h1>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <FirmTags gpType={f.gp_type} hidden={f.hidden_from_clients} />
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
          {f.summary_client && f.summary_draft_updated_at && f.summary_client_draft && (
            <div className="small" style={{ margin: 0 }}>
              <p style={{ margin: 0 }}><span className="tag gold">New AI draft</span> New notes or emails came in on {new Date(f.summary_draft_updated_at).toLocaleDateString("en-US", { dateStyle: "medium" })}. Clients still see your approved summary above. Saving marks this draft as reviewed.</p>
              <p className="muted" style={{ margin: "0.25rem 0 0" }}>{f.summary_client_draft}</p>
            </div>
          )}
          <div className="row">
            <label className="field" style={{ flex: 2 }}><span>Name</span><input name="name" defaultValue={f.name} required /></label>
            <label className="field"><span>Type</span>
              <select name="gp_type" defaultValue={f.gp_type ?? ""}><option value="">Unknown</option><option>PE</option><option>VC</option><option value="GE">GE (growth equity)</option></select>
            </label>
            <label className="field"><span>Stage</span>
              <select name="stage" defaultValue={f.stage ?? ""}>
                <option value="">Unknown</option><option value="pre-firm">Pre-firm</option><option value="emerging">Emerging</option><option value="established">Established</option>
              </select>
            </label>
          </div>
          <label className="field"><span>Strategy</span><input name="strategy" defaultValue={f.strategy ?? ""} /></label>
          <label className="field"><span>Sectors (comma-separated)</span><input name="sectors" defaultValue={(f.sectors ?? []).join(", ")} /></label>
          <div className="row">
            <label className="field" style={{ flex: 2 }}><span>HQ city</span><input name="hq_city" defaultValue={f.hq_city ?? ""} /></label>
            <label className="field" style={{ width: 80 }}><span>State</span><input name="hq_state" defaultValue={f.hq_state ?? ""} placeholder="TX" maxLength={3} style={{ width: 80 }} /></label>
            <label className="field" style={{ flex: 2 }}><span>Country</span><input name="hq_country" defaultValue={f.hq_country ?? ""} placeholder="United States" /></label>
            <label className="field"><span>Region</span>
              <select name="region" defaultValue={f.region ?? ""}><option value="">Not set</option><option>US</option><option>Europe</option><option value="RoW">Rest of world</option></select>
            </label>
          </div>
          <label className="field"><span>Other cities with a senior partner (semicolon-separated)</span>
            <input name="other_offices" defaultValue={(f.other_offices ?? []).join("; ")} placeholder="e.g. Austin, TX; Stockholm, Sweden" />
          </label>
          <label className="row small" style={{ gap: ".4rem", margin: "-.25rem 0 .75rem" }}>
            <input type="checkbox" name="hq_estimated" defaultChecked={!!f.hq_estimated} /> HQ and region are an estimate (untick once confirmed)
          </label>
          <label className="field"><span>Location / focus (free text)</span><input name="geography" defaultValue={f.geography ?? ""} placeholder="e.g. London-based; UK focus" /></label>
          <label className="field"><span>Website</span><input name="website" defaultValue={f.website ?? ""} /></label>
          <label className="field"><span>Email domains (comma-separated; matches Outlook meetings when the website domain differs)</span><input name="email_domains" defaultValue={(f.email_domains ?? []).join(", ")} placeholder="e.g. firmname.com" /></label>
          {f.edited_fields?.length ? <p className="muted small" style={{ margin: 0 }}>Edited by you, kept on data refresh: {f.edited_fields.join(", ")}</p> : null}
          <label className="field"><span>Company LinkedIn page (optional)</span>
            <input name="linkedin_url" defaultValue={f.linkedin_url ?? ""} placeholder="linkedin.com/company/…" />
            {f.linkedin_source === "web" && <span className="muted small">Found through a web search; check it and save to confirm.</span>}
            {f.linkedin_source === "notes" && <span className="muted small">Taken from a company link in your notes or emails.</span>}
          </label>
          <label className="row"><input type="checkbox" name="hidden_from_clients" defaultChecked={f.hidden_from_clients} /> Hide this GP from all clients</label>
          <label className="row"><input type="checkbox" name="notes_hidden_from_clients" defaultChecked={f.notes_hidden_from_clients} /> Hide my Word meeting notes for this GP from clients</label>
          <div><button className="btn primary">Save</button></div>
        </form>
        <div className="card">
          <h3>Internal summary <span className="tag">Never shown to clients</span></h3>
          <p className="small" style={{ whiteSpace: "pre-wrap" }}>{f.summary_internal || <span className="muted">None</span>}</p>
        </div>
      </div>

      <h2>Team</h2>
      <p className="muted small">Clients see each person&apos;s name, role and LinkedIn button. People you add or edit here are kept when the data is re-loaded.</p>
      <table className="list">
        <thead><tr><th>Name</th><th>Role</th><th>LinkedIn URL</th><th /></tr></thead>
        <tbody>
          {(people ?? []).map((p) => (
            <tr key={p.id} className={p.hidden_from_clients ? "muted-row" : undefined}>
              <td colSpan={4} style={{ padding: 0 }}>
                <div className="row" style={{ padding: ".5rem .8rem", flexWrap: "nowrap" }}>
                  <form action={savePersonAction} className="row" style={{ flex: 1, flexWrap: "nowrap" }}>
                    <input type="hidden" name="id" value={p.id} /><input type="hidden" name="firm_id" value={f.id} />
                    <input name="name" defaultValue={p.name ?? ""} placeholder="Name" style={{ width: "22%" }} />
                    <input name="role" defaultValue={p.role ?? ""} placeholder="Role" style={{ width: "28%" }} />
                    <input name="linkedin_url" defaultValue={p.linkedin_url ?? ""} placeholder="linkedin.com/in/…" style={{ flex: 1 }} />
                    <button className="btn small">Save</button>
                  </form>
                  <LinkedInLink href={p.linkedin_url} label="Open" />
                  <form action={setPersonHiddenAction}>
                    <input type="hidden" name="id" value={p.id} /><input type="hidden" name="firm_id" value={f.id} />
                    <input type="hidden" name="hidden" value={p.hidden_from_clients ? "0" : "1"} />
                    <button className="btn small">{p.hidden_from_clients ? "Show to clients" : "Hide"}</button>
                  </form>
                  {!p.name && !p.hidden_from_clients && <span className="tag gold" title="People without a name aren't shown to clients">No name</span>}
                </div>
              </td>
            </tr>
          ))}
          {!people?.length && <tr><td colSpan={4} className="muted">No team members on file.</td></tr>}
        </tbody>
      </table>
      <form action={addPersonAction} className="card row" style={{ marginTop: ".75rem" }}>
        <input type="hidden" name="firm_id" value={f.id} />
        <label className="field"><span>Name</span><input name="name" /></label>
        <label className="field"><span>Role</span><input name="role" /></label>
        <label className="field" style={{ flex: 1 }}><span>LinkedIn URL</span><input name="linkedin_url" placeholder="linkedin.com/in/…" /></label>
        <button className="btn primary">Add person</button>
      </form>
    </>
  );
}
