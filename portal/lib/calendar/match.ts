/**
 * Matches calendar meetings to GPs by the email domains of the people in them.
 * Pure functions, so the rules are easy to test and to re-run over stored rows.
 *
 * A GP's domains are: its website's domain, any domains typed in the admin
 * ("email_domains"), and a guess from its name when the email domain's first
 * label spells the name ("Serac Ventures" -> seracventures.vc, "Hampton River
 * Partners" -> hamptonriver.com). A guess is used only when exactly one GP fits.
 */

export type FirmForMatch = { id: number; name: string; website: string | null; email_domains: string[] | null };
export type MeetingDomains = { organizer_domain: string | null; domains: string[]; n_external: number };

/** Domains that say nothing about which firm someone is at. */
const SHARED = new Set([
  "gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "live.com", "msn.com", "icloud.com", "me.com",
  "mac.com", "yahoo.com", "aol.com", "proton.me", "protonmail.com", "gmx.de", "gmx.net", "web.de", "hey.com",
  "fastmail.com", "zoho.com", "qq.com", "163.com", "linkedin.com", "calendly.com", "luma-mail.com", "zoom.us",
  "google.com", "microsoft.com", "teams.microsoft.com", "resource.calendar.google.com",
]);

/** Meetings with more outside guests than this are events (dinners, LP sessions):
 *  only the organizer's firm counts for those. */
export const LARGE_MEETING = 8;

const GENERIC = /\b(capital|partners?|ventures?|vc|equity|holdings?|group|management|investments?|advisors?|advisory|fund|funds|growth|private|pe|llc|ltd|limited|gmbh|ag|sa|inc|co|the|and|ai|asset|am)\b/g;

export function domainOf(email: string | null | undefined): string | null {
  const at = email?.lastIndexOf("@") ?? -1;
  if (!email || at < 0) return null;
  return email.slice(at + 1).trim().toLowerCase() || null;
}

export function hostOf(url: string | null | undefined): string | null {
  if (!url) return null;
  try {
    const h = new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, "");
    return h.includes(".") ? h : null;
  } catch {
    return null;
  }
}

export function isShared(domain: string): boolean {
  return SHARED.has(domain) || domain.endsWith(".onmicrosoft.com");
}

/** "seracventures.vc" -> "seracventures"; "mail.foo.co.uk" -> "foo". */
function label(domain: string): string {
  const parts = domain.split(".");
  const twoPart = parts.length >= 3 && /^(co|com|org|net|ac|gov)$/.test(parts[parts.length - 2]);
  return parts[parts.length - (twoPart ? 3 : 2)] ?? parts[0];
}

const squash = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]/g, "");

function nameKeys(name: string): string[] {
  const base = name.replace(/\(.*?\)/g, " ");
  const full = squash(base);
  const core = squash(base.toLowerCase().replace(GENERIC, " "));
  return [...new Set([full, core])].filter((k) => k.length >= 4);
}

export class FirmMatcher {
  private exact = new Map<string, Set<number>>();
  private byName = new Map<string, Set<number>>();

  constructor(firms: FirmForMatch[], ownDomains: string[]) {
    const own = new Set(ownDomains.map((d) => d.toLowerCase()));
    const add = (m: Map<string, Set<number>>, k: string, id: number) => (m.get(k) ?? m.set(k, new Set()).get(k)!).add(id);
    for (const f of firms) {
      const ds = [hostOf(f.website), ...(f.email_domains ?? []).map((d) => d.trim().toLowerCase().replace(/^@/, ""))];
      for (const d of ds) if (d && !isShared(d) && !own.has(d) && d !== "linkedin.com") add(this.exact, d, f.id);
      for (const k of nameKeys(f.name)) add(this.byName, k, f.id);
    }
  }

  /** GPs for one email domain: website/typed domains first, else a unique name match. */
  firmsFor(domain: string): number[] {
    const hit = this.exact.get(domain) ?? this.exact.get(domain.split(".").slice(-2).join("."));
    if (hit) return [...hit];
    const l = squash(label(domain));
    const byName = l.length >= 4 ? this.byName.get(l) : undefined;
    return byName && byName.size === 1 ? [...byName] : [];
  }

  match(m: MeetingDomains): number[] {
    const domains = m.n_external > LARGE_MEETING ? (m.organizer_domain ? [m.organizer_domain] : []) : m.domains;
    const ids = new Set<number>();
    for (const d of domains) for (const id of this.firmsFor(d)) ids.add(id);
    return [...ids].sort((a, b) => a - b);
  }
}

/** True when an email domain belongs to an excluded LP or client. A pattern with a
 *  dot is a domain (subdomains included); one without is a word the domain contains. */
export function isExcluded(domain: string, patterns: string[]): boolean {
  const d = domain.toLowerCase();
  const flat = d.replace(/[^a-z0-9]/g, "");
  return patterns.some((p) =>
    p.includes(".") ? d === p || d.endsWith(`.${p}`) : flat.includes(p.replace(/[^a-z0-9]/g, "")));
}
