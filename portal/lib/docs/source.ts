import "server-only";
import { readFile } from "node:fs/promises";
import path from "node:path";

/**
 * Reads document bytes from OneDrive through Microsoft Graph, using an app
 * registration with read-only access. Files are fetched server-side only; no
 * OneDrive link ever reaches the browser.
 *
 * Set MS_TENANT_ID, MS_CLIENT_ID, MS_CLIENT_SECRET and either MS_DRIVE_USER
 * (the OneDrive owner's sign-in email) or MS_DRIVE_ID. ONEDRIVE_BASE_PATH is the
 * folder that holds "PE Prelim DD" and "VC Prelim DD", relative to the drive
 * root (empty if they sit at the top of the OneDrive).
 *
 * For local development, DOCUMENTS_LOCAL_ROOT reads from a folder on disk instead.
 */

export type FileStream = { body: ReadableStream<Uint8Array>; size: number | null };

let token: { value: string; expires: number } | null = null;

export async function graphToken(): Promise<string> {
  if (token && token.expires > Date.now() + 60_000) return token.value;
  const tenant = process.env.MS_TENANT_ID;
  const id = process.env.MS_CLIENT_ID;
  const secret = process.env.MS_CLIENT_SECRET;
  if (!tenant || !id || !secret) throw new DocumentSourceError("OneDrive access is not set up yet");
  const res = await fetch(`https://login.microsoftonline.com/${encodeURIComponent(tenant)}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: id,
      client_secret: secret,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
    cache: "no-store",
  });
  if (!res.ok) throw new DocumentSourceError(`Microsoft sign-in failed (${res.status})`);
  const j = (await res.json()) as { access_token: string; expires_in: number };
  token = { value: j.access_token, expires: Date.now() + j.expires_in * 1000 };
  return token.value;
}

/** Drops the cached token, so the next call gets one with newly granted permissions. */
export function resetGraphToken(): void {
  token = null;
}

/** The application permissions (roles) inside a Graph token. Names only, no secrets. */
export function tokenRoles(value: string): string[] {
  try {
    const payload = JSON.parse(Buffer.from(value.split(".")[1], "base64url").toString("utf8")) as { roles?: string[] };
    return payload.roles ?? [];
  } catch {
    return [];
  }
}

export class DocumentSourceError extends Error {}

export function drivePrefix(): string {
  if (process.env.MS_DRIVE_ID) return `drives/${encodeURIComponent(process.env.MS_DRIVE_ID)}`;
  if (process.env.MS_DRIVE_USER) return `users/${encodeURIComponent(process.env.MS_DRIVE_USER)}/drive`;
  throw new DocumentSourceError("OneDrive access is not set up yet");
}

export function safeRelative(rel: string): string[] {
  const parts = rel.split("/").filter(Boolean);
  if (parts.some((p) => p === ".." || p === ".")) throw new DocumentSourceError("Bad document path");
  return parts;
}

export async function openDocument(relPath: string, onedriveId?: string | null): Promise<FileStream> {
  const parts = safeRelative(relPath);

  const localRoot = process.env.DOCUMENTS_LOCAL_ROOT;
  if (localRoot && process.env.NODE_ENV !== "production") {
    const buf = await readFile(path.join(localRoot, ...parts)).catch(() => {
      throw new DocumentSourceError("File not found");
    });
    return { body: new Blob([new Uint8Array(buf)]).stream(), size: buf.length };
  }

  // The sync records each file's OneDrive id, which keeps working after a rename.
  let url: string;
  if (onedriveId) {
    url = `https://graph.microsoft.com/v1.0/${drivePrefix()}/items/${encodeURIComponent(onedriveId)}/content`;
  } else {
    const base = safeRelative(process.env.ONEDRIVE_BASE_PATH || "");
    const itemPath = [...base, ...parts].map(encodeURIComponent).join("/");
    url = `https://graph.microsoft.com/v1.0/${drivePrefix()}/root:/${itemPath}:/content`;
  }
  const res = await fetch(url, { headers: { authorization: `Bearer ${await graphToken()}` }, cache: "no-store" });
  if (res.status === 404) throw new DocumentSourceError("File not found in OneDrive");
  if (!res.ok || !res.body) throw new DocumentSourceError(`OneDrive returned ${res.status}`);
  const len = res.headers.get("content-length");
  return { body: res.body, size: len ? Number(len) : null };
}

export async function readAll(stream: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  return new Uint8Array(await new Response(stream).arrayBuffer());
}
