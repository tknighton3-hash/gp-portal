import "server-only";
import { cache } from "react";
import { redirect, notFound } from "next/navigation";
import { authClient } from "@/lib/supabase/server";
import { db } from "@/lib/supabase/admin";
import { env } from "@/lib/env";

export type Client = {
  id: number;
  name: string;
  nda_covered: boolean;
  allow_nda_download: boolean;
  active: boolean;
};

export type Viewer =
  | { kind: "admin"; email: string }
  | { kind: "client"; email: string; clientUserId: number; client: Client };

/** Who is signed in, re-checked against the database on every request so that
 *  switching a client off or removing a user cuts access straight away. */
export const getViewer = cache(async (): Promise<Viewer | null> => {
  const supabase = await authClient();
  const { data } = await supabase.auth.getUser();
  const email = data.user?.email?.toLowerCase();
  if (!email) return null;
  if (env.adminEmails().includes(email)) return { kind: "admin", email };
  const { data: row } = await db()
    .from("client_users")
    .select("id, email, clients!inner(id, name, nda_covered, allow_nda_download, active)")
    .ilike("email", email)
    .maybeSingle();
  if (!row) return null;
  const client = row.clients as unknown as Client;
  if (!client.active) return null;
  return { kind: "client", email, clientUserId: row.id, client };
});

export async function requireViewer(): Promise<Viewer> {
  const v = await getViewer();
  if (!v) redirect("/login?denied=1");
  return v;
}

export async function requireAdmin(): Promise<{ kind: "admin"; email: string }> {
  const v = await requireViewer();
  if (v.kind !== "admin") notFound();
  return v;
}

/** NDA material is visible to admins and to NDA-covered clients. */
export function canSeeNda(v: Viewer): boolean {
  return v.kind === "admin" || v.client.nda_covered;
}

/** Whether a client may download NDA files instead of only viewing them. */
export function canDownloadNda(v: Viewer): boolean {
  return v.kind === "admin" || (v.client.nda_covered && v.client.allow_nda_download);
}

export function viewerLabel(v: Viewer): string {
  return v.kind === "admin" ? "Admin" : v.client.name;
}
