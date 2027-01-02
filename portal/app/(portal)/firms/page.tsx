import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { listFirms } from "@/lib/data/portal";
import { date, easternDate, hqText } from "@/lib/format";
import FirmTags from "@/components/FirmTags";
import LinkedInLink from "@/components/LinkedInLink";
import Pager from "@/components/Pager";

const yesNo = (b: boolean) => (b ? <span className="yes">Yes</span> : <span className="muted">No</span>);

export default async function FirmsPage({ searchParams }: PageProps<"/firms">) {
  const v = await requireViewer();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const filters = {
    q: one("q"), type: one("type"), region: one("region"),
    folder: one("folder"), notes: one("notes"), sort: one("sort"),
  };
  const { firms, total, page, pageSize } = await listFirms(v, { ...filters, page: Number(one("page")) || 1 });
  return (
    <>
      <h1>GPs</h1>
      <form className="filters">
        <label className="field"><span>Search</span><input name="q" defaultValue={filters.q} placeholder="Name, strategy or location" /></label>
        <label className="field"><span>Type</span>
          <select name="type" defaultValue={filters.type ?? ""}><option value="">All</option><option>PE</option><option>VC</option><option>GE</option></select>
        </label>
        <label className="field"><span>Region</span>
          <select name="region" defaultValue={filters.region ?? ""}>
            <option value="">All</option><option>US</option><option>Europe</option><option value="RoW">Rest of world</option><option value="none">Not set</option>
          </select>
        </label>
        <label className="field"><span>GPE folder</span>
          <select name="folder" defaultValue={filters.folder ?? ""}><option value="">Any</option><option value="yes">Yes</option><option value="no">No</option></select>
        </label>
        <label className="field"><span>Meeting notes</span>
          <select name="notes" defaultValue={filters.notes ?? ""}><option value="">Any</option><option value="yes">Yes</option><option value="no">No</option></select>
        </label>
        <label className="field"><span>Sort by</span>
          <select name="sort" defaultValue={filters.sort ?? ""}><option value="">Notes last saved</option><option value="meeting">Last GPE meeting</option><option value="name">Name</option></select>
        </label>
        <button className="btn primary">Filter</button>
        <span className="muted small">{total.toLocaleString()} GPs</span>
      </form>
      <table className="list">
        <thead>
          <tr>
            <th>GP</th><th>Strategy</th><th>HQ</th><th>Region</th>
            <th title="GPE has a OneDrive folder for this GP">Folder</th>
            <th title="GPE has Word meeting notes on this GP">Notes</th>
            <th title="Earliest meeting in the Word notes or the Outlook calendar (the calendar goes back to June 2023)">First GPE meeting</th>
            <th>Last GPE meeting</th>
            <th title="When the GP\u2019s Word meeting notes were last saved in OneDrive">Notes last saved</th>
            <th>LinkedIn</th>
          </tr>
        </thead>
        <tbody>
          {firms.map((f) => {
            const hq = hqText(f);
            return (
              <tr key={f.id}>
                <td style={{ minWidth: 180 }}><Link href={`/firms/${f.id}`}><strong>{f.name}</strong></Link><div><FirmTags gpType={f.gp_type} hidden={v.kind === "admin" && f.hidden_from_clients} /></div></td>
                <td className="small">{f.strategy || <span className="muted">—</span>}</td>
                <td className="small" title={f.geography ?? undefined}>{hq || <span className="muted">—</span>}{v.kind === "admin" && f.hq_estimated && hq && <span className="muted" title="Estimated HQ; confirm it on the GP\u2019s edit page"> (est.)</span>}</td>
                <td className="small">{f.region || <span className="muted">—</span>}</td>
                <td className="small">{yesNo(f.has_folder)}</td>
                <td className="small">{yesNo(f.has_notes)}</td>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{date(f.first_meeting) || <span className="muted">—</span>}</td>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{date(f.last_meeting) || <span className="muted">—</span>}</td>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{easternDate(f.notes_saved_at) || <span className="muted">—</span>}</td>
                <td><LinkedInLink href={f.linkedin_url} label="Page" /></td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Pager page={page} total={total} pageSize={pageSize} params={filters} />
    </>
  );
}
