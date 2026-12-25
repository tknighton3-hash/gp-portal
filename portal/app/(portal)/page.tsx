import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { overviewStats, listUpdates, recentMeetings } from "@/lib/data/portal";
import { date, hqText } from "@/lib/format";
import FirmTags from "@/components/FirmTags";

/** Where the last-meeting date came from: the Outlook calendar, a dated line in the Word notes, or both. */
function source(f: { last_meeting: string | null; last_note_meeting: string | null; last_calendar_meeting: string | null }) {
  const cal = f.last_calendar_meeting === f.last_meeting;
  const note = f.last_note_meeting === f.last_meeting;
  return cal && note ? "Calendar and notes" : cal ? "Calendar" : "Notes";
}

/** A timestamp as a date in Trey's time zone (Eastern), so a late-evening save isn't shown as the next day. */
const savedOn = (t: string) => new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "America/New_York" });

const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");

export default async function Overview() {
  const v = await requireViewer();
  const [stats, meetings, updates] = await Promise.all([overviewStats(v), recentMeetings(v, 15), listUpdates(v, 1, 12)]);
  return (
    <>
      <h1>Overview</h1>
      <p className="muted">Private equity, venture and growth equity GPs we track, with our most recent meetings and updates.</p>
      <p className="muted small">
        {v.kind === "admin"
          ? <>The GP list comes from two places only: {stats.onedrive.toLocaleString()} GPs with a OneDrive folder, and {stats.linkedinOnly.toLocaleString()} LinkedIn connections with no OneDrive materials. No GPs are added from Outlook: the calendar only confirms meeting dates, and mail is not read. The list grows as more GP emails from trey@GPEadvisory.com are filed into OneDrive, and as Trey meets new managers and creates OneDrive folders with the materials they share and his notes. Beyond the portal, Trey loosely tracks an estimated 2,700–3,000 more GPs from the McGuireWoods conference lists, the city and sector tabs of GPE_manager_list_all.xlsx and other lists (about 4,100–4,400 in all, as of Dec 16, 2026); those are not imported.</>
          : <>All {stats.onedrive.toLocaleString()} GPs listed have research materials in our OneDrive. The list grows as we meet new managers and file the materials they share, our notes and their update emails there.</>}
      </p>
      <div className="grid stats" style={{ marginTop: "1rem" }}>
        <div className="card stat"><div className="n">{stats.firms.toLocaleString()}</div><div className="l">GPs tracked</div></div>
        <div className="card stat"><div className="n">{stats.pe.toLocaleString()}</div><div className="l">Private equity</div></div>
        <div className="card stat"><div className="n">{stats.vc.toLocaleString()}</div><div className="l">Venture capital</div></div>
        <div className="card stat"><div className="n">{stats.ge.toLocaleString()}</div><div className="l">Growth equity</div></div>
        <div className="card stat"><div className="n">{stats.raising.toLocaleString()}</div><div className="l">Funds in market</div></div>
      </div>
      <div className="grid stats" style={{ marginTop: "0.75rem" }}>
        {([["us", "US"], ["europe", "Europe"], ["row", "Rest of world"]] as const).map(([k, label]) => (
          <div key={k} className="card stat">
            <div className="n">{pct(stats.regions[k], stats.located)}</div>
            <div className="l">{label}</div>
          </div>
        ))}
      </div>
      <p className="muted small" style={{ marginTop: "0.4rem" }}>
        Share of the {stats.located.toLocaleString()} GPs with a known HQ region{stats.located < stats.firms ? ` (${(stats.firms - stats.located).toLocaleString()} not placed yet)` : ""}.
      </p>
      <section style={{ marginTop: "1.25rem" }}>
        <h2>Recent GPE meetings <Link className="small" href="/firms?sort=meeting">See all</Link></h2>
        <table className="list">
          <thead><tr><th>GP</th><th>Strategy</th><th>HQ</th><th>Region</th><th>Last GPE meeting</th><th title="When the GP\u2019s Word meeting notes were last saved in OneDrive">Notes last saved</th></tr></thead>
          <tbody>
            {meetings.map((f) => (
              <tr key={f.id}>
                <td style={{ minWidth: 180 }}><Link href={`/firms/${f.id}`}><strong>{f.name}</strong></Link><div><FirmTags gpType={f.gp_type} hidden={v.kind === "admin" && f.hidden_from_clients} /></div></td>
                <td className="small">{f.strategy || <span className="muted">—</span>}</td>
                <td className="small" title={f.geography ?? undefined}>{hqText(f) || <span className="muted">—</span>}{v.kind === "admin" && f.hq_estimated && hqText(f) && <span className="muted" title="Estimated HQ; confirm it on the GP\u2019s edit page"> (est.)</span>}</td>
                <td className="small">{f.region || <span className="muted">—</span>}</td>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{date(f.last_meeting)}<div className="muted">{source(f)}</div></td>
                <td className="small" style={{ whiteSpace: "nowrap" }}>{f.notes_saved_at ? savedOn(f.notes_saved_at) : <span className="muted">—</span>}</td>
              </tr>
            ))}
            {!meetings.length && <tr><td colSpan={6} className="muted">No meetings yet.</td></tr>}
          </tbody>
        </table>
      </section>
      <section style={{ marginTop: "1.25rem" }}>
        <h2>Recent GP update emails uploaded to OneDrive <Link className="small" href="/updates">See all</Link></h2>
        <div className="card">
          <ul className="plain">
            {updates.updates.map((u) => (
              <li key={u.id}>
                <div className="muted small">{date(u.occurred_on)} · <span className={`tag ${u.firms.gp_type}`}>{u.firms.gp_type}</span></div>
                <Link href={`/firms/${u.firms.id}`}>{u.firms.name}</Link>
                {u.title && <div className="small">{u.title}</div>}
              </li>
            ))}
          </ul>
        </div>
      </section>
    </>
  );
}
