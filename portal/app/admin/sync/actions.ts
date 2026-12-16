"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/viewer";
import { audit } from "@/lib/audit";
import { runSync } from "@/lib/sync/run";

/** Starts a sync now. It runs after the page responds; refresh to see it. */
export async function syncNowAction() {
  const admin = await requireAdmin();
  await audit(admin, "admin_change", { detail: "started a OneDrive sync" });
  after(async () => {
    await runSync("admin", 650_000);
  });
  revalidatePath("/admin/sync");
}
