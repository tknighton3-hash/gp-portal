/** Region buckets Trey uses: US, Europe, rest of world. */
export type Region = "US" | "Europe" | "RoW";
export const REGIONS: Region[] = ["US", "Europe", "RoW"];

const EUROPE = new Set(("AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GG GI GR HR HU IE IM IS IT JE LI LT LU LV " +
  "MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK").split(" "));

export function regionForCountry(cc: string | null | undefined): Region | null {
  if (!cc) return null;
  if (cc === "US") return "US";
  return EUROPE.has(cc) ? "Europe" : "RoW";
}

const names = new Intl.DisplayNames(["en"], { type: "region" });

export function countryName(cc: string): string {
  try {
    return names.of(cc) ?? cc;
  } catch {
    return cc;
  }
}

// Retired or reserved codes that share a display name with the current one
// (France is FR, not FX; the United Kingdom is GB, not UK).
const OLD_CODES = new Set(["AN", "BU", "CS", "DD", "DY", "FX", "HV", "NH", "RH", "SU", "TP", "UK", "VD", "YD", "YU", "ZR"]);

let byName: Map<string, string> | null = null;
/** ISO code for a country name as typed in the admin ("UK", "United Kingdom", "USA"). */
export function countryCode(name: string | null | undefined): string | null {
  if (!name) return null;
  if (!byName) {
    byName = new Map();
    for (let a = 65; a <= 90; a++) for (let b = 65; b <= 90; b++) {
      const cc = String.fromCharCode(a, b);
      const n = names.of(cc);
      if (n && n !== cc && !OLD_CODES.has(cc)) byName.set(n.toLowerCase(), cc);
    }
    for (const [k, v] of Object.entries({ usa: "US", "u.s.": "US", us: "US", "united states of america": "US", uk: "GB", "u.k.": "GB", england: "GB", scotland: "GB", "czech republic": "CZ", holland: "NL", "south korea": "KR", korea: "KR", uae: "AE" })) byName.set(k, v);
  }
  const s = name.trim().toLowerCase();
  if (/^[a-z]{2}$/.test(s) && !OLD_CODES.has(s.toUpperCase()) && names.of(s.toUpperCase()) !== s.toUpperCase()) return s.toUpperCase();
  return byName.get(s) ?? null;
}
