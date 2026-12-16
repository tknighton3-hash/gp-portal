import Link from "next/link";
import Header from "@/components/Header";
import { requireAdmin } from "@/lib/viewer";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireAdmin();
  return (
    <>
      <Header viewer={viewer} />
      <main className="page">
        <nav className="row" style={{ marginBottom: "1.25rem" }}>
          <Link className="btn small" href="/admin">Clients</Link>
          <Link className="btn small" href="/admin/firms">GP summaries and visibility</Link>
          <Link className="btn small" href="/admin/log">Access log</Link>
          <Link className="btn small" href="/admin/sync">OneDrive sync</Link>
        </nav>
        {children}
      </main>
    </>
  );
}
