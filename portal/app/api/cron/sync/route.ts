import type { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { runSync } from "@/lib/sync/run";
import { syncCalendar } from "@/lib/calendar/sync";

// Vercel calls this every hour (vercel.json). It sends CRON_SECRET as a bearer
// token; anything else is refused.
export const maxDuration = 800;
export const dynamic = "force-dynamic";

function authorized(request: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get("authorization") || "";
  if (!secret) return false;
  const a = Buffer.from(header);
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function GET(request: NextRequest) {
  if (!authorized(request)) return new Response("Unauthorized", { status: 401 });
  const calendar = await syncCalendar(); // quick; never blocks the OneDrive sync
  const result = await runSync("cron", 600_000);
  return Response.json({ ...result, calendar }, { status: result.status === "error" ? 500 : 200 });
}
