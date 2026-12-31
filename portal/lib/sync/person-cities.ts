import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "@/lib/supabase/admin";
import { aiConfigured, MODEL } from "@/lib/sync/extract";
import { sourceText } from "@/lib/sync/hq";
import { geocodeHq } from "@/lib/geo/geocode";
import staticCities from "@/lib/data/person-cities.json";

/**
 * Each team member's own city (never the GP's HQ). Hand-checked cities live in
 * lib/data/person-cities.json; the AI pass below reads each GP's notes, saved
 * emails and bios and saves what it finds to Supabase Storage (portal-data/person-cities.json),
 * since the people table has no city column.
 */

const BUCKET = "portal-data";
const OBJECT = "person-cities.json";
const PRICE_IN = 4.0; // USD per million tokens, for the cost figure only
const PRICE_OUT = 20.0;
const WORKERS = 6;

type Found = { city: string; evidence: string };
type State = { cities: Record<string, Found>; triedFirms: number[] };

let cache: { at: number; cities: Record<string, Found> } | null = null;

async function loadState(): Promise<State> {
  const { data, error } = await db().storage.from(BUCKET).download(OBJECT);
  if (error || !data) return { cities: {}, triedFirms: [] };
  try {
    const s = JSON.parse(await data.text()) as State;
    return { cities: s.cities ?? {}, triedFirms: s.triedFirms ?? [] };
  } catch {
    return { cities: {}, triedFirms: [] };
  }
}

async function saveState(s: State) {
  const body = new Blob([JSON.stringify(s)], { type: "application/json" });
  const { error } = await db().storage.from(BUCKET).upload(OBJECT, body, { upsert: true, contentType: "application/json" });
  if (error) throw new Error(`could not save person cities: ${error.message}`);
}

/** Person id → city, hand-checked first, then the AI pass (cached for 5 minutes). */
export async function personCities(): Promise<Record<string, string>> {
  if (!cache || Date.now() - cache.at > 300_000) {
    cache = { at: Date.now(), cities: (await loadState()).cities };
  }
  const out: Record<string, string> = {};
  for (const [id, f] of Object.entries(cache.cities)) out[id] = f.city;
  for (const [id, f] of Object.entries(staticCities as Record<string, { city: string }>)) out[id] = f.city;
  return out;
}

const Out = z.object({
  people: z.array(z.object({
    id: z.number(),
    city: z.string().describe("The city this person lives or works in, or empty"),
    country: z.string().describe("That city's country, or empty"),
    evidence: z.string().describe("A few words quoted from the source"),
  })),
});

const SYSTEM = `You find where individual people at private equity and venture capital firms are personally based, \
for an investment adviser's CRM, using his meeting notes, the firms' emails and short bios.
For each listed person, give the city they personally live or work in ONLY if the sources say so for that person: \
"based in", "lives in", "moved to", an email signature under their own name with an office address or city, or a \
note like "Mike (Boston)". Do not use the firm's headquarters, portfolio company, deal, conference or meeting \
locations, or where they grew up or studied, unless the text ties the person to that city now. If unsure, leave the \
city empty.`;

type Person = { id: number; firm_id: number; name: string; role: string | null; bio: string | null };

let client: Anthropic | null = null;

async function oneFirm(firmId: number, people: Person[]): Promise<{ found: Record<string, Found>; cost: number }> {
  client ??= new Anthropic({ apiKey: process.env.GP_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY });
  const bios = people.filter((p) => p.bio).map((p) => `BIO of ${p.name}: ${p.bio}`).join("\n");
  const text = `${bios}\n\n${await sourceText(firmId)}`;
  const list = people.map((p) => `- id ${p.id}: ${p.name}${p.role ? ` (${p.role})` : ""}`).join("\n");
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 2000,
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(Out) },
    messages: [{ role: "user", content: `People:\n${list}\n\nSources:\n${text}` }],
  });
  const cost = (response.usage.input_tokens / 1e6) * PRICE_IN + (response.usage.output_tokens / 1e6) * PRICE_OUT;
  const ids = new Set(people.map((p) => p.id));
  const found: Record<string, Found> = {};
  for (const r of response.parsed_output?.people ?? []) {
    const city = r.city.trim();
    if (!city || !ids.has(r.id)) continue;
    // Keep only real cities, named as the map names them.
    const place = geocodeHq(city, null, r.country.trim() || null);
    if (!place || place.precision !== "city") continue;
    found[String(r.id)] = { city: place.city ?? city, evidence: r.evidence.slice(0, 200) };
  }
  return { found, cost };
}

/** AI pass over GPs with a folder whose team members have no city yet. Resumable: each GP is tried once. */
export async function findPersonCities(budgetMs = 700_000): Promise<{ tried: number; found: number; left: number; costUsd: number; errors: number }> {
  if (!aiConfigured()) throw new Error("GP_ANTHROPIC_API_KEY is not set in Vercel");
  const started = Date.now();
  const state = await loadState();
  const tried = new Set(state.triedFirms);
  const known = new Set([...Object.keys(staticCities), ...Object.keys(state.cities)]);
  const people: Person[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("people").select("id, firm_id, name, role, bio").not("name", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    people.push(...((data ?? []) as Person[]));
    if ((data ?? []).length < 1000) break;
  }
  const folderFirms = new Set<number>();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db().from("firms").select("id").not("folder_path", "is", null).order("id").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const f of data ?? []) folderFirms.add(f.id);
    if ((data ?? []).length < 1000) break;
  }
  const byFirm = new Map<number, Person[]>();
  for (const p of people) {
    if (known.has(String(p.id)) || tried.has(p.firm_id) || !folderFirms.has(p.firm_id)) continue;
    byFirm.set(p.firm_id, [...(byFirm.get(p.firm_id) ?? []), p]);
  }
  const todo = [...byFirm.entries()];
  const total = todo.length;
  let n = 0, found = 0, costUsd = 0, errors = 0, sinceSave = 0;
  const worker = async () => {
    for (let job = todo.shift(); job; job = todo.shift()) {
      if (Date.now() - started > budgetMs) return;
      const [firmId, ps] = job;
      try {
        const r = await oneFirm(firmId, ps);
        Object.assign(state.cities, r.found);
        found += Object.keys(r.found).length;
        costUsd += r.cost;
        state.triedFirms.push(firmId);
        n++;
        if (++sinceSave >= 10) { sinceSave = 0; await saveState(state); }
      } catch (err) {
        errors++;
        console.error("person cities: firm", firmId, err);
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  await saveState(state);
  cache = null;
  return { tried: n, found, left: total - n, costUsd: Math.round(costUsd * 100) / 100, errors };
}
