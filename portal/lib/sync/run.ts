import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/supabase/admin";
import { openDocument, readAll, safeRelative } from "@/lib/docs/source";
import { aiConfigured, extractFirm } from "@/lib/sync/extract";
import { DeltaResetError, firstDeltaUrl, getDeltaPage, listTree, type DriveItem } from "@/lib/sync/graph";
import { fileFacts, firmFromFolder, isNotGpFolder, parseEmail, parseNote, TOP_FOLDERS } from "@/lib/sync/parse";
import { FOLDER_ALIASES } from "@/lib/sync/folder-aliases";

/**
 * Hourly OneDrive sync.
 *
 * 1. Reads Microsoft's change feed for the drive (only what changed since the
 *    last run; the very first run walks everything once) and mirrors files in
 *    "PE Prelim DD" and "VC Prelim DD" into `documents`, adding a firm for each
 *    new GP folder. Renamed or moved files keep their row; deleted files are
 *    marked removed.
 * 2. Firms whose Word notes or saved emails changed go into `sync_queue`. For
 *    those, meetings, update emails and LinkedIn links are re-read and the AI
 *    step re-runs for that one firm. Only the client summary *draft* changes:
 *    the approved summary, fields Trey edited, and people he added stay as set.
 *
 * Every step is safe to repeat, and the feed position is saved after each page,
 * so a run that is cut short simply carries on next hour.
 */

const PAGE = 1000;
const LOCK_SECONDS = 900;
const MAX_AI_FIRMS = Number(process.env.SYNC_MAX_AI_FIRMS || 15);
const AI_WORKERS = 4;
const MAX_ATTEMPTS = 3;

type Folder = { parent: string | null; name: string };
type Doc = {
  id: number;
  firm_id: number;
  path: string;
  file_name: string;
  ext: string | null;
  size_bytes: number | null;
  modified_at: string | null;
  is_nda: boolean;
  is_internal_note: boolean;
  onedrive_id: string | null;
  removed_at: string | null;
  synced_at: string | null;
};
type Firm = { id: number; folder_path: string; onedrive_id: string | null; gp_type: string | null };

export type SyncResult = {
  status: "ok" | "partial" | "error" | "skipped";
  runId?: number;
  counts: Counts;
  error?: string;
};
type Counts = {
  items_seen: number;
  firms_added: number;
  docs_added: number;
  docs_updated: number;
  docs_removed: number;
  firms_refreshed: number;
  queue_left: number;
  ai_cost_usd: number;
};

const nfc = (s: string) => s.normalize("NFC");
// OneDrive reports characters Windows can't use in names (: " * ? < > |) as
// character references, e.g. "Legion (fka &#x22;Artisanal&#x22;)". Store the real name.
const itemName = (s: string | undefined) =>
  (s ?? "").replace(/&#(x[0-9a-f]+|\d+);/gi, (m, c: string) => {
    const cp = c[0] === "x" || c[0] === "X" ? parseInt(c.slice(1), 16) : parseInt(c, 10);
    return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : m;
  });
const isNote = (d: { is_internal_note: boolean; ext: string | null }) => d.is_internal_note || d.ext === "eml";
const inTops = (p: string | null): p is string => !!p && p.split("/")[0] in TOP_FOLDERS;

async function all<T>(build: (from: number, to: number) => PromiseLike<{ data: unknown; error: unknown }>): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(`database read failed: ${(error as { message?: string }).message ?? error}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}

function check<T extends { error: unknown }>(res: T, what: string): T {
  if (res.error) throw new Error(`${what}: ${(res.error as { message?: string }).message ?? res.error}`);
  return res;
}

function chunks<T>(rows: T[], n = 500): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < rows.length; i += n) out.push(rows.slice(i, i + n));
  return out;
}

class Mirror {
  folders = new Map<string, Folder>();
  rootId: string | null = null;
  docsByItem = new Map<string, Doc>();
  docsByPath = new Map<string, Doc>();
  firmsByPath = new Map<string, Firm>();
  aliasPaths = new Set<string>(); // keys of firmsByPath that are merged folders (see FOLDER_ALIASES)
  queue = new Map<number, string>();
  pending = new Map<string, DriveItem>();
  pathCache = new Map<string, string | null>();
  counts: Counts = { items_seen: 0, firms_added: 0, docs_added: 0, docs_updated: 0, docs_removed: 0, firms_refreshed: 0, queue_left: 0, ai_cost_usd: 0 };
  readonly base = safeRelative(process.env.ONEDRIVE_BASE_PATH || "");
  readonly now = new Date().toISOString();

  constructor(public bootstrapping: boolean) {}

  async load() {
    const [folders, docs, firms, pending] = await Promise.all([
      all<{ id: string; parent_id: string | null; name: string }>((a, b) =>
        db().from("onedrive_folders").select("id, parent_id, name").order("id").range(a, b)),
      all<Doc>((a, b) =>
        db().from("documents").select("id, firm_id, path, file_name, ext, size_bytes, modified_at, is_nda, is_internal_note, onedrive_id, removed_at, synced_at").order("id").range(a, b)),
      all<Firm>((a, b) =>
        db().from("firms").select("id, folder_path, onedrive_id, gp_type").not("folder_path", "is", null).order("id").range(a, b)),
      all<{ id: string; item: DriveItem }>((a, b) => db().from("sync_pending_items").select("id, item").order("id").range(a, b)),
    ]);
    for (const f of folders) {
      this.folders.set(f.id, { parent: f.parent_id, name: f.name });
      if (f.parent_id === null) this.rootId = f.id;
    }
    for (const d of docs) this.indexDoc(d);
    for (const f of firms) this.firmsByPath.set(nfc(f.folder_path), f);
    // Merged folders point at the GP they were merged into.
    for (const [from, to] of Object.entries(FOLDER_ALIASES)) {
      const target = this.firmsByPath.get(nfc(to));
      if (target && !this.firmsByPath.has(nfc(from))) { this.firmsByPath.set(nfc(from), target); this.aliasPaths.add(nfc(from)); }
    }
    for (const p of pending) this.pending.set(p.id, p.item);
  }

  indexDoc(d: Doc) {
    if (d.onedrive_id) this.docsByItem.set(d.onedrive_id, d);
    this.docsByPath.set(nfc(d.path), d);
  }

  /** Path of a folder relative to the base folder; null if outside it or unknown. */
  relPath(id: string): string | null {
    if (this.pathCache.has(id)) return this.pathCache.get(id)!;
    const names: string[] = [];
    let cur: string | null = id;
    for (let guard = 0; cur && guard < 200; guard++) {
      if (cur === this.rootId) break;
      const f = this.folders.get(cur);
      if (!f) return null; // parent not seen yet
      names.unshift(f.name);
      cur = f.parent;
    }
    if (cur !== this.rootId) return null;
    let out: string | null = null;
    if (this.base.every((b, i) => names[i] === b) && names.length >= this.base.length) {
      out = names.slice(this.base.length).join("/");
    }
    this.pathCache.set(id, out);
    return out;
  }

  queueFirm(firmId: number, reason: string) {
    if (!this.queue.has(firmId)) this.queue.set(firmId, reason);
  }

  async ensureFirm(firmPath: string, folderId: string | null): Promise<Firm | null> {
    if (isNotGpFolder(firmPath)) return null;
    const key = nfc(firmPath);
    const existing = this.firmsByPath.get(key);
    if (existing) {
      // A merged folder keeps pointing at its GP; the GP's own folder id stays as it is.
      if (folderId && existing.onedrive_id !== folderId && !this.aliasPaths.has(key)) {
        check(await db().from("firms").update({ onedrive_id: folderId }).eq("id", existing.id), "firm update");
        existing.onedrive_id = folderId;
      }
      return existing;
    }
    const [top, folder] = firmPath.split("/");
    const { name, isPreFirm } = firmFromFolder(folder);
    const row = {
      folder_path: firmPath, name, gp_type: TOP_FOLDERS[top], is_pre_firm: isPreFirm,
      source: "folder", onedrive_id: folderId, synced_at: this.now,
    };
    const { data } = check(await db().from("firms").insert(row).select("id, folder_path, onedrive_id, gp_type").single(), "firm insert");
    const firm = data as Firm;
    this.firmsByPath.set(key, firm);
    this.counts.firms_added++;
    return firm;
  }

  /** Mark files under a folder path removed (the folder left the GP folders). */
  async removeUnder(prefix: string) {
    const p = nfc(prefix) + "/";
    const gone = [...this.docsByPath.values()].filter((d) => !d.removed_at && nfc(d.path).startsWith(p));
    await this.markRemoved(gone);
  }

  async markRemoved(docs: Doc[]) {
    if (!docs.length) return;
    for (const batch of chunks(docs.map((d) => d.id), 200)) {
      check(await db().from("documents").update({ removed_at: this.now }).in("id", batch), "document remove");
    }
    for (const d of docs) {
      d.removed_at = this.now;
      if (isNote(d)) this.queueFirm(d.firm_id, `removed ${d.file_name}`);
    }
    this.counts.docs_removed += docs.length;
  }

  async applyItems(items: DriveItem[]): Promise<void> {
    this.counts.items_seen += items.length;
    const folderItems = items.filter((i) => i.folder || i.root || (i.deleted && this.folders.has(i.id)));
    const folderIds = new Set(folderItems.map((i) => i.id));
    const fileItems = [...this.pending.values(), ...items.filter((i) => !folderIds.has(i.id))];
    this.pending.clear();

    // 1. Folders. Old paths are taken before anything moves.
    const before = new Map(folderItems.map((i) => [i.id, { path: this.relPath(i.id), known: this.folders.has(i.id) }]));
    const upserts: { id: string; parent_id: string | null; name: string }[] = [];
    const deletes: string[] = [];
    for (const it of folderItems) {
      if (it.deleted) {
        this.folders.delete(it.id);
        deletes.push(it.id);
      } else if (it.root) {
        this.rootId = it.id;
        this.folders.set(it.id, { parent: null, name: "" });
        upserts.push({ id: it.id, parent_id: null, name: "" });
      } else {
        const f = { parent: it.parentReference?.id ?? null, name: itemName(it.name) };
        this.folders.set(it.id, f);
        upserts.push({ id: it.id, parent_id: f.parent, name: f.name });
      }
    }
    for (const batch of chunks(upserts)) check(await db().from("onedrive_folders").upsert(batch), "folder save");
    for (const batch of chunks(deletes, 200)) check(await db().from("onedrive_folders").delete().in("id", batch), "folder delete");
    this.pathCache.clear();

    // Deepest first, so a rename inside a renamed folder rewrites the right paths.
    const depth = (p: string | null) => (p ? p.split("/").length : 0);
    const changed = folderItems
      .map((it) => ({ it, old: before.get(it.id)!, now: it.deleted ? null : this.relPath(it.id) }))
      .sort((a, b) => depth(b.old.path) - depth(a.old.path));
    for (const { it, old, now } of changed) {
      if (old.path !== now) {
        if (inTops(old.path) && inTops(now)) await this.renamePrefix(old.path, now);
        else if (inTops(old.path)) await this.removeUnder(old.path);
        else if (inTops(now) && old.known && !this.bootstrapping) {
          // Moved in from elsewhere in the OneDrive: the feed won't list its contents.
          await this.applyItems(await listTree(it.id));
        }
      }
      if (inTops(now) && now.split("/").length === 2) await this.ensureFirm(now, it.id);
    }

    // 2. Files.
    const inserts: (Omit<Doc, "id">)[] = [];
    const updates: Doc[] = [];
    const removed: Doc[] = [];
    for (const it of fileItems) {
      if (it.deleted) {
        const d = this.docsByItem.get(it.id);
        if (d && !d.removed_at) removed.push(d);
        continue;
      }
      if (!it.file || !it.name) continue;
      const name = itemName(it.name);
      const parentId = it.parentReference?.id;
      if (!parentId || !this.folders.has(parentId)) {
        this.pending.set(it.id, it); // its folder arrives later in the feed
        continue;
      }
      const dir = this.relPath(parentId);
      const path = dir === null ? null : dir ? `${dir}/${name}` : name;
      const facts = path ? fileFacts(path) : null;
      const existing = this.docsByItem.get(it.id) ?? (path ? this.docsByPath.get(nfc(path)) : undefined);
      if (!path || !facts) {
        // Outside the GP folders (or moved out of them).
        if (existing && existing.onedrive_id === it.id && !existing.removed_at) removed.push(existing);
        continue;
      }
      const firm = await this.ensureFirm(facts.firmPath, null);
      if (!firm) continue; // a folder that isn't a GP
      const modified = it.fileSystemInfo?.lastModifiedDateTime ?? it.lastModifiedDateTime ?? null;
      const row = {
        firm_id: firm.id, path, file_name: name, ext: facts.ext, size_bytes: it.size ?? null,
        modified_at: modified, is_nda: facts.isNda, is_internal_note: facts.isInternalNote,
        onedrive_id: it.id, removed_at: null, synced_at: this.now,
      };
      if (existing) {
        // The first full pass only compares sizes: the first scan stored local
        // times without a time zone, so its timestamps don't line up exactly.
        const timeMoved = !this.bootstrapping && existing.modified_at && modified &&
          Math.abs(Date.parse(existing.modified_at) - Date.parse(modified)) > 2000;
        const contentChanged = !!existing.removed_at || existing.size_bytes !== row.size_bytes || !!timeMoved;
        const moved = existing.firm_id !== firm.id || nfc(existing.path) !== nfc(path);
        if (isNote(row) && (contentChanged || moved || existing.is_internal_note !== row.is_internal_note)) {
          this.queueFirm(firm.id, contentChanged ? `changed ${name}` : `moved ${name}`);
        }
        if (isNote(existing) && existing.firm_id !== firm.id) this.queueFirm(existing.firm_id, `moved out ${name}`);
        if (existing.onedrive_id && existing.onedrive_id !== it.id) this.docsByItem.delete(existing.onedrive_id);
        this.docsByPath.delete(nfc(existing.path));
        const dirty = contentChanged || moved || existing.is_nda !== row.is_nda || existing.onedrive_id !== it.id ||
          existing.is_internal_note !== row.is_internal_note || !!timeMoved;
        Object.assign(existing, row);
        this.indexDoc(existing);
        updates.push(existing);
        if (dirty) this.counts.docs_updated++;
      } else {
        inserts.push(row);
        if (isNote(row)) this.queueFirm(firm.id, `new ${name}`);
      }
    }
    await this.markRemoved(removed);
    for (const batch of chunks(updates)) {
      check(await db().from("documents").upsert(batch.map((d) => ({ ...d }))), "document update");
    }
    for (const batch of chunks(inserts)) {
      const { data } = check(await db().from("documents").insert(batch).select("id, firm_id, path, file_name, ext, size_bytes, modified_at, is_nda, is_internal_note, onedrive_id, removed_at, synced_at"), "document insert");
      for (const d of (data ?? []) as Doc[]) this.indexDoc(d);
      this.counts.docs_added += batch.length;
    }
    await this.saveQueue();
  }

  async renamePrefix(oldPrefix: string, newPrefix: string) {
    check(await db().rpc("sync_rename_prefix", { old_prefix: oldPrefix, new_prefix: newPrefix }), "rename");
    const o = nfc(oldPrefix);
    const rewrite = (p: string) => {
      const n = nfc(p);
      return n === o ? newPrefix : n.startsWith(o + "/") ? newPrefix + n.slice(o.length) : null;
    };
    const flagFixes: Doc[] = [];
    for (const d of [...this.docsByPath.values()]) {
      const np = rewrite(d.path);
      if (np === null) continue;
      this.docsByPath.delete(nfc(d.path));
      d.path = np;
      this.docsByPath.set(nfc(np), d);
      const facts = fileFacts(np);
      if (facts && (facts.isNda !== d.is_nda || facts.isInternalNote !== d.is_internal_note)) {
        if (facts.isInternalNote !== d.is_internal_note) this.queueFirm(d.firm_id, `renamed folder ${newPrefix}`);
        d.is_nda = facts.isNda;
        d.is_internal_note = facts.isInternalNote;
        flagFixes.push(d);
      }
    }
    for (const f of new Set(this.firmsByPath.values())) {
      const np = rewrite(f.folder_path);
      if (np === null) continue;
      this.firmsByPath.delete(nfc(f.folder_path));
      f.folder_path = np;
      this.firmsByPath.set(nfc(np), f);
      const gpType = TOP_FOLDERS[np.split("/")[0]];
      // Growth equity is set by Trey (both kinds sit in the PE folder), so a move keeps it.
      if (gpType && f.gp_type !== gpType && f.gp_type !== "GE") {
        check(await db().from("firms").update({ gp_type: gpType }).eq("id", f.id), "firm type");
        f.gp_type = gpType;
      }
    }
    for (const d of flagFixes) {
      check(await db().from("documents").update({ is_nda: d.is_nda, is_internal_note: d.is_internal_note }).eq("id", d.id), "document flags");
    }
  }

  async saveQueue() {
    const rows = [...this.queue].map(([firm_id, reason]) => ({ firm_id, reason, queued_at: this.now, attempts: 0, last_error: null }));
    for (const batch of chunks(rows)) check(await db().from("sync_queue").upsert(batch), "queue save");
    this.queue.clear();
  }

  async savePending() {
    check(await db().from("sync_pending_items").delete().neq("id", ""), "pending clear");
    const rows = [...this.pending].map(([id, item]) => ({ id, item }));
    for (const batch of chunks(rows)) check(await db().from("sync_pending_items").insert(batch), "pending save");
  }

  /** End of the first full pass: anything not seen in it is gone from OneDrive. */
  async finishBootstrap(startedAt: string) {
    const stale = [...this.docsByPath.values()].filter((d) => !d.removed_at && (!d.synced_at || d.synced_at < startedAt));
    await this.markRemoved(stale);
    await this.saveQueue();
  }
}

// ---------- re-reading one firm's notes and emails ----------

type PersonRow = { id: number; name: string | null; role: string | null; linkedin_url: string | null; bio: string | null; manual: boolean };
const urlKey = (u: string | null | undefined) => (u ? u.replace(/\/+$/, "").toLowerCase() : null);

async function refreshFirm(firmId: number): Promise<number> {
  const { data: firm } = check(
    await db().from("firms").select("id, folder_path, gp_type, is_pre_firm, edited_fields, summary_client_draft").eq("id", firmId).maybeSingle(),
    "firm read",
  );
  if (!firm?.folder_path) return 0;
  const docs = await all<Doc>((a, b) =>
    db().from("documents").select("id, firm_id, path, file_name, ext, size_bytes, modified_at, is_nda, is_internal_note, onedrive_id, removed_at, synced_at")
      .eq("firm_id", firmId).is("removed_at", null).order("path").range(a, b));

  const texts: { path: string; kind: "note" | "email"; text: string }[] = [];
  const links: { url: string; context: string }[] = [];
  const interactions: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (const d of docs.filter(isNote)) {
    const buf = await readAll((await openDocument(d.path, d.onedrive_id)).body);
    try {
      if (d.is_internal_note) {
        const n = parseNote(buf, seen);
        texts.push({ path: d.path, kind: "note", text: n.text });
        links.push(...n.links);
        for (const m of n.meetings) {
          interactions.push({ firm_id: firmId, kind: "meeting", occurred_on: m.date, title: m.title, sender: null, source_path: d.path });
        }
      } else {
        const e = await parseEmail(buf);
        texts.push({ path: d.path, kind: "email", text: e.text });
        interactions.push({
          firm_id: firmId, kind: "email_update", occurred_on: e.date, title: e.subject.slice(0, 200),
          sender: e.sender.slice(0, 200), source_path: d.path,
        });
      }
    } catch (err) {
      console.error("sync: could not read", d.path, err); // keep going, like scan.py
    }
  }

  check(await db().from("interactions").delete().eq("firm_id", firmId), "interactions clear");
  for (const batch of chunks(interactions)) check(await db().from("interactions").insert(batch), "interactions save");

  if (!texts.length) {
    await mergePeople(firmId, [], links);
    return 0;
  }
  if (!aiConfigured()) throw new Error("GP_ANTHROPIC_API_KEY is not set in Vercel, so the AI step was skipped");

  const otherFiles = docs.filter((d) => d.ext !== "docx" && d.ext !== "eml").map((d) => d.file_name);
  const { data: ex, costUsd } = await extractFirm({
    folderPath: firm.folder_path, gpType: firm.gp_type, isPreFirm: firm.is_pre_firm, texts, otherFiles,
  });

  // Firm fields; anything Trey edited in the admin stays as he set it.
  const keep = new Set<string>(firm.edited_fields ?? []);
  const fields: Record<string, unknown> = {
    name: ex.firm_name, strategy: ex.strategy ?? null, sectors: ex.sectors.length ? ex.sectors : null,
    stage: ex.stage ?? null, geography: ex.geography ?? null, website: ex.website ?? null,
    summary_internal: ex.summary_internal, summary_client_draft: ex.summary_client_draft,
  };
  for (const k of keep) delete fields[k];
  if (fields.summary_client_draft !== undefined && fields.summary_client_draft !== firm.summary_client_draft) {
    fields.summary_draft_updated_at = new Date().toISOString();
  }
  check(await db().from("firms").update({ ...fields, updated_at: new Date().toISOString(), synced_at: new Date().toISOString() }).eq("id", firmId), "firm save");

  await mergePeople(firmId, ex.people, links);

  check(await db().from("funds").delete().eq("firm_id", firmId), "funds clear");
  check(await db().from("deals").delete().eq("firm_id", firmId), "deals clear");
  const fundNames = new Set<string>();
  const funds = ex.funds.filter((f) => !fundNames.has(f.name.toLowerCase()) && fundNames.add(f.name.toLowerCase()))
    .map((f) => ({
      firm_id: firmId, name: f.name, target_size_low_usd_m: f.target_size_low_usd_m ?? null,
      target_size_high_usd_m: f.target_size_high_usd_m ?? null, size_quote: f.size_quote, vintage: f.vintage ?? null,
      status: f.status ?? null, first_close: f.first_close, final_close: f.final_close,
    }));
  const dealKeys = new Set<string>();
  const deals = ex.deals.filter((d) => {
    const k = `${(d.project_name ?? "").toLowerCase()}|${(d.company ?? "").toLowerCase()}`;
    return !dealKeys.has(k) && dealKeys.add(k);
  }).map((d) => ({
    firm_id: firmId, project_name: d.project_name ?? null, company: d.company ?? null, sector: d.sector ?? null,
    ev_usd_m: d.ev_usd_m ?? null, status: d.status ?? null,
  }));
  if (funds.length) check(await db().from("funds").insert(funds), "funds save");
  if (deals.length) check(await db().from("deals").insert(deals), "deals save");
  return costUsd;
}

/**
 * Updates a firm's people in place, so their ids (which LinkedIn connections
 * point at) stay the same. People Trey added or edited (manual) are never
 * touched, and someone linked to a LinkedIn connection is never deleted.
 */
async function mergePeople(
  firmId: number,
  extracted: { name: string; role?: string; linkedin_url?: string; bio?: string }[],
  links: { url: string; context: string }[],
) {
  const { data } = check(await db().from("people").select("id, name, role, linkedin_url, bio, manual").eq("firm_id", firmId), "people read");
  const current = (data ?? []) as PersonRow[];
  const seen = new Set<string>();
  for (const p of current.filter((p) => p.manual)) {
    if (p.linkedin_url) seen.add(urlKey(p.linkedin_url)!);
    if (p.name) seen.add(`name:${p.name.toLowerCase()}`);
  }
  const wanted: Omit<PersonRow, "id" | "manual">[] = [];
  for (const p of extracted) {
    const url = p.linkedin_url?.replace(/\/+$/, "") || null;
    const nameKey = `name:${p.name.toLowerCase()}`;
    if ((url && seen.has(urlKey(url)!)) || seen.has(nameKey)) continue;
    if (url) seen.add(urlKey(url)!);
    seen.add(nameKey);
    wanted.push({ name: p.name, role: p.role ?? null, linkedin_url: url, bio: p.bio ?? null });
  }
  for (const l of links) {
    if (seen.has(urlKey(l.url)!)) continue;
    seen.add(urlKey(l.url)!);
    wanted.push({ name: null, role: null, linkedin_url: l.url, bio: l.context || null });
  }

  const auto = current.filter((p) => !p.manual);
  const used = new Set<number>();
  const updates: PersonRow[] = [];
  const inserts: Record<string, unknown>[] = [];
  for (const w of wanted) {
    const match = auto.find((p) => !used.has(p.id) && (
      (w.linkedin_url && urlKey(p.linkedin_url) === urlKey(w.linkedin_url)) ||
      (w.name && p.name && p.name.toLowerCase() === w.name.toLowerCase())));
    if (match) {
      used.add(match.id);
      updates.push({ ...match, ...w, name: w.name ?? match.name, linkedin_url: w.linkedin_url ?? match.linkedin_url });
    } else {
      inserts.push({ firm_id: firmId, ...w });
    }
  }
  for (const u of updates) {
    check(await db().from("people").update({ name: u.name, role: u.role, linkedin_url: u.linkedin_url, bio: u.bio }).eq("id", u.id), "person save");
  }
  // Two rows can't share a firm and LinkedIn URL: clear stale rows first.
  const stale = auto.filter((p) => !used.has(p.id)).map((p) => p.id);
  if (stale.length) {
    const { data: linked } = check(await db().from("linkedin_connections").select("person_id").in("person_id", stale), "connections read");
    const keepIds = new Set(((linked ?? []) as { person_id: number }[]).map((r) => r.person_id));
    const drop = stale.filter((id) => !keepIds.has(id));
    if (drop.length) check(await db().from("people").delete().in("id", drop), "people clear");
  }
  if (inserts.length) {
    // upsert ignores a URL kept on a LinkedIn-linked row rather than failing.
    check(await db().from("people").upsert(inserts, { onConflict: "firm_id,linkedin_url", ignoreDuplicates: true }), "people save");
  }
}

// ---------- the run ----------

export async function runSync(trigger: "cron" | "admin", budgetMs = 600_000): Promise<SyncResult> {
  const started = Date.now();
  const owner = randomUUID();
  const { data: locked, error: lockErr } = await db().rpc("sync_try_lock", { owner, seconds: LOCK_SECONDS });
  if (lockErr) throw new Error(`sync lock failed: ${lockErr.message}`);
  const empty: Counts = { items_seen: 0, firms_added: 0, docs_added: 0, docs_updated: 0, docs_removed: 0, firms_refreshed: 0, queue_left: 0, ai_cost_usd: 0 };
  if (!locked) return { status: "skipped", counts: empty, error: "another sync is still running" };

  const { data: run } = await db().from("sync_runs").insert({ trigger }).select("id").single();
  const runId = (run as { id: number } | null)?.id;
  const errors: string[] = [];
  let status: SyncResult["status"] = "ok";
  let mirror: Mirror | null = null;
  try {
    const { data: state } = check(await db().from("sync_state").select("*").eq("id", 1).single(), "state read");
    let bootstrapping = !state.delta_link;
    let bootstrapStarted: string | null = state.bootstrap_started_at;
    if (bootstrapping && !bootstrapStarted) {
      bootstrapStarted = new Date().toISOString();
      check(await db().from("sync_state").update({ bootstrap_started_at: bootstrapStarted }).eq("id", 1), "state save");
    }
    mirror = new Mirror(bootstrapping);
    await mirror.load();

    // 1. The change feed, page by page, saving our place after each page.
    let url: string | null = state.next_link || state.delta_link || firstDeltaUrl();
    while (url && Date.now() - started < budgetMs * 0.6) {
      let page;
      try {
        page = await getDeltaPage(url);
      } catch (e) {
        if (!(e instanceof DeltaResetError)) throw e;
        // Microsoft lost our place: walk everything again (sizes decide what changed).
        bootstrapStarted = new Date().toISOString();
        bootstrapping = mirror.bootstrapping = true;
        url = e.restartUrl || firstDeltaUrl();
        check(await db().from("sync_state").update({ delta_link: null, next_link: url, bootstrap_started_at: bootstrapStarted }).eq("id", 1), "state save");
        continue;
      }
      await mirror.applyItems(page.value);
      if (page["@odata.nextLink"]) {
        url = page["@odata.nextLink"];
        check(await db().from("sync_state").update({ next_link: url }).eq("id", 1), "state save");
      } else {
        url = null;
        if (bootstrapping && bootstrapStarted) await mirror.finishBootstrap(bootstrapStarted);
        check(await db().from("sync_state").update({
          delta_link: page["@odata.deltaLink"] ?? null, next_link: null,
          ...(bootstrapping ? { bootstrap_started_at: null, bootstrapped_at: new Date().toISOString() } : {}),
        }).eq("id", 1), "state save");
        bootstrapping = mirror.bootstrapping = false;
      }
      await db().rpc("sync_try_lock", { owner, seconds: LOCK_SECONDS }); // keep the lock fresh
    }
    await mirror.savePending();
    if (url) status = "partial"; // more of the feed next run

    // 2. Firms whose notes or emails changed: re-read them and re-run the AI step.
    const { data: queued } = check(
      await db().from("sync_queue").select("firm_id, attempts").lt("attempts", MAX_ATTEMPTS).order("queued_at").limit(MAX_AI_FIRMS),
      "queue read",
    );
    const todo = [...((queued ?? []) as { firm_id: number; attempts: number }[])];
    const worker = async () => {
      for (let q = todo.shift(); q; q = todo.shift()) {
        if (Date.now() - started > budgetMs) return;
        try {
          mirror!.counts.ai_cost_usd += await refreshFirm(q.firm_id);
          mirror!.counts.firms_refreshed++;
          check(await db().from("sync_queue").delete().eq("firm_id", q.firm_id), "queue done");
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          errors.push(`firm ${q.firm_id}: ${msg}`);
          await db().from("sync_queue").update({ attempts: q.attempts + 1, last_error: msg.slice(0, 500) }).eq("firm_id", q.firm_id);
        }
      }
    };
    await Promise.all(Array.from({ length: AI_WORKERS }, worker));
    const { count } = await db().from("sync_queue").select("firm_id", { count: "exact", head: true }).lt("attempts", MAX_ATTEMPTS);
    mirror.counts.queue_left = count ?? 0;
    if (mirror.counts.queue_left > 0 || errors.length) status = "partial";
  } catch (e) {
    status = "error";
    errors.unshift(e instanceof Error ? e.message : String(e));
    console.error("sync failed", e);
  } finally {
    const counts = mirror?.counts ?? empty;
    if (runId) {
      await db().from("sync_runs").update({
        ...counts, ai_cost_usd: Math.round(counts.ai_cost_usd * 100) / 100,
        finished_at: new Date().toISOString(), status, error: errors.length ? errors.join("\n").slice(0, 4000) : null,
      }).eq("id", runId);
    }
    await db().rpc("sync_unlock", { owner });
  }
  return { status, runId, counts: mirror?.counts ?? empty, error: errors[0] };
}
