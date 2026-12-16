import Link from "next/link";
import { notFound } from "next/navigation";
import { requireViewer } from "@/lib/viewer";
import { checkDocument } from "@/lib/data/documents";
import { audit } from "@/lib/audit";
import { date, fileSize } from "@/lib/format";

export default async function DocumentPage({ params }: PageProps<"/documents/[id]">) {
  const v = await requireViewer();
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const d = await checkDocument(v, id);
  if (!d.ok) {
    await audit(v, "document_denied", { documentId: d.doc?.id, firmId: d.doc?.firm_id, detail: d.reason });
    notFound();
  }
  const { doc } = d;
  return (
    <>
      <p className="small"><Link href={`/firms/${doc.firm_id}`}>← {doc.firms.name}</Link></p>
      <div className="row">
        <h1 style={{ marginBottom: 0 }}>{doc.file_name}</h1>
        {doc.is_nda && <span className="tag nda">NDA</span>}
      </div>
      <p className="muted small">{(doc.ext || "").toUpperCase()} · {fileSize(doc.size_bytes)} · {date(doc.modified_at)}</p>
      {doc.is_nda && v.kind === "client" && (
        <p className="notice small">Confidential material provided under NDA. Every page is watermarked with your name and this view is logged.</p>
      )}
      <div className="row" style={{ margin: ".75rem 0" }}>
        {d.canDownload && <a className="btn" href={`/api/documents/${doc.id}?download=1`}>Download</a>}
      </div>
      {d.canView ? (
        <iframe className="viewer" src={`/api/documents/${doc.id}#toolbar=0`} title={doc.file_name} />
      ) : !d.canDownload ? (
        <p className="muted">This file type can&apos;t be viewed in the portal. Contact us if you need it.</p>
      ) : null}
    </>
  );
}
