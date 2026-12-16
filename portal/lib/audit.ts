import "server-only";
import { headers } from "next/headers";
import { db } from "@/lib/supabase/admin";
import type { Viewer } from "@/lib/viewer";

export type AuditAction =
  | "sign_in"
  | "sign_in_denied"
  | "sign_out"
  | "view_firm"
  | "view_document"
  | "download_document"
  | "document_denied"
  | "admin_change";

/** Writes one row to access_log. Failures are reported but never shown to the
 *  user; document routes call this before sending any file bytes. */
export async function audit(
  viewer: Viewer | { kind: "anonymous"; email: string } | null,
  action: AuditAction,
  opts: { firmId?: number | null; documentId?: number | null; detail?: string } = {},
): Promise<void> {
  const h = await headers();
  const ip = (h.get("x-forwarded-for") || "").split(",")[0].trim() || h.get("x-real-ip") || null;
  const row = {
    client_user_id: viewer?.kind === "client" ? viewer.clientUserId : null,
    client_id: viewer?.kind === "client" ? viewer.client.id : null,
    actor_email: viewer?.email ?? null,
    firm_id: opts.firmId ?? null,
    document_id: opts.documentId ?? null,
    action,
    detail: opts.detail ?? null,
    ip,
    user_agent: h.get("user-agent")?.slice(0, 300) ?? null,
  };
  const { error } = await db().from("access_log").insert(row);
  if (error) {
    console.error("access_log insert failed", error.message);
    throw new Error("Could not record access");
  }
}
