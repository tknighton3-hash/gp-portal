import Link from "next/link";

export type LogRow = {
  id: number; at: string; action: string; actor_email: string | null; detail: string | null; ip: string | null;
  firm_id: number | null; document_id: number | null;
  firms: { name: string } | null; documents: { file_name: string; is_nda: boolean } | null;
  clients?: { name: string } | null;
};

const LABELS: Record<string, string> = {
  sign_in: "Signed in", sign_in_denied: "Sign-in refused", sign_out: "Signed out", view_firm: "Viewed GP",
  view_document: "Viewed document", download_document: "Downloaded document", document_denied: "Document refused",
  admin_change: "Admin change",
};

export default function LogTable({ rows, showClient }: { rows: LogRow[]; showClient?: boolean }) {
  return (
    <table className="list">
      <thead><tr><th>When (UTC)</th>{showClient && <th>Client</th>}<th>User</th><th>Action</th><th>What</th><th>IP</th></tr></thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.id}>
            <td className="small" style={{ whiteSpace: "nowrap" }}>{r.at.replace("T", " ").slice(0, 19)}</td>
            {showClient && <td className="small">{r.clients?.name ?? <span className="muted">—</span>}</td>}
            <td className="small">{r.actor_email}</td>
            <td className="small">{LABELS[r.action] ?? r.action}</td>
            <td className="small">
              {r.firms && <Link href={`/firms/${r.firm_id}`}>{r.firms.name}</Link>}
              {r.documents && <> · <Link href={`/documents/${r.document_id}`}>{r.documents.file_name}</Link> {r.documents.is_nda && <span className="tag nda">NDA</span>}</>}
              {r.detail && <div className="muted">{r.detail}</div>}
            </td>
            <td className="small muted">{r.ip}</td>
          </tr>
        ))}
        {!rows.length && <tr><td colSpan={6} className="muted">No activity yet.</td></tr>}
      </tbody>
    </table>
  );
}
