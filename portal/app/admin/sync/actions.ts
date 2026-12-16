"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/viewer";
import { audit } from "@/lib/audit";
import { runSync } from "@/lib/sync/run";
import { syncCalendar } from "@/lib/calendar/sync";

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
