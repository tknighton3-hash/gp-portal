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

export function titleCase(s: string | null): string {
  if (!s) return "";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** "Austin, TX" / "London, United Kingdom" / "Brazil" from the HQ fields. */
export function hqText(f: { hq_city: string | null; hq_state: string | null; hq_country: string | null }): string {
  const country = f.hq_country && (f.hq_country !== "United States" || !f.hq_city) ? f.hq_country : null;
  return [f.hq_city, f.hq_state, country].filter(Boolean).join(", ");
}
