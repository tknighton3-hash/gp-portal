import Link from "next/link";
import { notFound } from "next/navigation";
import { requireViewer } from "@/lib/viewer";
import { getFirm, firmCoverage } from "@/lib/data/portal";
import { audit } from "@/lib/audit";
import { fundSize, date, fileSize, titleCase, officesText } from "@/lib/format";
import FirmTags from "@/components/FirmTags";
import LinkedInLink from "@/components/LinkedInLink";

export default async function FirmPage({ params }: PageProps<"/firms/[id]">) {
  const v = await requireViewer();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const data = await getFirm(v, id);
  if (!data) notFound();
  await audit(v, "view_firm", { firmId: id });
  const { firm, people, funds, updates, documents, lockedNdaCount } = data;
  const cov = await firmCoverage(id);
  const hq = [firm.hq_city, firm.hq_state, firm.hq_country].filter(Boolean).join(", ");
  const website = firm.website && /^https?:\/\//.test(firm.website) ? firm.website : firm.website ? `https://${firm.website}` : null;

  return (
    <>
      <p className="small"><Link href="/firms">← All GPs</Link></p>
      <h1>{firm.name}</h1>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <FirmTags gpType={firm.gp_type} hidden={v.kind === "admin" && firm.hidden_from_clients} />
        {v.kind === "admin" && <Link className="btn small" href={`/admin/firms/${firm.id}`}>Edit in admin (summary, team, LinkedIn)</Link>}
      </div>
      <div className="two">
        <div className="card">
          {firm.summary_client
            ? <p className="summary" style={{ marginTop: 0 }}>{firm.summary_client}</p>
            : <p className="muted" style={{ marginTop: 0 }}>Our summary of this GP is in preparation.</p>}
        </div>
        <div className="card">
          <dl className="facts">
            {firm.gp_type && <><dt>Type</dt><dd>{firm.gp_type === "PE" ? "Private equity" : firm.gp_type === "GE" ? "Growth equity (bootstrapped)" : "Venture capital"}</dd></>}
            {firm.strategy && <><dt>Strategy</dt><dd>{firm.strategy}</dd></>}
            {firm.sectors?.length ? <><dt>Sectors</dt><dd>{firm.sectors.join(", ")}</dd></> : null}
            {hq && <><dt>HQ</dt><dd>{hq}{v.kind === "admin" && firm.hq_estimated && <span className="muted"> (estimated)</span>}</dd></>}
            {firm.region && <><dt>Region</dt><dd>{firm.region === "RoW" ? "Rest of world" : firm.region}</dd></>}
            {firm.other_offices?.length ? <><dt>Partners also in</dt><dd>{officesText(firm.other_offices)}</dd></> : null}
            {firm.geography && <><dt>{hq ? "Focus" : "Location"}</dt><dd>{firm.geography}</dd></>}
            {website && <><dt>Website</dt><dd><a href={website} target="_blank" rel="noopener noreferrer">{firm.website}</a></dd></>}
            {cov && <><dt>GPE coverage</dt><dd>
              {cov.has_folder ? "Folder" : "No folder"} · {cov.has_notes ? "meeting notes" : "no meeting notes"}
              {cov.last_meeting && <> · last met {date(cov.last_meeting)}</>}
            </dd></>}
            {firm.linkedin_url && <><dt>LinkedIn</dt><dd><LinkedInLink href={firm.linkedin_url} label="Company page" /></dd></>}
          </dl>
        </div>
      </div>

      {funds.length > 0 && (
        <>
          <h2>Funds</h2>
          <table className="list">
            <thead><tr><th>Fund</th><th>Status</th><th className="num">Target size</th><th>Vintage</th><th>First close</th><th>Final close</th></tr></thead>
            <tbody>
              {funds.map((f) => (
                <tr key={f.id}>
                  <td>{f.name}</td>
                  <td>{f.status && f.status !== "unknown" ? titleCase(f.status) : "—"}</td>
                  <td className="num">{fundSize(f.target_size_low_usd_m, f.target_size_high_usd_m)}</td>
                  <td>{f.vintage ?? "—"}</td>
                  <td>{date(f.first_close) || "—"}</td>
                  <td>{date(f.final_close) || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}

      <div className="two">
        {people.length > 0 && (
          <section>
            <h2>Team</h2>
            <div className="card">
              <ul className="plain">
                {people.map((p) => (
                  <li key={p.id} className="person">
                    <span className="who-line"><strong>{p.name}</strong>{p.role && <span className="role"> · {p.role}</span>}{p.city && <span className="role"> · {p.city}</span>}</span>
                    <LinkedInLink href={p.linkedin_url} />
                  </li>
                ))}
              </ul>
            </div>
          </section>
        )}
        {updates.length > 0 && (
          <section>
            <h2>Update emails</h2>
            <div className="card">
              <ul className="plain">
                {updates.map((u) => (
                  <li key={u.id}><span className="muted small">{date(u.occurred_on)}</span><div>{u.title}</div></li>
                ))}
              </ul>
            </div>
          </section>
        )}
      </div>

      <h2>Documents</h2>
      {documents.length === 0 && lockedNdaCount === 0 && <p className="muted">No documents yet.</p>}
      {documents.length > 0 && (
        <table className="list">
          <thead><tr><th>File</th><th>Type</th><th>Date</th><th className="num">Size</th></tr></thead>
          <tbody>
            {documents.map((d) => (
              <tr key={d.id}>
                <td>
                  <Link href={`/documents/${d.id}`}>{d.file_name}</Link> {d.is_internal_note && <span className="tag">Meeting notes</span>} {d.is_nda && <span className="tag nda">NDA</span>}
                  {d.clientHidden && <span className="tag hidden" title="Clients can't see this file">{d.clientHidden} · hidden from clients</span>}
                </td>
                <td className="small">{(d.ext || "").toUpperCase()}</td>
                <td className="small">{date(d.modified_at)}</td>
                <td className="num small">{fileSize(d.size_bytes)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {lockedNdaCount > 0 && <p className="muted small">{lockedNdaCount} further document{lockedNdaCount > 1 ? "s are" : " is"} available to NDA-covered clients.</p>}
    </>
  );
}
