import { getViewer } from "@/lib/viewer";
import { audit } from "@/lib/audit";
import { checkDocument, contentType } from "@/lib/data/documents";
import { openDocument, readAll, DocumentSourceError } from "@/lib/docs/source";
import { watermarkPdf } from "@/lib/docs/watermark";

export const dynamic = "force-dynamic";

function error(status: number, message: string) {
  return new Response(message, { status, headers: { "content-type": "text/plain", "cache-control": "no-store" } });
}

/** Streams one document to a signed-in viewer after checking access and
 *  writing the access log. ?download=1 asks for an attachment. */
export async function GET(request: Request, ctx: RouteContext<"/api/documents/[id]">) {
  const viewer = await getViewer();
  if (!viewer) return error(401, "Not signed in");
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id)) return error(404, "Not found");

  const wantDownload = new URL(request.url).searchParams.get("download") === "1";
  const decision = await checkDocument(viewer, id);
  if (!decision.ok) {
    await audit(viewer, "document_denied", { documentId: decision.doc?.id, firmId: decision.doc?.firm_id, detail: decision.reason });
    return error(404, "Not found");
  }
  const { doc } = decision;
  if (wantDownload ? !decision.canDownload : !decision.canView) {
    await audit(viewer, "document_denied", { documentId: doc.id, firmId: doc.firm_id, detail: wantDownload ? "download not allowed" : "no viewer for this file type" });
    return error(403, "This file can't be opened here. Contact us for access.");
  }

  await audit(viewer, wantDownload ? "download_document" : "view_document", { documentId: doc.id, firmId: doc.firm_id });

  let body: ReadableStream<Uint8Array>;
  let size: number | null;
  try {
    const file = await openDocument(doc.path, doc.onedrive_id);
    if (decision.watermark && viewer.kind === "client") {
      let stamped: Uint8Array;
      try {
        stamped = await watermarkPdf(await readAll(file.body), viewer.client.name, viewer.email);
      } catch {
        return error(422, "This file can't be shown securely in the portal. Contact us for a copy.");
      }
      body = new Blob([stamped as BlobPart]).stream();
      size = stamped.length;
    } else {
      body = file.body;
      size = file.size;
    }
  } catch (e) {
    const msg = e instanceof DocumentSourceError ? e.message : "Could not load the file";
    console.error("document fetch failed", doc.id, e);
    return error(502, msg);
  }

  const name = doc.file_name.replace(/[\r\n"]/g, "");
  const headers: Record<string, string> = {
    "content-type": contentType(doc.ext),
    "content-disposition": `${wantDownload ? "attachment" : "inline"}; filename*=UTF-8''${encodeURIComponent(name)}`,
    "cache-control": "private, no-store",
    "x-content-type-options": "nosniff",
  };
  if (size) headers["content-length"] = String(size);
  // Streamed, so large files are not cut off by the hosting response limit.
  return new Response(body, { headers });
}
