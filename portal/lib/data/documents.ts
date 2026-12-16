import "server-only";
import { db } from "@/lib/supabase/admin";
import { CLIENT_HIDDEN_EXTS, CLIENT_HIDDEN_FILE_NAME } from "@/lib/visibility";
import { canSeeNda, canDownloadNda, type Viewer } from "@/lib/viewer";

export type DocRow = {
  id: number;
  firm_id: number;
  path: string;
  file_name: string;
  ext: string | null;
  size_bytes: number | null;
  modified_at: string | null;
  is_nda: boolean;
  is_internal_note: boolean;
  onedrive_id: string | null;
  removed_at: string | null;
  firms: { id: number; name: string; hidden_from_clients: boolean; notes_hidden_from_clients: boolean };
};

export type DocDecision =
  | { ok: true; doc: DocRow; canView: boolean; canDownload: boolean; watermark: boolean }
  | { ok: false; doc: DocRow | null; reason: string };

/** The one place that decides whether a viewer may open a document. */
export async function checkDocument(viewer: Viewer, id: number): Promise<DocDecision> {
  const { data } = await db()
    .from("documents")
    .select("id, firm_id, path, file_name, ext, size_bytes, modified_at, is_nda, is_internal_note, onedrive_id, removed_at, firms!inner(id, name, hidden_from_clients, notes_hidden_from_clients)")
    .eq("id", id)
    .maybeSingle();
  const doc = data as unknown as DocRow | null;
  if (!doc) return { ok: false, doc: null, reason: "not found" };
  if (doc.removed_at) return { ok: false, doc, reason: "deleted in OneDrive" };
  const ext = (doc.ext || "").toLowerCase();
  const isPdf = ext === "pdf";
  if (viewer.kind === "admin") {
    return { ok: true, doc, canView: isPdf, canDownload: true, watermark: false };
  }
  // Trey's Word meeting notes are shown to clients unless he hid them for this GP.
  if (doc.is_internal_note && doc.firms.notes_hidden_from_clients) return { ok: false, doc, reason: "notes hidden for this GP" };
  if (doc.firms.hidden_from_clients) return { ok: false, doc, reason: "firm hidden" };
  if (CLIENT_HIDDEN_EXTS.includes(ext)) return { ok: false, doc, reason: "file type hidden" };
  if (CLIENT_HIDDEN_FILE_NAME.test(doc.file_name)) return { ok: false, doc, reason: "NDA agreement" };
  if (doc.is_nda && !canSeeNda(viewer)) return { ok: false, doc, reason: "client not NDA-covered" };
  if (doc.is_nda) {
    // NDA files: PDFs open in the viewer with a watermark; downloads only if
    // Trey turned them on for this client (and those are watermarked too).
    return { ok: true, doc, canView: isPdf, canDownload: canDownloadNda(viewer) && isPdf, watermark: true };
  }
  return { ok: true, doc, canView: isPdf, canDownload: true, watermark: false };
}

const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  xls: "application/vnd.ms-excel",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  doc: "application/msword",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  zip: "application/zip",
  mp4: "video/mp4",
};

export function contentType(ext: string | null): string {
  return TYPES[(ext || "").toLowerCase()] || "application/octet-stream";
}
