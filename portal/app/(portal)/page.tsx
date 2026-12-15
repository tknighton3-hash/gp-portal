import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { overviewStats, listFunds, listUpdates } from "@/lib/data/portal";
import { fundSize, date, titleCase } from "@/lib/format";

export default async function Overview() {
  const v = await requireViewer();
  const [stats, funds, updates] = await Promise.all([overviewStats(v), listFunds(v, {}), listUpdates(v, 1, 12)]);
  return (
    <>
      <h1>Overview</h1>
      <p className="muted">Emerging and established private equity and venture GPs we track, with funds in market and recent updates.</p>
      <div className="grid stats" style={{ marginTop: "1rem" }}>
        <div className="card stat"><div className="n">{stats.firms.toLocaleString()}</div><div className="l">GPs tracked</div></div>
        <div className="card stat"><div className="n">{stats.pe.toLocaleString()}</div><div className="l">Private equity</div></div>
        <div className="card stat"><div className="n">{stats.vc.toLocaleString()}</div><div className="l">Venture capital</div></div>
        <div className="card stat"><div className="n">{stats.raising.toLocaleString()}</div><div className="l">Funds in market</div></div>
      </div>
      <div className="two" style={{ marginTop: "1.25rem" }}>
        <section>
          <h2>Largest funds in market <Link className="small" href="/funds">See all</Link></h2>
          <table className="list">
            <thead><tr><th>Fund</th><th>Status</th><th className="num">Target</th></tr></thead>
            <tbody>
              {funds.funds.slice(0, 10).map((f) => (
                <tr key={f.id}>
                  <td><Link href={`/firms/${f.firms.id}`}>{f.name}</Link><div className="muted small">{f.firms.name}</div></td>
                  <td><span className="tag gold">{titleCase(f.status)}</span></td>
                  <td className="num">{fundSize(f.target_size_low_usd_m, f.target_size_high_usd_m)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
        <section>
          <h2>Recent updates <Link className="small" href="/updates">See all</Link></h2>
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
      </div>
    </>
  );
}
