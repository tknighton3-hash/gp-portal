"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/viewer";
import { audit } from "@/lib/audit";
import { runSync } from "@/lib/sync/run";
import { purgeExcludedMeetings, syncCalendar } from "@/lib/calendar/sync";
import { db } from "@/lib/supabase/admin";
import { estimateMissingHq } from "@/lib/sync/hq";
import { findPersonCities } from "@/lib/sync/person-cities";

/** Starts a sync now. It runs after the page responds; refresh to see it. */
export async function syncNowAction() {
  const admin = await requireAdmin();
  await audit(admin, "admin_change", { detail: "started a OneDrive and calendar sync" });
  after(async () => {
    await syncCalendar();
    await runSync("admin", 600_000);
  });
  revalidatePath("/admin/sync");
}

/** Adds an LP or client whose meetings must never be read from the calendar. */
export async function addExclusionAction(form: FormData) {
  const admin = await requireAdmin();
  const raw = String(form.get("pattern") ?? "").trim().toLowerCase().replace(/^.*@/, "").replace(/^www\./, "");
  const label = String(form.get("label") ?? "").trim().slice(0, 120) || null;
  if (raw.length < 3 || !/^[a-z0-9.-]+$/.test(raw)) return;
  const { error } = await db().from("calendar_exclusions").upsert({ pattern: raw, label }, { onConflict: "pattern" });
  if (error) throw new Error(error.message);
  const removed = await purgeExcludedMeetings();
  await audit(admin, "admin_change", { detail: `excluded calendar meetings with ${raw}${label ? ` (${label})` : ""}; removed ${removed} stored` });
  revalidatePath("/admin/sync");
}

/** One-off AI pass: estimates HQ and region for GPs with a folder but no region. Runs after the page responds. */
export async function estimateHqAction() {
  const admin = await requireAdmin();
  await audit(admin, "admin_change", { detail: "started estimating missing HQs with AI" });
  after(async () => {
    try {
      const r = await estimateMissingHq();
      await audit(admin, "admin_change", {
        detail: `estimated HQs with AI: ${r.placed} placed of ${r.tried} tried, ${r.left} left, ${r.errors} errors, USD ${r.costUsd}`,
      });
    } catch (e) {
      await audit(admin, "admin_change", { detail: `HQ estimate failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    revalidatePath("/admin/sync");
  });
  revalidatePath("/admin/sync");
}

export async function removeExclusionAction(form: FormData) {
  const admin = await requireAdmin();
  const pattern = String(form.get("pattern") ?? "");
  const { error } = await db().from("calendar_exclusions").delete().eq("pattern", pattern);
  if (error) throw new Error(error.message);
  await audit(admin, "admin_change", { detail: `stopped excluding calendar meetings with ${pattern}` });
  revalidatePath("/admin/sync");
}

/** One-off AI pass: finds team members' own cities in each GP's notes, emails and bios. Runs after the page responds. */
export async function findPersonCitiesAction() {
  const admin = await requireAdmin();
  await audit(admin, "admin_change", { detail: "started finding team members' cities with AI" });
  after(async () => {
    try {
      const r = await findPersonCities();
      await audit(admin, "admin_change", {
        detail: `found team cities with AI: ${r.found} people in ${r.tried} GPs, ${r.left} GPs left, ${r.errors} errors, USD ${r.costUsd}`,
      });
    } catch (e) {
      await audit(admin, "admin_change", { detail: `team city pass failed: ${e instanceof Error ? e.message : String(e)}` });
    }
    revalidatePath("/admin/sync");
  });
  revalidatePath("/admin/sync");
}
