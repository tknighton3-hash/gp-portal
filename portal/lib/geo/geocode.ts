import "server-only";
import citiesRaw from "./cities.json";
import { regionForCountry, countryCode, type Region } from "./regions";

/**
 * Best-effort location for a firm's free-text geography ("US (Denver-based)",
 * "Germany / DACH (Munich-based)", "Stockholm, Sweden"). Runs offline against a
 * bundled city list, so nothing is sent to an outside geocoding service.
 * Prefers the first city named, then the first country or region.
 */

export type Place = {
  lat: number; lng: number; label: string; precision: "city" | "country" | "region";
  city?: string; state?: string; cc?: string | null; region?: Region | null;
};

type City = [name: string, cc: string, admin: string, lat: number, lng: number, pop: number];
// Small towns where a GP is based that the bundled list (larger places only) lacks.
const EXTRA_CITIES: City[] = [
  ["Hailey", "US", "ID", 43.52, -114.315, 9000],
  ["Whitefish", "US", "MT", 48.411, -114.338, 8000],
  ["Sandusky", "US", "OH", 41.449, -82.708, 25000],
];
const CITIES = [...(citiesRaw as City[]), ...EXTRA_CITIES];

// Country and region centroids (approximate, chosen to sit on land near the
// economic centre). Keys are lower case.
const AREAS: Record<string, [lat: number, lng: number, label: string, cc: string | null, kind: "country" | "region"]> = {
  "united states": [39.5, -98.35, "United States", "US", "country"],
  "us": [39.5, -98.35, "United States", "US", "country"],
  "u.s.": [39.5, -98.35, "United States", "US", "country"],
  "usa": [39.5, -98.35, "United States", "US", "country"],
  "america": [39.5, -98.35, "United States", "US", "country"],
  "north america": [42, -95, "North America", "US", "region"],
  "canada": [50, -96, "Canada", "CA", "country"],
  "mexico": [23.6, -102.5, "Mexico", "MX", "country"],
  "latam": [-10, -60, "Latin America", null, "region"],
  "latin america": [-10, -60, "Latin America", null, "region"],
  "brazil": [-14.2, -51.9, "Brazil", "BR", "country"],
  "argentina": [-34.6, -64, "Argentina", "AR", "country"],
  "chile": [-33.4, -70.6, "Chile", "CL", "country"],
  "colombia": [4.6, -74.1, "Colombia", "CO", "country"],
  "uk": [52.8, -1.6, "United Kingdom", "GB", "country"],
  "u.k.": [52.8, -1.6, "United Kingdom", "GB", "country"],
  "united kingdom": [52.8, -1.6, "United Kingdom", "GB", "country"],
  "england": [52.6, -1.5, "United Kingdom", "GB", "country"],
  "scotland": [56.5, -4.2, "United Kingdom", "GB", "country"],
  "ireland": [53.2, -8, "Ireland", "IE", "country"],
  "europe": [50.1, 9.7, "Europe", null, "region"],
  "pan-europe": [50.1, 9.7, "Europe", null, "region"],
  "pan-european": [50.1, 9.7, "Europe", null, "region"],
  "western europe": [48.5, 5, "Western Europe", null, "region"],
  "southern europe": [41, 10, "Southern Europe", null, "region"],
  "northern europe": [59, 15, "Northern Europe", null, "region"],
  "cee": [51, 20, "Central and Eastern Europe", null, "region"],
  "central and eastern europe": [51, 20, "Central and Eastern Europe", null, "region"],
  "eastern europe": [51, 25, "Eastern Europe", null, "region"],
  "dach": [48.9, 10.4, "DACH", "DE", "region"],
  "benelux": [51.2, 5, "Benelux", null, "region"],
  "nordics": [61, 15, "Nordics", null, "region"],
  "nordic": [61, 15, "Nordics", null, "region"],
  "scandinavia": [61, 15, "Nordics", null, "region"],
  "germany": [51.1, 10.4, "Germany", "DE", "country"],
  "france": [46.6, 2.4, "France", "FR", "country"],
  "netherlands": [52.2, 5.3, "Netherlands", "NL", "country"],
  "belgium": [50.6, 4.6, "Belgium", "BE", "country"],
  "luxembourg": [49.7, 6.1, "Luxembourg", "LU", "country"],
  "switzerland": [46.8, 8.2, "Switzerland", "CH", "country"],
  "austria": [47.6, 14.1, "Austria", "AT", "country"],
  "italy": [42.8, 12.5, "Italy", "IT", "country"],
  "spain": [40.2, -3.6, "Spain", "ES", "country"],
  "portugal": [39.6, -8.2, "Portugal", "PT", "country"],
  "sweden": [60.1, 15.6, "Sweden", "SE", "country"],
  "norway": [60.5, 8.5, "Norway", "NO", "country"],
  "denmark": [56, 9.5, "Denmark", "DK", "country"],
  "finland": [62, 25.7, "Finland", "FI", "country"],
  "iceland": [64.9, -18.6, "Iceland", "IS", "country"],
  "poland": [52, 19.4, "Poland", "PL", "country"],
  "czech republic": [49.8, 15.5, "Czech Republic", "CZ", "country"],
  "czechia": [49.8, 15.5, "Czech Republic", "CZ", "country"],
  "hungary": [47.2, 19.5, "Hungary", "HU", "country"],
  "romania": [45.9, 25, "Romania", "RO", "country"],
  "greece": [39.1, 22, "Greece", "GR", "country"],
  "turkey": [39, 35.2, "Turkey", "TR", "country"],
  "baltics": [56.9, 24.6, "Baltics", null, "region"],
  "estonia": [58.6, 25, "Estonia", "EE", "country"],
  "ukraine": [49, 31.2, "Ukraine", "UA", "country"],
  "israel": [31.5, 34.9, "Israel", "IL", "country"],
  "middle east": [26, 45, "Middle East", null, "region"],
  "gcc": [24.5, 50, "Gulf", null, "region"],
  "uae": [24.4, 54.4, "United Arab Emirates", "AE", "country"],
  "saudi arabia": [24, 45, "Saudi Arabia", "SA", "country"],
  "africa": [2, 20, "Africa", null, "region"],
  "south africa": [-29, 25, "South Africa", "ZA", "country"],
  "nigeria": [9.1, 8.7, "Nigeria", "NG", "country"],
  "kenya": [0, 37.9, "Kenya", "KE", "country"],
  "egypt": [26.8, 30.8, "Egypt", "EG", "country"],
  "india": [21, 78.9, "India", "IN", "country"],
  "asia": [30, 105, "Asia", null, "region"],
  "southeast asia": [5, 108, "Southeast Asia", null, "region"],
  "apac": [10, 120, "Asia-Pacific", null, "region"],
  "china": [35.9, 104.2, "China", "CN", "country"],
  "hong kong": [22.3, 114.2, "Hong Kong", "HK", "country"],
  "japan": [36.2, 138.3, "Japan", "JP", "country"],
  "korea": [36.5, 127.9, "South Korea", "KR", "country"],
  "south korea": [36.5, 127.9, "South Korea", "KR", "country"],
  "singapore": [1.35, 103.8, "Singapore", "SG", "country"],
  "indonesia": [-2.5, 118, "Indonesia", "ID", "country"],
  "vietnam": [14.1, 108.3, "Vietnam", "VN", "country"],
  "australia": [-25.3, 133.8, "Australia", "AU", "country"],
  "new zealand": [-41, 174, "New Zealand", "NZ", "country"],
  "venezuela": [7, -66, "Venezuela", "VE", "country"],
  "peru": [-9.2, -75, "Peru", "PE", "country"],
  // US states and regions, for firms with no city named
  "california": [36.8, -119.4, "California", "US", "region"],
  "texas": [31, -99, "Texas", "US", "region"],
  "florida": [28, -81.7, "Florida", "US", "region"],
  "utah": [39.3, -111.7, "Utah", "US", "region"],
  "colorado": [39, -105.5, "Colorado", "US", "region"],
  "midwest": [41.9, -89, "US Midwest", "US", "region"],
  "southeast us": [33, -84.5, "US Southeast", "US", "region"],
  "southeastern u.s.": [33, -84.5, "US Southeast", "US", "region"],
  "northeast us": [42, -73.5, "US Northeast", "US", "region"],
  "pacific northwest": [46, -122, "Pacific Northwest", "US", "region"],
};

const ALIASES: Record<string, [string, string, string?]> = {
  // alias -> [city name, country, admin]
  "nyc": ["New York City", "US"],
  "new york": ["New York City", "US"],
  "manhattan": ["New York City", "US"],
  "sf": ["San Francisco", "US"],
  "bay area": ["San Francisco", "US"],
  "silicon valley": ["San Jose", "US"],
  "la": ["Los Angeles", "US"],
  "dc": ["Washington, D.C.", "US", "DC"],
  "washington dc": ["Washington, D.C.", "US", "DC"],
  "washington, dc": ["Washington, D.C.", "US", "DC"],
  "gent": ["Gent", "BE"],
  "ghent": ["Gent", "BE"],
  "munich": ["Munich", "DE"],
  "cologne": ["Köln", "DE"],
  "zurich": ["Zürich", "CH"],
  "geneva": ["Genève", "CH"],
  "copenhagen": ["Copenhagen", "DK"],
  "gothenburg": ["Göteborg", "SE"],
  "the hague": ["The Hague", "NL"],
  "lisbon": ["Lisbon", "PT"],
  "warsaw": ["Warsaw", "PL"],
  "prague": ["Prague", "CZ"],
};

const US_STATES = new Set("AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC".split(" "));

// Capitalised words that are also city names somewhere but, in this data, mean something else.
const STOP = new Set(["Central", "Southern", "Northern", "Southeast", "Southwest", "Midwest", "Mountain", "Gulf", "Coast",
  "East", "West", "North", "South", "International", "University", "Focus", "Global", "Pan", "Orange", "Rocky", "Sun",
  "Lower", "Middle", "Market", "Most", "Some", "Plus", "Team", "Partners", "Fund", "Network", "Texas", "Florida", "Georgia",
  "Utah", "Colorado", "Ontario", "Victoria", "Lima", "Columbia", "Delaware", "Nevada", "Indiana", "Virginia", "Washington", "Jordan"]);

let index: Map<string, City[]> | null = null;
function cityIndex() {
  if (index) return index;
  index = new Map();
  for (const c of CITIES) {
    const k = c[0].toLowerCase();
    const list = index.get(k);
    if (list) list.push(c); else index.set(k, [c]);
  }
  for (const list of index.values()) list.sort((a, b) => b[5] - a[5]);
  return index;
}

function pickCity(name: string, ctxCountries: Set<string>, admin?: string, country?: string): City | null {
  const list = cityIndex().get(name.toLowerCase());
  if (!list) return null;
  if (admin) { const m = list.find((c) => c[2] === admin && (!country || c[1] === country)); if (m) return m; }
  if (country) { const m = list.find((c) => c[1] === country); if (m) return m; }
  const ctx = list.find((c) => ctxCountries.has(c[1]));
  if (ctx) return ctx;
  return list[0];
}

const cache = new Map<string, Place | null>();

export function geocode(text: string | null): Place | null {
  if (!text) return null;
  if (cache.has(text)) return cache.get(text)!;
  const result = run(text);
  cache.set(text, result);
  return result;
}

function run(text: string): Place | null {
  const lower = text.toLowerCase();
  // Countries mentioned anywhere give context for ambiguous city names.
  const ctx = new Set<string>();
  const areaHits: { at: number; key: string }[] = [];
  for (const key of Object.keys(AREAS)) {
    const re = new RegExp(`(^|[^a-z])${key.replace(/[.\-]/g, (m) => "\\" + m)}([^a-z]|$)`);
    const m = re.exec(lower);
    if (m) {
      areaHits.push({ at: m.index, key });
      const cc = AREAS[key][3];
      if (cc) ctx.add(cc);
    }
  }

  // 1. "City, ST" (US)
  const st = /([A-Z][A-Za-z .'-]+?),\s*([A-Z]{2})\b/.exec(text);
  if (st && US_STATES.has(st[2])) {
    const list = cityIndex().get(st[1].trim().split(/\s*[(/;]\s*/).pop()!.toLowerCase()) ?? [];
    const c = list.find((x) => x[1] === "US" && x[2] === st[2]);
    if (c) return cityPlace(c);
  }

  // 2. Aliases and capitalised phrases, in the order they appear.
  type Hit = { at: number; city: City };
  const hits: Hit[] = [];
  for (const [alias, [name, cc, admin]] of Object.entries(ALIASES)) {
    // Short aliases (NYC, SF, LA, DC) only count in capitals.
    const short = alias.length <= 3;
    const re = short
      ? new RegExp(`(^|[^A-Za-z])${alias.toUpperCase()}([^A-Za-z]|$)`)
      : new RegExp(`(^|[^a-z])${alias.replace(/[.,]/g, "\\$&")}([^a-z]|$)`);
    const hit = re.exec(short ? text : lower);
    if (hit) {
      const c = pickCity(name, ctx, admin, cc);
      if (c) hits.push({ at: hit.index, city: c });
    }
  }
  const words = /\b([A-Z][a-zà-ÿ'.-]+(?:\s+[A-Z][a-zà-ÿ'.-]+){0,2})/g;
  let m: RegExpExecArray | null;
  while ((m = words.exec(text))) {
    const parts = m[1].split(/\s+/);
    // Try the longest phrase first: "Salt Lake City", then "Salt Lake", then "Salt".
    for (let n = parts.length; n >= 1; n--) {
      const phrase = parts.slice(0, n).join(" ").replace(/-based$|'s$/i, "").replace(/[.]$/, "");
      if (n === 1 && STOP.has(phrase)) break;
      if (AREAS[phrase.toLowerCase()]) break;
      const c = pickCity(phrase, ctx);
      if (c && (c[5] >= 100000 || ctx.has(c[1]) || n > 1 || /based|HQ|offices?|headquarter/i.test(text))) {
        hits.push({ at: m.index, city: c });
        break;
      }
    }
  }
  if (hits.length) {
    hits.sort((a, b) => a.at - b.at);
    // A city marked as the base ("based in X", "X-based", "HQ X") wins over the first mention.
    const base = hits.find((h) => {
      const before = text.slice(Math.max(0, h.at - 14), h.at);
      const after = text.slice(h.at, h.at + 40);
      return /(based in|HQ in|HQ|headquartered in)\s*$/i.test(before) || /^[A-Z][\w .'-]*?[- ](based|HQ)\b/.test(after);
    });
    const c = (base ?? hits[0]).city;
    return cityPlace(c);
  }

  // 3. First country or region named.
  if (areaHits.length) {
    areaHits.sort((a, b) => a.at - b.at || b.key.length - a.key.length);
    const [lat, lng, label, cc, kind] = AREAS[areaHits[0].key];
    // A region named alone (Europe, DACH, Nordics) still says which bucket it's in.
    let region: Region | null = null;
    if (kind === "country") region = regionForCountry(cc);
    else if (EUROPE_AREAS.has(label)) region = "Europe";
    else if (cc === "US" && label !== "North America") region = "US"; // US states and regions
    return { lat, lng, label, precision: kind, cc: kind === "country" || region === "US" ? cc : null, region };
  }
  return null;
}

const EUROPE_AREAS = new Set(["Europe", "Western Europe", "Southern Europe", "Northern Europe", "Central and Eastern Europe",
  "Eastern Europe", "DACH", "Benelux", "Nordics", "Baltics"]);

function cityPlace(c: City): Place {
  const us = c[1] === "US";
  const name = c[0].replace(/, D\.C\.$/, "");
  return {
    lat: c[3], lng: c[4], precision: "city",
    label: us && !c[0].includes(",") ? `${c[0]}, ${c[2]}` : c[0],
    city: name === "New York City" ? "New York" : name,
    state: us ? c[2] : undefined,
    cc: c[1],
    region: regionForCountry(c[1]),
  };
}

// HQ cities as the portal stores them, mapped to the bundled list's names.
// "Washington, DC" is "Washington, D.C." there; plain "washington" matches a town in England.
const HQ_ALIASES: Record<string, string> = { "new york": "new york city", "washington": "washington, d.c." };

/** Location for a GP whose HQ Trey set by hand. */
/** Trey's rule: a GP known only to be in one of these countries is based in its main city. */
export const DEFAULT_CITY_BY_COUNTRY: Record<string, string> = { FR: "Paris", GB: "London", IT: "Milan" };

export function geocodeHq(city: string | null, state: string | null, country: string | null): Place | null {
  const cc = countryCode(country) ?? (state && US_STATES.has(state.toUpperCase()) ? "US" : null);
  if (!city && cc && DEFAULT_CITY_BY_COUNTRY[cc]) city = DEFAULT_CITY_BY_COUNTRY[cc];
  if (city) {
    const key = city.toLowerCase();
    const list = cityIndex().get(HQ_ALIASES[key] ?? key)?.filter((x) => key !== "washington" || !cc || cc !== "US" || x[2] === "DC")
      ?? cityIndex().get(key) ?? [];
    const c = list.find((x) => (!cc || x[1] === cc) && (!state || x[1] !== "US" || x[2] === state.toUpperCase())) ?? (cc ? undefined : list[0]);
    if (c) return { ...cityPlace(c), label: [city, state, cc && cc !== "US" ? country : null].filter(Boolean).join(", ") };
  }
  if (cc) {
    const key = Object.keys(AREAS).find((k) => AREAS[k][3] === cc && AREAS[k][4] === "country");
    if (key) { const [lat, lng, label] = AREAS[key]; return { lat, lng, label, precision: "country", cc, region: regionForCountry(cc) }; }
  }
  return null;
}
