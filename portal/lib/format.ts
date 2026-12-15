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
