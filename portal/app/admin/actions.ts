"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/viewer";
import { audit } from "@/lib/audit";

const bool = (f: FormData, k: string) => f.get(k) === "on";
const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const num = (f: FormData, k: string) => {
  const n = Number(f.get(k));
  if (!Number.isInteger(n)) throw new Error(`Bad ${k}`);
  return n;
};

export async function createClientAction(form: FormData) {
  const admin = await requireAdmin();
  const name = str(form, "name");
  if (!name) return;
  const { data, error } = await db().from("clients")
    .insert({ name, nda_covered: bool(form, "nda_covered"), active: true, allow_nda_download: false })
    .select("id").single();
  if (error) throw error;
  await audit(admin, "admin_change", { detail: `created client ${data.id} ${name}` });
  redirect(`/admin/clients/${data.id}`);
}

export async function updateClientAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const patch = {
    name: str(form, "name"),
    nda_covered: bool(form, "nda_covered"),
    allow_nda_download: bool(form, "allow_nda_download"),
    active: bool(form, "active"),
  };
  const { error } = await db().from("clients").update(patch).eq("id", id);
  if (error) throw error;
  await audit(admin, "admin_change", { detail: `updated client ${id} ${JSON.stringify(patch)}` });
  revalidatePath(`/admin/clients/${id}`);
}

export async function addUserAction(form: FormData) {
  const admin = await requireAdmin();
  const clientId = num(form, "client_id");
  const email = str(form, "email").toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return;
  const { error } = await db().from("client_users").insert({ client_id: clientId, email, name: str(form, "name") || null });
  if (error && !/duplicate/i.test(error.message)) throw error;
  await audit(admin, "admin_change", { detail: `added user ${email} to client ${clientId}` });
  revalidatePath(`/admin/clients/${clientId}`);
}

export async function removeUserAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const clientId = num(form, "client_id");
  const { data } = await db().from("client_users").delete().eq("id", id).select("email").maybeSingle();
  await audit(admin, "admin_change", { detail: `removed user ${data?.email ?? id} from client ${clientId}` });
  revalidatePath(`/admin/clients/${clientId}`);
}

export async function saveFirmAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const summary = str(form, "summary_client");
  const patch = { summary_client: summary || null, hidden_from_clients: bool(form, "hidden_from_clients"), updated_at: new Date().toISOString() };
  const { error } = await db().from("firms").update(patch).eq("id", id);
  if (error) throw error;
  await audit(admin, "admin_change", { firmId: id, detail: `firm saved (hidden=${patch.hidden_from_clients}, summary ${summary ? "set" : "cleared"})` });
  const next = str(form, "next");
  if (next && /^\/admin\/firms(\/\d+)?(\?[\w=&%.+-]*)?$/.test(next)) redirect(next);
  revalidatePath(`/admin/firms/${id}`);
}

export async function approveDraftAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const { data } = await db().from("firms").select("summary_client_draft").eq("id", id).single();
  if (!data?.summary_client_draft) return;
  await db().from("firms").update({ summary_client: data.summary_client_draft, updated_at: new Date().toISOString() }).eq("id", id);
  await audit(admin, "admin_change", { firmId: id, detail: "approved AI client summary draft" });
  revalidatePath("/admin/firms");
}

export async function approvePageAction(form: FormData) {
  const admin = await requireAdmin();
  const ids = String(form.get("ids") || "").split(",").map(Number).filter(Number.isInteger);
  let n = 0;
  for (const id of ids) {
    const { data } = await db().from("firms").select("summary_client, summary_client_draft").eq("id", id).single();
    if (data && !data.summary_client && data.summary_client_draft) {
      await db().from("firms").update({ summary_client: data.summary_client_draft, updated_at: new Date().toISOString() }).eq("id", id);
      n++;
    }
  }
  await audit(admin, "admin_change", { detail: `approved ${n} AI client summary drafts in bulk` });
  revalidatePath("/admin/firms");
}
