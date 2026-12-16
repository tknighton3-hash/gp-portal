import Header from "@/components/Header";
import { requireViewer } from "@/lib/viewer";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const viewer = await requireViewer();
  return (
    <>
      <Header viewer={viewer} />
      <main className="page">{children}</main>
      <div className="confidential">Confidential. For the use of {viewer.kind === "client" ? viewer.client.name : "authorized clients"} only. Do not distribute.</div>
    </>
  );
}
