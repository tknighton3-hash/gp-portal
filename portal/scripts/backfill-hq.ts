// Fills HQ city/state/country and region for GPs from their free-text location.
// Only fills empty fields, and never touches a field Trey edited in the admin.
// Run: SUPABASE_URL=… SUPABASE_SERVICE_ROLE_KEY=… npm run backfill-hq [-- --dry-run]
import { createClient } from "@supabase/supabase-js";
import { geocode } from "../lib/geo/geocode";
import { countryName } from "../lib/geo/regions";

const dry = process.argv.includes("--dry-run");
const db = createClient(process.env.SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } });

type Row = { id: number; geography: string | null; hq_city: string | null; hq_state: string | null; hq_country: string | null; region: string | null; edited_fields: string[] | null };

async function main() {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("firms").select("id, geography, hq_city, hq_state, hq_country, region, edited_fields").order("id").range(from, from + 999);
    if (error) throw error;
    rows.push(...(data as Row[]));
    if (data.length < 1000) break;
  }
  let updated = 0;
  const tally: Record<string, number> = {};
  for (const r of rows) {
    const p = geocode(r.geography);
    if (!p) continue;
    const edited = new Set(r.edited_fields ?? []);
    const want: Record<string, string | null | undefined> = {
      hq_city: p.city, hq_state: p.state, hq_country: p.cc ? countryName(p.cc) : undefined, region: p.region,
    };
    const patch: Record<string, string> = {};
    for (const [k, v] of Object.entries(want)) {
      if (v && !(r as unknown as Record<string, unknown>)[k] && !edited.has(k)) patch[k] = v;
    }
    if (!Object.keys(patch).length) continue;
    tally[p.region ?? "no region"] = (tally[p.region ?? "no region"] ?? 0) + 1;
    updated++;
    if (dry) { if (updated <= 25) console.log(r.geography, "=>", patch); continue; }
    const { error } = await db.from("firms").update(patch).eq("id", r.id);
    if (error) throw error;
  }
  console.log(`${dry ? "would update" : "updated"} ${updated} of ${rows.length} firms`, tally);
}
main().catch((e) => { console.error(e?.message ?? e); process.exit(1); });
