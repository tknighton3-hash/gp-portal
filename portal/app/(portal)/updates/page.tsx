import Link from "next/link";
import { requireViewer } from "@/lib/viewer";
import { listUpdates } from "@/lib/data/portal";
import { date } from "@/lib/format";
import Pager from "@/components/Pager";

export default async function UpdatesPage({ searchParams }: PageProps<"/updates">) {
  const v = await requireViewer();
  const sp = await searchParams;
  const page = Number(typeof sp.page === "string" ? sp.page : 1) || 1;
  const { updates, total, pageSize } = await listUpdates(v, page);
  return (
    <>
      <h1>GP update emails uploaded to OneDrive</h1>
      <p className="muted">Latest news from GPs, newest first.</p>
      <table className="list" style={{ marginTop: "1rem" }}>
        <thead><tr><th>Date</th><th>GP</th><th>Update</th></tr></thead>
        <tbody>
          {updates.map((u) => (
            <tr key={u.id}>
              <td className="small" style={{ whiteSpace: "nowrap" }}>{date(u.occurred_on)}</td>
              <td><Link href={`/firms/${u.firms.id}`}>{u.firms.name}</Link> <span className={`tag ${u.firms.gp_type}`}>{u.firms.gp_type}</span></td>
              <td>{u.title}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <Pager page={page} total={total} pageSize={pageSize} params={{}} />
    </>
  );
}
