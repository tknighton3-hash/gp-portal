import "server-only";
import { personCities } from "@/lib/sync/person-cities";
import { db } from "@/lib/supabase/admin";
import {
  CLIENT_FIRM_COLUMNS, CLIENT_FUND_COLUMNS, CLIENT_PERSON_COLUMNS, CLIENT_UPDATE_COLUMNS,
  CLIENT_DOCUMENT_COLUMNS, FIRM_LIST_COLUMNS, type FirmListRow, CLIENT_HIDDEN_EXTS, CLIENT_HIDDEN_FILE_NAME, CLIENT_HIDDEN_UPDATE_PREFIXES, RAISING_STATUSES,
  type ClientFirm, type ClientFund, type ClientDocument,
} from "@/lib/visibility";
import { canSeeNda, type Viewer } from "@/lib/viewer";

/** Queries used by the client-facing pages. Every function takes the viewer and
 *  applies the client rules: hidden firms are left out for clients, and only
 *  the columns in lib/visibility.ts are read. */

const PAGE = 50;

// Chainable filter shared by the update queries.
type Filterable = { not(column: string, op: string, value: string): Filterable };
function clientUpdates<T>(q: T, v: Viewer): T {
  if (v.kind !== "client") return q;
  let out = q as unknown as Filterable;
  for (const p of CLIENT_HIDDEN_UPDATE_PREFIXES) out = out.not("title", "ilike", p);
  return out as unknown as T;
}

function escapeLike(s: string) {
  return s.replace(/[%_,()\\]/g, " ").trim();
}

export type FirmFilters = {
  q?: string; type?: string; region?: string; folder?: string; notes?: string; sort?: string; page?: number;
};

/** When each GP's Word meeting notes were last saved in OneDrive, for the given GPs
 *  (or every GP). Notes are often cleaned up days or weeks after the meeting, so this
 *  differs from the meeting date. Clients don't get a date for a GP whose notes Trey hid. */
async function notesSavedAt(v: Viewer, firmIds?: number[]): Promise<Map<number, string>> {
  const saved = new Map<number, string>();
  if (firmIds && !firmIds.length) return saved;
  for (let from = 0; ; from += 1000) {
    let q = db().from("documents")
      .select("firm_id, modified_at, firms!inner(notes_hidden_from_clients)")
      .eq("is_internal_note", true).is("removed_at", null).not("modified_at", "is", null);
    if (firmIds) q = q.in("firm_id", firmIds);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    const rows = (data ?? []) as unknown as { firm_id: number; modified_at: string; firms: { notes_hidden_from_clients: boolean } }[];
    for (const n of rows) {
      if (v.kind === "client" && n.firms.notes_hidden_from_clients) continue;
      const prev = saved.get(n.firm_id);
      if (!prev || n.modified_at > prev) saved.set(n.firm_id, n.modified_at);
    }
    if (rows.length < 1000) return saved;
  }
}

type FirmRowWithNotes = FirmListRow & { notes_saved_at: string | null; first_meeting: string | null };

/**
 * First GPE meeting per GP, by the same rules as the last one: the earliest dated
 * meeting line in the Word notes (moved to the nearest Outlook meeting with that GP
 * within 7 days, since the calendar confirms dates) or the earliest calendar meeting,
 * whichever is earlier. The calendar goes back to June 2023.
 */
async function firstMeetings(ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  if (!ids.length) return out;
  const today = new Date().toISOString().slice(0, 10);
  const [notes, cal] = await Promise.all([
    db().from("interactions").select("firm_id, occurred_on").eq("kind", "meeting").in("firm_id", ids).lte("occurred_on", today).not("occurred_on", "is", null),
    db().from("calendar_meetings").select("firm_ids, occurred_on").overlaps("firm_ids", ids).lte("occurred_on", today),
  ]);
  if (notes.error) throw notes.error;
  if (cal.error) throw cal.error;
  const calBy = new Map<number, string[]>();
  for (const m of cal.data ?? []) for (const id of (m.firm_ids as number[]) ?? []) {
    if (ids.includes(id)) calBy.set(id, [...(calBy.get(id) ?? []), m.occurred_on as string]);
  }
  const noteFirst = new Map<number, string>();
  for (const n of notes.data ?? []) {
    const cur = noteFirst.get(n.firm_id);
    if (!cur || n.occurred_on < cur) noteFirst.set(n.firm_id, n.occurred_on);
  }
  const days = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86400000;
  for (const id of ids) {
    const cals = calBy.get(id) ?? [];
    let note = noteFirst.get(id) ?? null;
    if (note) {
      const near = cals.filter((c) => days(c, note!) <= 7).sort((a, b) => days(a, note!) - days(b, note!))[0];
      if (near) note = near;
    }
    const first = [note, ...cals].filter((d): d is string => !!d).sort()[0];
    if (first) out.set(id, first);
  }
  return out;
}

async function withNotesSaved(v: Viewer, rows: FirmListRow[]): Promise<FirmRowWithNotes[]> {
  const ids = rows.map((r) => r.id);
  const [saved, first] = await Promise.all([notesSavedAt(v, ids), firstMeetings(ids)]);
  return rows.map((r) => ({ ...r, notes_saved_at: saved.get(r.id) ?? null, first_meeting: first.get(r.id) ?? null }));
}

/** The GPs list. Sorted by when notes were last saved unless sort is "meeting" or "name". */
export async function listFirms(v: Viewer, f: FirmFilters) {
  const page = Math.max(1, f.page || 1);
  const filtered = () => {
    let q = db().from("firm_list").select(FIRM_LIST_COLUMNS, { count: "exact" });
    if (v.kind === "client") q = q.eq("hidden_from_clients", false);
    if (f.type === "PE" || f.type === "VC" || f.type === "GE") q = q.eq("gp_type", f.type);
    if (f.region === "US" || f.region === "Europe" || f.region === "RoW") q = q.eq("region", f.region);
    if (f.region === "none") q = q.is("region", null);
    if (f.folder === "yes" || f.folder === "no") q = q.eq("has_folder", f.folder === "yes");
    if (f.notes === "yes" || f.notes === "no") q = q.eq("has_notes", f.notes === "yes");
    const term = f.q ? escapeLike(f.q) : "";
    if (term) q = q.or(`name.ilike.%${term}%,strategy.ilike.%${term}%,geography.ilike.%${term}%,hq_city.ilike.%${term}%,hq_country.ilike.%${term}%`);
    return q;
  };

  if (f.sort === "meeting" || f.sort === "name") {
    const q = f.sort === "meeting"
      ? filtered().order("last_meeting", { ascending: false, nullsFirst: false }).order("name")
      : filtered().order("name");
    const { data, count, error } = await q.range((page - 1) * PAGE, page * PAGE - 1);
    if (error) throw error;
    return { firms: await withNotesSaved(v, (data ?? []) as unknown as FirmListRow[]), total: count ?? 0, page, pageSize: PAGE };
  }

  // Notes last saved isn't a column in the database, so sort the (about 1,400) filtered
  // GPs here: most recently saved notes first, then GPs with no notes, by name.
  const all: FirmListRow[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await filtered().order("name").order("id").range(from, from + 999);
    if (error) throw error;
    all.push(...((data ?? []) as unknown as FirmListRow[]));
    if ((data ?? []).length < 1000) break;
  }
  const saved = await notesSavedAt(v);
  const rows = all.map((r) => ({ ...r, notes_saved_at: saved.get(r.id) ?? null }));
  rows.sort((a, b) => (b.notes_saved_at ?? "").localeCompare(a.notes_saved_at ?? ""));
  const shown = rows.slice((page - 1) * PAGE, page * PAGE);
  const first = await firstMeetings(shown.map((r) => r.id));
  const firms: FirmRowWithNotes[] = shown.map((r) => ({ ...r, first_meeting: first.get(r.id) ?? null }));
  return { firms, total: rows.length, page, pageSize: PAGE };
}

/** GPs GPE met most recently (Word-note meeting lines and the Outlook calendar). */
export async function recentMeetings(v: Viewer, limit = 15) {
  let q = db().from("firm_list").select(FIRM_LIST_COLUMNS).not("last_meeting", "is", null);
  if (v.kind === "client") q = q.eq("hidden_from_clients", false);
  const { data, error } = await q.order("last_meeting", { ascending: false }).order("name").limit(limit);
  if (error) throw error;
  return withNotesSaved(v, (data ?? []) as unknown as FirmListRow[]);
}

/** Coverage facts for one GP, from the firm_list view. */
export async function firmCoverage(id: number) {
  const { data } = await db().from("firm_list").select("has_folder, has_notes, last_meeting").eq("id", id).maybeSingle();
  return data as { has_folder: boolean; has_notes: boolean; last_meeting: string | null } | null;
}

export async function getFirm(v: Viewer, id: number) {
  let q = db().from("firms").select(CLIENT_FIRM_COLUMNS + ", hidden_from_clients, notes_hidden_from_clients").eq("id", id);
  if (v.kind === "client") q = q.eq("hidden_from_clients", false);
  const { data: firm } = await q.maybeSingle();
  if (!firm) return null;
  const notesHidden = (firm as unknown as { notes_hidden_from_clients: boolean }).notes_hidden_from_clients;

  // Files deleted in OneDrive keep their row (removed_at set) but aren't listed.
  let docs = db().from("documents").select(CLIENT_DOCUMENT_COLUMNS + ", is_internal_note").eq("firm_id", id).is("removed_at", null);
  if (v.kind === "client") {
    // Word meeting notes are shown to clients unless Trey hid them for this GP.
    if (notesHidden) docs = docs.eq("is_internal_note", false);
    docs = docs.not("ext", "in", `(${CLIENT_HIDDEN_EXTS.join(",")})`);
  }
  const [people, funds, updates, documents, cities] = await Promise.all([
    db().from("people").select(CLIENT_PERSON_COLUMNS).eq("firm_id", id).eq("hidden_from_clients", false).not("name", "is", null).order("id"),
    db().from("funds").select(CLIENT_FUND_COLUMNS).eq("firm_id", id).order("vintage", { ascending: false, nullsFirst: false }),
    clientUpdates(db().from("interactions").select(CLIENT_UPDATE_COLUMNS).eq("firm_id", id).eq("kind", "email_update"), v)
      .order("occurred_on", { ascending: false, nullsFirst: false }).limit(30),
    docs.order("modified_at", { ascending: false, nullsFirst: false }),
    personCities().catch(() => ({} as Record<string, string>)),
  ]);
  type Doc = ClientDocument & { is_internal_note: boolean; clientHidden?: string };
  const allDocs = ((documents.data ?? []) as unknown as Doc[])
    .map((d) => {
      // Admins see every file, labelled with why clients can't.
      const ext = (d.ext || "").toLowerCase();
      const clientHidden = d.is_internal_note && notesHidden ? "Meeting notes"
        : CLIENT_HIDDEN_EXTS.includes(ext) ? "Saved email"
        : CLIENT_HIDDEN_FILE_NAME.test(d.file_name) ? "NDA agreement" : undefined;
      return { ...d, clientHidden };
    })
    .filter((d) => v.kind === "admin" || !d.clientHidden);
  const seeNda = canSeeNda(v);
  return {
    firm: firm as unknown as ClientFirm & { hidden_from_clients: boolean; notes_hidden_from_clients: boolean },
    // A person's own city, where a bio, note or email signature gives one (never the GP's HQ).
    people: (people.data ?? []).map((p) => ({ ...p, city: cities[String(p.id)] ?? null })),
    funds: (funds.data ?? []) as ClientFund[],
    updates: updates.data ?? [],
    documents: allDocs.filter((d) => seeNda || !d.is_nda),
    lockedNdaCount: seeNda ? 0 : allDocs.filter((d) => d.is_nda).length,
  };
}

export type FundFilters = { status?: string; type?: string; page?: number };

export async function listFunds(v: Viewer, f: FundFilters) {
  const page = Math.max(1, f.page || 1);
  const statuses = f.status && RAISING_STATUSES.includes(f.status) ? [f.status] : RAISING_STATUSES;
  let q = db().from("funds")
    .select(CLIENT_FUND_COLUMNS + ", firms!inner(id, name, gp_type, geography, hidden_from_clients)", { count: "exact" })
    .in("status", statuses);
  if (v.kind === "client") q = q.eq("firms.hidden_from_clients", false);
  if (f.type === "PE" || f.type === "VC" || f.type === "GE") q = q.eq("firms.gp_type", f.type);
  const { data, count, error } = await q
    .order("target_size_high_usd_m", { ascending: false, nullsFirst: false })
    .range((page - 1) * PAGE, page * PAGE - 1);
  if (error) throw error;
  type Row = ClientFund & { firms: { id: number; name: string; gp_type: string; geography: string | null } };
  return { funds: (data ?? []) as unknown as Row[], total: count ?? 0, page, pageSize: PAGE };
}

export async function listUpdates(v: Viewer, page = 1, limit = PAGE) {
  let q = db().from("interactions")
    .select(CLIENT_UPDATE_COLUMNS + ", firms!inner(id, name, gp_type, hidden_from_clients)", { count: "exact" })
    .eq("kind", "email_update")
    .not("occurred_on", "is", null)
    .lte("occurred_on", new Date().toISOString().slice(0, 10));
  if (v.kind === "client") q = clientUpdates(q.eq("firms.hidden_from_clients", false), v);
  const { data, count, error } = await q
    .order("occurred_on", { ascending: false })
    .range((page - 1) * limit, page * limit - 1);
  if (error) throw error;
  type Row = { id: number; firm_id: number; occurred_on: string; title: string | null; firms: { id: number; name: string; gp_type: string } };
  return { updates: (data ?? []) as unknown as Row[], total: count ?? 0, page, pageSize: limit };
}

export async function overviewStats(v: Viewer) {
  const firms = (type?: string, region?: string) => {
    let q = db().from("firms").select("id", { count: "exact", head: true });
    if (v.kind === "client") q = q.eq("hidden_from_clients", false);
    if (type) q = q.eq("gp_type", type);
    if (region) q = q.eq("region", region);
    return q;
  };
  let raising = db().from("funds").select("id, firms!inner(hidden_from_clients)", { count: "exact", head: true })
    .in("status", RAISING_STATUSES);
  if (v.kind === "client") raising = raising.eq("firms.hidden_from_clients", false);
  const [all, pe, vc, ge, r, us, eu, row, od] = await Promise.all([
    firms(), firms("PE"), firms("VC"), firms("GE"), raising, firms(undefined, "US"), firms(undefined, "Europe"), firms(undefined, "RoW"),
    firms().not("folder_path", "is", null),
  ]);
  // Region shares are out of the GPs whose region is known (stated or estimated).
  const regions = { us: us.count ?? 0, europe: eu.count ?? 0, row: row.count ?? 0 };
  const located = regions.us + regions.europe + regions.row;
  // Where the list comes from: a OneDrive GP folder, or only a LinkedIn connection (no OneDrive materials).
  const onedrive = od.count ?? 0;
  const linkedinOnly = (all.count ?? 0) - onedrive;
  return { firms: all.count ?? 0, pe: pe.count ?? 0, vc: vc.count ?? 0, ge: ge.count ?? 0, raising: r.count ?? 0, regions, located, onedrive, linkedinOnly };
}

