import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { listFunds } from "@/lib/data/portal";
import { fundSize, date, titleCase } from "@/lib/format";
import Pager from "@/components/Pager";

export default async function FundsPage({ searchParams }: PageProps<"/funds">) {
  const v = await requireViewer();
  const sp = await searchParams;
  const one = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const filters = { status: one("status"), type: one("type") };
  const { funds, total, page, pageSize } = await listFunds(v, { ...filters, page: Number(one("page")) || 1 });
  return (
    <>
      <h1>Raising now</h1>
      <p className="muted">Funds that are pre-marketing, raising, or past a first close.</p>
      <form className="filters">
        <label className="field"><span>Status</span>
          <select name="status" defaultValue={filters.status ?? ""}>
            <option value="">All in market</option><option value="pre-marketing">Pre-marketing</option><option value="raising">Raising</option><option value="first close">First close</option>
          </select>
        </label>
        <label className="field"><span>Type</span>
          <select name="type" defaultValue={filters.type ?? ""}><option value="">All</option><option>PE</option><option>VC</option></select>
        </label>
        <button className="btn primary">Filter</button>
        <span className="muted small">{total.toLocaleString()} funds</span>
      </form>
      <table className="list">
        <thead><tr><th>Fund</th><th>GP</th><th>Status</th><th className="num">Target size</th><th>Vintage</th><th>First close</th></tr></thead>
        <tbody>
          {funds.map((f) => (
            <tr key={f.id}>
              <td>{f.name}</td>
              <td><Link href={`/firms/${f.firms.id}`}>{f.firms.name}</Link> <span className={`tag ${f.firms.gp_type}`}>{f.firms.gp_type}</span>{f.firms.geography && <div className="muted small">{f.firms.geography}</div>}</td>
              <td><span className="tag gold">{titleCase(f.status)}</span></td>
              <td className="num">{fundSize(f.target_size_low_usd_m, f.target_size_high_usd_m)}</td>
              <td>{f.vintage ?? "—"}</td>
              <td>{date(f.first_close) || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager page={page} total={total} pageSize={pageSize} params={filters} />
    </>
  );
}
