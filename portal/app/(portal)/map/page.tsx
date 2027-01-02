import { requireViewer } from "@/lib/viewer";
import { db } from "@/lib/supabase/admin";
import { geocode, geocodeHq } from "@/lib/geo/geocode";
import { parseOffice } from "@/lib/format";
import GpGlobe, { type MapPoint } from "@/components/GpGlobe";

type Row = { id: number; name: string; gp_type: "PE" | "VC" | "GE" | null; region: string | null; geography: string | null; hq_city: string | null; hq_state: string | null; hq_country: string | null; other_offices: string[] | null };

async function allFirms(clientView: boolean): Promise<Row[]> {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    let q = db().from("firms").select("id, name, gp_type, region, geography, hq_city, hq_state, hq_country, other_offices");
    if (clientView) q = q.eq("hidden_from_clients", false);
    const { data, error } = await q.order("id").range(from, from + 999);
    if (error) throw error;
    rows.push(...((data ?? []) as Row[]));
    if (!data || data.length < 1000) return rows;
  }
}

export default async function MapPage() {
  const v = await requireViewer();
  const firms = await allFirms(v.kind === "client");
  const points = new Map<string, MapPoint>();
  let unplaced = 0;
  for (const f of firms) {
    // The HQ Trey set (or the backfill filled) wins over the free-text location.
    const place = geocodeHq(f.hq_city, f.hq_state, f.hq_country) ?? geocode(f.geography);
    if (!place) { unplaced++; continue; }
    // A pin at the HQ, plus one in each other city where a senior partner is based.
    const others = (f.other_offices ?? []).map((o) => { const x = parseOffice(o); return geocodeHq(x.hq_city, x.hq_state, x.hq_country); });
    const seen = new Set<string>();
    for (const pl of [place, ...others]) {
      if (!pl) continue;
      const key = `${pl.lat.toFixed(2)},${pl.lng.toFixed(2)}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const p = points.get(key) ?? { key, lat: pl.lat, lng: pl.lng, label: pl.label, precision: pl.precision, firms: [] };
      p.firms.push({ id: f.id, name: f.name, type: f.gp_type });
      points.set(key, p);
    }
  }
  // Share of each type's GPs by HQ region (each GP counts once, at its HQ). Canada, Israel
  // and everywhere outside the US and Europe are Rest of world. GPs with no region are left out.
  const REGIONS = ["US", "Europe", "RoW"] as const;
  const split = (["PE", "GE", "VC"] as const).map((t) => {
    const rows = firms.filter((f) => f.gp_type === t);
    const counts = REGIONS.map((r) => rows.filter((f) => f.region === r).length);
    const placed = counts.reduce((a, b) => a + b, 0);
    return { t, counts, placed, missing: rows.length - placed };
  });
  const pct = (n: number, of: number) => (of ? `${Math.round((n / of) * 100)}%` : "—");
  const missing = split.reduce((a, s) => a + s.missing, 0);
  return (
    <>
      <h1>Where our GPs are</h1>
      <p className="muted">Located from each GP&apos;s stated base. Dashed rings are GPs that list only a country or region.</p>
      <div style={{ marginTop: "1rem" }}>
        <GpGlobe points={[...points.values()]} unplaced={unplaced} />
      </div>
      <div className="card" style={{ marginTop: "1.25rem", maxWidth: 560, padding: ".6rem 1rem" }}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead><tr><th style={{ textAlign: "left" }}>HQ region</th>{REGIONS.map((r) => <th key={r} style={{ textAlign: "right" }}>{r === "RoW" ? "Rest of world" : r}</th>)}<th style={{ textAlign: "right" }}>GPs</th></tr></thead>
          <tbody>
            {split.map((s) => (
              <tr key={s.t} style={{ borderTop: "1px dotted var(--line)" }}>
                <td><strong>{s.t}</strong></td>
                {s.counts.map((n, i) => <td key={i} style={{ textAlign: "right" }}>{pct(n, s.placed)}</td>)}
                <td className="muted" style={{ textAlign: "right" }}>{s.placed.toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p className="muted small" style={{ margin: ".4rem 0 0" }}>Share of each type&apos;s GPs by headquarters; Canada and Israel count as Rest of world.{missing > 0 && ` ${missing.toLocaleString()} GPs with no HQ region yet are left out.`}</p>
      </div>
    </>
  );
}
