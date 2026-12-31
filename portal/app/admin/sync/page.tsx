import Link from "next/link";
import { db } from "@/lib/supabase/admin";
import { addExclusionAction, estimateHqAction, findPersonCitiesAction, removeExclusionAction, syncNowAction } from "./actions";

// The "Sync now" button runs the sync after responding, within this limit.
export const maxDuration = 800;

type Run = {
  id: number; started_at: string; finished_at: string | null; trigger: string; status: string;
  firms_added: number; docs_added: number; docs_updated: number; docs_removed: number;
  firms_refreshed: number; queue_left: number; ai_cost_usd: number; error: string | null;
};

const when = (s: string | null) =>
  s ? new Date(s).toLocaleString("en-US", { dateStyle: "medium", timeStyle: "short", timeZone: "America/New_York" }) : "";

export default async function AdminSync() {
  const [runs, queue, state, cal, excl, hq] = await Promise.all([
    db().from("sync_runs").select("*").order("started_at", { ascending: false }).limit(30),
    db().from("sync_queue").select("firm_id, reason, queued_at, attempts, last_error, firms(name)").order("queued_at").limit(100),
    db().from("sync_state").select("bootstrapped_at, lock_until").eq("id", 1).maybeSingle(),
    db().from("calendar_state").select("backfilled_at, last_run_at, last_error, events_seen").eq("id", 1).maybeSingle(),
    db().from("calendar_exclusions").select("pattern, label").order("pattern"),
    db().from("firms").select("id", { count: "exact", head: true })
      .is("region", null).eq("hq_estimated", false).not("folder_path", "is", null),
  ]);
  const hqLeft = hq.count ?? 0;
  const running = state.data?.lock_until && new Date(state.data.lock_until) > new Date();
  return (
    <>
      <h1>OneDrive sync</h1>
      <p className="muted">
        Every hour the portal picks up what changed in PE Prelim DD and VC Prelim DD: new GP folders, new and
        changed files, renames, and deletions. When a GP&apos;s Word notes or saved emails change, its meetings,
        LinkedIn links and AI fields are refreshed. Approved client summaries, fields you edited and people you
        added are never overwritten; a new AI draft waits under{" "}
        <Link href="/admin/firms?show=redraft">New draft since approval</Link>.
      </p>
      <form action={syncNowAction} className="row" style={{ margin: "1rem 0" }}>
        <button className="btn" disabled={!!running}>{running ? "Sync running…" : "Sync now"}</button>
        <span className="muted small">
          {state.data?.bootstrapped_at ? `First full pass finished ${when(state.data.bootstrapped_at)}.` : "The first full pass hasn't finished yet."}
        </span>
      </form>

      <p className="small">
        <strong>Outlook calendar:</strong>{" "}
        {!cal.data?.last_run_at ? <span className="muted">not read yet.</span>
          : cal.data.last_error ? <span style={{ color: "var(--danger)" }}>{cal.data.last_error} (last tried {when(cal.data.last_run_at)})</span>
          : <span className="muted">last read {when(cal.data.last_run_at)}, {cal.data.events_seen ?? 0} events. Meetings are matched to GPs by attendee email domain (website, or the email domains on the GP&apos;s edit page).</span>}
      </p>

      <h2>Estimate missing HQs</h2>
      <p className="muted small">
        Reads the notes, saved emails and file names of each GP that has a folder but no region yet, and fills in
        HQ city, country and region, marked as estimates (about 3 cents a GP on the Anthropic key). Fields you
        edited are never changed, and each GP is tried once. The result appears in the{" "}
        <Link href="/admin/log">access log</Link> when it finishes. {hqLeft.toLocaleString()} GP{hqLeft === 1 ? "" : "s"} left to try.
      </p>
      <form action={estimateHqAction} style={{ margin: "0.5rem 0 1rem" }}>
        <button className="btn" disabled={!hqLeft}>Estimate HQs</button>
      </form>

      <h2>Find team members&apos; cities</h2>
      <p className="muted small">
        Reads each GP&apos;s notes, saved emails and bios for where each team member is personally based (an email
        signature, &quot;based in&quot;, and the like) and shows it on the GP page. The GP&apos;s HQ is never used as a person&apos;s
        city. About 3 cents a GP on the Anthropic key (roughly $20 for all); each GP is tried once, and each click runs for about 12 minutes,
        so click again until the <Link href="/admin/log">access log</Link> says no GPs are left.
      </p>
      <form action={findPersonCitiesAction} style={{ margin: "0.5rem 0 1rem" }}>
        <button className="btn">Find team cities</button>
      </form>

      <h2>Calendar: LPs and clients to leave out</h2>
      <p className="muted small">
        Any meeting with someone from these is skipped entirely, even if a GP was also there: nothing about it is
        stored or shown. Enter an email domain (barrelrate.com) or a word that appears in their email domain (galini).
        Only meetings matched to a GP are stored at all. People who join from a personal address (Gmail and the like)
        can&apos;t be recognized, so add their firm&apos;s domain and keep those invites on the firm address where you can.
      </p>
      <table className="list" style={{ maxWidth: 640 }}>
        <thead><tr><th>Domain or word</th><th>Who</th><th></th></tr></thead>
        <tbody>
          {(excl.data ?? []).map((x) => (
            <tr key={x.pattern}>
              <td><code>{x.pattern}</code></td>
              <td className="small">{x.label}</td>
              <td className="num">
                <form action={removeExclusionAction}><input type="hidden" name="pattern" value={x.pattern} /><button className="btn small danger">Remove</button></form>
              </td>
            </tr>
          ))}
          {excl.error && <tr><td colSpan={3} style={{ color: "var(--danger)" }}>Run migration 009 to set up the exclusion list. The calendar is not read until it exists.</td></tr>}
          {!excl.error && !(excl.data ?? []).length && <tr><td colSpan={3} className="muted">No exclusions.</td></tr>}
        </tbody>
      </table>
      <form action={addExclusionAction} className="row" style={{ margin: ".75rem 0 2rem", gap: ".5rem" }}>
        <input name="pattern" placeholder="lpfirm.com or word" required minLength={3} />
        <input name="label" placeholder="Who (optional)" />
        <button className="btn primary">Add</button>
      </form>

      <h2>Recent runs</h2>
      <table className="list">
        <thead><tr><th>Started (ET)</th><th>Result</th><th className="num">New GPs</th><th className="num">Files added</th><th className="num">Updated</th><th className="num">Removed</th><th className="num">GPs re-read</th><th className="num">Waiting</th><th className="num">AI cost</th></tr></thead>
        <tbody>
          {((runs.data ?? []) as Run[]).map((r) => (
            <tr key={r.id}>
              <td className="small">{when(r.started_at)}{r.trigger === "admin" ? " (manual)" : ""}</td>
              <td className="small">
                <span className={`tag${r.status === "error" ? " nda" : r.status === "ok" ? "" : " gold"}`}>{r.status}</span>
                {r.error && <div className="muted" style={{ whiteSpace: "pre-wrap", maxWidth: 380 }}>{r.error.slice(0, 400)}</div>}
              </td>
              <td className="num">{r.firms_added}</td><td className="num">{r.docs_added}</td><td className="num">{r.docs_updated}</td>
              <td className="num">{r.docs_removed}</td><td className="num">{r.firms_refreshed}</td><td className="num">{r.queue_left}</td>
              <td className="num">${Number(r.ai_cost_usd).toFixed(2)}</td>
            </tr>
          ))}
          {!(runs.data ?? []).length && <tr><td colSpan={9} className="muted">No runs yet.</td></tr>}
        </tbody>
      </table>

      <h2 style={{ marginTop: "2rem" }}>GPs waiting for a refresh</h2>
      <table className="list">
        <thead><tr><th>GP</th><th>Why</th><th>Since (ET)</th><th>Problem</th></tr></thead>
        <tbody>
          {(queue.data ?? []).map((q) => {
            const firm = q.firms as unknown as { name: string } | null;
            return (
              <tr key={q.firm_id}>
                <td><Link href={`/admin/firms/${q.firm_id}`}>{firm?.name ?? q.firm_id}</Link></td>
                <td className="small">{q.reason}</td>
                <td className="small">{when(q.queued_at)}</td>
                <td className="small muted">{q.attempts >= 3 ? "Gave up after 3 tries: " : ""}{q.last_error}</td>
              </tr>
            );
          })}
          {!(queue.data ?? []).length && <tr><td colSpan={4} className="muted">Nothing waiting.</td></tr>}
        </tbody>
      </table>
    </>
  );
}
