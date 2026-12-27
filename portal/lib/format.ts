export function fundSize(low: number | null, high: number | null): string {
  const f = (n: number) => (n >= 1000 ? `$${(n / 1000).toFixed(n % 1000 ? 1 : 0)}bn` : `$${Math.round(n)}m`);
  if (low == null && high == null) return "—";
  if (low == null || high == null || low === high) return f((low ?? high)!);
  return `${f(low)}–${f(high)}`;
}

export function fileSize(bytes: number | null): string {
  if (!bytes) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function date(d: string | null): string {
  if (!d) return "";
  const dt = new Date(d.length === 10 ? d + "T00:00:00Z" : d);
  return dt.toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" });
}

/** A timestamp as a date in Trey's time zone (Eastern), so a late-evening save isn't shown as the next day. */
export function easternDate(t: string | null): string {
  if (!t) return "";
  return new Date(t).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: "America/New_York" });
}

export function titleCase(s: string | null): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Austin, TX" / "London, United Kingdom" / "Brazil" from the HQ fields. */
export function hqText(f: { hq_city: string | null; hq_state: string | null; hq_country: string | null }): string {
  const country = f.hq_country && (f.hq_country !== "United States" || !f.hq_city) ? f.hq_country : null;
  return [f.hq_city, f.hq_state, country].filter(Boolean).join(", ");
}

/** One "other office" entry ("Austin, TX, United States", "Stockholm, Sweden",
 *  "Denver, CO") split into HQ-style fields. */
export function parseOffice(s: string): { hq_city: string | null; hq_state: string | null; hq_country: string | null } {
  const parts = s.split(",").map((x) => x.trim()).filter(Boolean);
  const isState = (x: string) => /^[A-Z]{2}$/.test(x);
  if (parts.length >= 3) return { hq_city: parts[0], hq_state: parts[1], hq_country: parts.slice(2).join(", ") };
  if (parts.length === 2) return isState(parts[1])
    ? { hq_city: parts[0], hq_state: parts[1], hq_country: "United States" }
    : { hq_city: parts[0], hq_state: null, hq_country: parts[1] };
  return { hq_city: null, hq_state: null, hq_country: parts[0] ?? null };
}

/** "Austin, TX; Stockholm, Sweden" for the other partner cities. */
export function officesText(list: string[] | null | undefined): string {
  return (list ?? []).map((o) => hqText(parseOffice(o))).filter(Boolean).join("; ");
}
