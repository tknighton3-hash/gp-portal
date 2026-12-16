"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { db } from "@/lib/supabase/admin";
import { requireAdmin } from "@/lib/viewer";
import { audit } from "@/lib/audit";
import { normalizeLinkedIn } from "@/lib/linkedin";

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

// Firm fields the extraction also fills. Editing one records it in
// edited_fields, so ingest/load.py won't overwrite it later.
const EDITABLE = ["name", "gp_type", "stage", "strategy", "sectors", "geography", "website", "hq_city", "hq_state", "hq_country", "region", "other_offices"] as const;

/** "@foo.com, Bar.co.uk" -> ["foo.com", "bar.co.uk"]; used to match calendar meetings. */
function emailDomains(raw: string): string[] | null {
  const l = [...new Set(raw.split(/[\s,;]+/).map((x) => x.trim().toLowerCase().replace(/^.*@/, "").replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, ""))
    .filter((x) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(x)))];
  return l.length ? l : null;
}

export async function saveFirmAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const { data: cur, error: readErr } = await db().from("firms")
    .select("name, gp_type, stage, strategy, sectors, geography, website, hq_city, hq_state, hq_country, region, other_offices, edited_fields, linkedin_url, linkedin_source").eq("id", id).single();
  if (readErr) throw readErr;
  const gpType = str(form, "gp_type");
  const next: Record<(typeof EDITABLE)[number], unknown> = {
    name: str(form, "name") || cur.name,
    gp_type: ["PE", "VC", "GE"].includes(gpType) ? gpType : null,
    stage: str(form, "stage") || null,
    strategy: str(form, "strategy") || null,
    sectors: (() => { const l = str(form, "sectors").split(",").map((x) => x.trim()).filter(Boolean); return l.length ? l : null; })(),
    geography: str(form, "geography") || null,
    website: str(form, "website") || null,
    hq_city: str(form, "hq_city") || null,
    hq_state: str(form, "hq_state").toUpperCase() || null,
    hq_country: str(form, "hq_country") || null,
    region: ["US", "Europe", "RoW"].includes(str(form, "region")) ? str(form, "region") : null,
    other_offices: (() => { const l = str(form, "other_offices").split(";").map((x) => x.trim()).filter(Boolean); return l.length ? l : null; })(),
  };
  const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  const changed = EDITABLE.filter((k) => !same(next[k], (cur as Record<string, unknown>)[k]));
  const summary = str(form, "summary_client");
  const linkedin = normalizeLinkedIn(str(form, "linkedin_url"));
  const patch = {
    ...Object.fromEntries(changed.map((k) => [k, next[k]])),
    edited_fields: [...new Set([...(cur.edited_fields ?? []), ...changed])],
    summary_client: summary || null,
    // Saving the summary counts as reviewing the latest AI draft.
    summary_draft_updated_at: null,
    hidden_from_clients: bool(form, "hidden_from_clients"),
    notes_hidden_from_clients: bool(form, "notes_hidden_from_clients"),
    linkedin_url: linkedin,
    linkedin_source: !linkedin ? null : linkedin === cur.linkedin_url ? cur.linkedin_source : "admin",
    email_domains: emailDomains(str(form, "email_domains")),
    hq_estimated: bool(form, "hq_estimated"),
    updated_at: new Date().toISOString(),
  };
  const { error } = await db().from("firms").update(patch).eq("id", id);
  if (error) throw error;
  await audit(admin, "admin_change", {
    firmId: id,
    detail: `firm saved (hidden=${patch.hidden_from_clients}, notes hidden=${patch.notes_hidden_from_clients}, summary ${summary ? "set" : "cleared"}${changed.length ? `, edited ${changed.join(", ")}` : ""})`,
  });
  revalidatePath(`/admin/firms/${id}`);
}

export async function approveDraftAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const { data } = await db().from("firms").select("summary_client_draft").eq("id", id).single();
  if (!data?.summary_client_draft) return;
  await db().from("firms").update({ summary_client: data.summary_client_draft, summary_draft_updated_at: null, updated_at: new Date().toISOString() }).eq("id", id);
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
      await db().from("firms").update({ summary_client: data.summary_client_draft, summary_draft_updated_at: null, updated_at: new Date().toISOString() }).eq("id", id);
      n++;
    }
  }
  await audit(admin, "admin_change", { detail: `approved ${n} AI client summary drafts in bulk` });
  revalidatePath("/admin/firms");
}

/** Team members. Anything Trey adds or edits is marked manual, so re-loading
 *  the extracted data keeps it. */
export async function savePersonAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const firmId = num(form, "firm_id");
  const patch = {
    name: str(form, "name") || null,
    role: str(form, "role") || null,
    linkedin_url: normalizeLinkedIn(str(form, "linkedin_url")),
    manual: true,
  };
  const { error } = await db().from("people").update(patch).eq("id", id).eq("firm_id", firmId);
  if (error) throw new Error(/duplicate/i.test(error.message) ? "Another person at this GP already has that LinkedIn link." : error.message);
  await audit(admin, "admin_change", { firmId, detail: `edited person ${id} (${patch.name ?? ""})` });
  revalidatePath(`/admin/firms/${firmId}`);
}

export async function addPersonAction(form: FormData) {
  const admin = await requireAdmin();
  const firmId = num(form, "firm_id");
  const name = str(form, "name");
  const linkedin = normalizeLinkedIn(str(form, "linkedin_url"));
  if (!name && !linkedin) return;
  const row = { firm_id: firmId, name: name || null, role: str(form, "role") || null, linkedin_url: linkedin, manual: true, hidden_from_clients: false };
  // If the link is already on file for this GP (say, without a name), fill that row in.
  const existing = linkedin
    ? (await db().from("people").select("id").eq("firm_id", firmId).ilike("linkedin_url", linkedin).maybeSingle()).data
    : null;
  const { error } = existing
    ? await db().from("people").update(row).eq("id", existing.id)
    : await db().from("people").insert(row);
  if (error) throw error;
  await audit(admin, "admin_change", { firmId, detail: `added person ${name || linkedin}` });
  revalidatePath(`/admin/firms/${firmId}`);
}

export async function setPersonHiddenAction(form: FormData) {
  const admin = await requireAdmin();
  const id = num(form, "id");
  const firmId = num(form, "firm_id");
  const hidden = str(form, "hidden") === "1";
  await db().from("people").update({ hidden_from_clients: hidden, manual: true }).eq("id", id).eq("firm_id", firmId);
  await audit(admin, "admin_change", { firmId, detail: `${hidden ? "hid" : "restored"} person ${id}` });
  revalidatePath(`/admin/firms/${firmId}`);
}
