import "server-only";
import { db } from "@/lib/supabase/admin";
import { graphToken, resetGraphToken, tokenRoles } from "@/lib/docs/source";
import { FirmMatcher, domainOf, isExcluded, isShared, type FirmForMatch } from "./match";

/**
 * Reads GPE's Outlook calendar through Microsoft Graph (app permission
 * Calendars.Read) and records which GPs each past meeting was with.
 *
 * MS_CALENDAR_USER is the mailbox to read (defaults to MS_DRIVE_USER).
 * MS_CALENDAR_TZ is the time zone meeting dates are counted in (default America/New_York).
 * The first run reads back to CALENDAR_START; later runs re-read the last 60 days,
 * so moved or cancelled meetings are picked up.
 *
 * Privacy: a meeting with anyone from an excluded LP or client (calendar_exclusions)
 * is dropped before anything is stored, even if a GP was there too. Meetings that
 * match no GP are not stored either. Subjects, bodies and names are never read.
 */

const CALENDAR_START = "2020-01-01";
const RECENT_DAYS = 60;

type GraphEvent = {
  iCalUId: string;
  isCancelled?: boolean;
  isAllDay?: boolean;
  start: { dateTime: string };
  organizer?: { emailAddress?: { address?: string } };
  attendees?: { emailAddress?: { address?: string } }[];
  responseStatus?: { response?: string };
};

type Row = {
  event_id: string; occurred_on: string; organizer_domain: string | null;
  domains: string[]; n_external: number; firm_ids: number[]; synced_at: string;
};

export type CalendarResult = { status: "ok" | "skipped" | "error"; events: number; meetings: number; matched: number; error?: string };

function calendarUser(): string | null {
  return process.env.MS_CALENDAR_USER || process.env.MS_DRIVE_USER || null;
}

async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await build(from, from + 999);
    if (error) throw new Error(`calendar read failed: ${(error as { message?: string }).message}`);
    out.push(...((data as T[]) ?? []));
    if (!data || (data as T[]).length < 1000) return out;
  }
}

async function fetchWindow(user: string, start: string, end: string): Promise<GraphEvent[]> {
  let token = await graphToken();
  let retried = false;
  const tz = process.env.MS_CALENDAR_TZ || "America/New_York";
  const q = new URLSearchParams({
    startDateTime: `${start}T00:00:00`,
    endDateTime: `${end}T00:00:00`,
    $select: "iCalUId,isCancelled,isAllDay,start,organizer,attendees,responseStatus",
    $top: "250",
  });
  let url: string | null = `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(user)}/calendarView?${q}`;
  const out: GraphEvent[] = [];
  while (url) {
    const res: Response = await fetch(url, {
      headers: { authorization: `Bearer ${token}`, prefer: `outlook.timezone="${tz}"` },
      cache: "no-store",
    });
    if (res.status === 403 || res.status === 401) {
      // A token issued before the permission was granted doesn't carry it: get a fresh one once.
      if (!retried) {
        retried = true;
        resetGraphToken();
        token = await graphToken();
        continue;
      }
      const code = await res.json().then((j: { error?: { code?: string } }) => j.error?.code ?? "", () => "");
      const roles = tokenRoles(token);
      const has = roles.includes("Calendars.Read") || roles.includes("Calendars.ReadBasic.All") || roles.includes("Calendars.ReadWrite");
      throw new Error(
        has
          ? `Microsoft refused the calendar read (${res.status}${code ? ` ${code}` : ""}) although Calendars.Read is granted; check that the mailbox is right and no Exchange app access policy blocks it`
          : `Calendar permission (Calendars.Read, Application) is not granted yet; the app currently has: ${roles.join(", ") || "no application permissions"}`,
      );
    }
    if (!res.ok) throw new Error(`Calendar read failed (${res.status})`);
    const j = (await res.json()) as { value: GraphEvent[]; "@odata.nextLink"?: string };
    out.push(...j.value);
    url = j["@odata.nextLink"] ?? null;
  }
  return out;
}

const day = (d: Date) => d.toISOString().slice(0, 10);

/** Calendar windows, at most a year each (Graph is slow on very wide views). */
function windows(from: string, to: string): [string, string][] {
  const out: [string, string][] = [];
  let a = new Date(`${from}T00:00:00Z`);
  const end = new Date(`${to}T00:00:00Z`);
  while (a < end) {
    const b = new Date(Math.min(end.getTime(), Date.UTC(a.getUTCFullYear() + 1, a.getUTCMonth(), a.getUTCDate())));
    out.push([day(a), day(b)]);
    a = b;
  }
  return out;
}

export function toRow(e: GraphEvent, own: Set<string>, now: string, excluded: string[] = []): Omit<Row, "firm_ids"> | null {
  if (e.isCancelled || e.isAllDay || e.responseStatus?.response === "declined") return null;
  const everyone = [e.organizer?.emailAddress?.address, ...(e.attendees ?? []).map((a) => a.emailAddress?.address)];
  if (everyone.some((x) => { const d = domainOf(x); return !!d && isExcluded(d, excluded); })) return null;
  const external = new Set<string>();
  let n = 0;
  for (const a of e.attendees ?? []) {
    const d = domainOf(a.emailAddress?.address);
    if (!d || own.has(d)) continue;
    n++;
    if (!isShared(d)) external.add(d);
  }
  const org = domainOf(e.organizer?.emailAddress?.address);
  const orgDomain = org && !own.has(org) && !isShared(org) ? org : null;
  if (orgDomain) external.add(orgDomain);
  if (!external.size) return null;
  return {
    event_id: `${e.iCalUId}|${e.start.dateTime.slice(0, 16)}`,
    occurred_on: e.start.dateTime.slice(0, 10),
    organizer_domain: orgDomain,
    domains: [...external].sort(),
    n_external: n,
    synced_at: now,
  };
}

const DELETE_BATCH = 20;

export async function syncCalendar(): Promise<CalendarResult> {
  const user = calendarUser();
  if (!user || !process.env.MS_CLIENT_ID) return { status: "skipped", events: 0, meetings: 0, matched: 0, error: "calendar not set up" };
  const ownDomain = domainOf(user);
  const own = new Set([ownDomain, "gpeadvisory.com"].filter(Boolean) as string[]);
  const now = new Date();
  const stamp = now.toISOString();
  try {
    const { data: state } = await db().from("calendar_state").select("backfilled_at").eq("id", 1).maybeSingle();
    const backfill = !state?.backfilled_at;
    const { data: ex, error: exErr } = await db().from("calendar_exclusions").select("pattern");
    if (exErr) throw new Error(`exclusion list unreadable, calendar not read: ${exErr.message}`);
    const excluded = (ex ?? []).map((r) => String(r.pattern));
    const from = backfill ? CALENDAR_START : day(new Date(now.getTime() - RECENT_DAYS * 86_400_000));
    const to = day(new Date(now.getTime() + 86_400_000));

    let events = 0;
    const fresh = new Map<string, Omit<Row, "firm_ids">>();
    for (const [a, b] of windows(from, to)) {
      const evs = await fetchWindow(user, a, b);
      events += evs.length;
      for (const e of evs) {
        const r = toRow(e, own, stamp, excluded);
        if (r) fresh.set(r.event_id, r);
      }
    }

    // Meetings in the window that are gone or cancelled now.
    const { error: delErr } = await db().from("calendar_meetings").delete().gte("occurred_on", from).lt("synced_at", stamp);
    if (delErr) throw new Error(delErr.message);

    // Re-match every stored meeting, so GP edits (website, email domains) apply to the past too.
    const firms = await all<FirmForMatch>((a, b) => db().from("firms").select("id, name, website, email_domains").order("id").range(a, b));
    const matcher = new FirmMatcher(firms, [...own]);
    const stored = await all<Row>((a, b) =>
      db().from("calendar_meetings").select("event_id, occurred_on, organizer_domain, domains, n_external, firm_ids, synced_at").order("event_id").range(a, b));
    const storedIds = new Set(stored.map((r) => r.event_id));
    const rows: Row[] = [];
    const drop: string[] = [];
    for (const r of stored) {
      if (fresh.has(r.event_id)) continue;
      const ids = r.domains.some((d) => isExcluded(d, excluded)) ? [] : matcher.match(r);
      if (!ids.length) drop.push(r.event_id);
      else if (ids.join() !== (r.firm_ids ?? []).join()) rows.push({ ...r, firm_ids: ids });
    }
    let matched = 0;
    for (const r of fresh.values()) {
      const ids = matcher.match(r);
      if (ids.length) { rows.push({ ...r, firm_ids: ids }); matched++; }
      else if (storedIds.has(r.event_id)) drop.push(r.event_id); // stored by an earlier run, when it still matched
    }
    // Stored meetings that now match no GP, or involve a newly excluded LP, are deleted.
    // Event ids are long, so delete in small batches to keep the request URL short.
    for (let i = 0; i < drop.length; i += DELETE_BATCH) {
      const { error } = await db().from("calendar_meetings").delete().in("event_id", drop.slice(i, i + DELETE_BATCH));
      if (error) throw new Error(error.message);
    }
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await db().from("calendar_meetings").upsert(rows.slice(i, i + 500), { onConflict: "event_id" });
      if (error) throw new Error(error.message);
    }

    await db().from("calendar_state").update({
      last_run_at: stamp, last_error: null, events_seen: events, ...(backfill ? { backfilled_at: stamp } : {}),
    }).eq("id", 1);
    return { status: "ok", events, meetings: fresh.size, matched };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db().from("calendar_state").update({ last_run_at: stamp, last_error: msg.slice(0, 500) }).eq("id", 1);
    return { status: "error", events: 0, meetings: 0, matched: 0, error: msg };
  }
}

/** Deletes stored meetings that involve an excluded LP or client. Run right after
 *  the exclusion list changes, so nothing waits for the next hourly sync. */
export async function purgeExcludedMeetings(): Promise<number> {
  const { data: ex, error } = await db().from("calendar_exclusions").select("pattern");
  if (error) throw new Error(error.message);
  const excluded = (ex ?? []).map((r) => String(r.pattern));
  const stored = await all<{ event_id: string; domains: string[] }>((a, b) =>
    db().from("calendar_meetings").select("event_id, domains").order("event_id").range(a, b));
  const drop = stored.filter((r) => r.domains.some((d) => isExcluded(d, excluded))).map((r) => r.event_id);
  for (let i = 0; i < drop.length; i += DELETE_BATCH) {
    const { error: e } = await db().from("calendar_meetings").delete().in("event_id", drop.slice(i, i + DELETE_BATCH));
    if (e) throw new Error(e.message);
  }
  return drop.length;
}
