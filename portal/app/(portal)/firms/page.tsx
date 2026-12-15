import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { listFirms } from "@/lib/data/portal";
import FirmTags from "@/components/FirmTags";
import Pager from "@/components/Pager";

export default async function FirmsPage({ searchParams }: PageProps<"/firms">) {
  const v = await requireViewer();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const filters = { q: one("q"), type: one("type"), stage: one("stage") };
  const { firms, total, page, pageSize } = await listFirms(v, { ...filters, page: Number(one("page")) || 1 });
  return (
    <>
      <h1>GPs</h1>
      <form className="filters">
        <label className="field"><span>Search</span><input name="q" defaultValue={filters.q} placeholder="Name, strategy or location" /></label>
        <label className="field"><span>Type</span>
          <select name="type" defaultValue={filters.type ?? ""}><option value="">All</option><option>PE</option><option>VC</option></select>
        </label>
        <label className="field"><span>Stage</span>
          <select name="stage" defaultValue={filters.stage ?? ""}>
            <option value="">All</option><option value="pre-firm">Pre-firm</option><option value="emerging">Emerging</option><option value="established">Established</option>
          </select>
        </label>
        <button className="btn primary">Filter</button>
        <span className="muted small">{total.toLocaleString()} GPs</span>
      </form>
      <table className="list">
        <thead><tr><th>GP</th><th>Strategy</th><th>Location</th></tr></thead>
        <tbody>
          {firms.map((f) => (
            <tr key={f.id}>
              <td style={{ minWidth: 200 }}><Link href={`/firms/${f.id}`}><strong>{f.name}</strong></Link><div><FirmTags gpType={f.gp_type} stage={f.stage} hidden={v.kind === "admin" && f.hidden_from_clients} /></div></td>
              <td className="small">{f.strategy || <span className="muted">—</span>}</td>
              <td className="small">{f.geography || <span className="muted">—</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager page={page} total={total} pageSize={pageSize} params={filters} />
    </>
  );
}
