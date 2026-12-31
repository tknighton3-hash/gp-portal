import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { db } from "@/lib/supabase/admin";
import { openDocument, readAll } from "@/lib/docs/source";
import { parseEmail, parseNote } from "@/lib/sync/parse";
import { aiConfigured, MODEL } from "@/lib/sync/extract";
import { countryName, regionForCountry } from "@/lib/geo/regions";
import { DEFAULT_CITY_BY_COUNTRY } from "@/lib/geo/geocode";

/**
 * One-off: estimate the HQ of GPs that have a OneDrive folder but no region yet,
 * from their notes, saved emails and file names. Results are marked hq_estimated.
 * Only empty HQ fields that Trey hasn't edited are filled. A GP the model can't
 * place is also marked hq_estimated (with the fields left empty), so it isn't
 * sent to the model again on the next run.
 */

const PRICE_IN = 4.0; // USD per million tokens, for the cost figure only
const PRICE_OUT = 20.0;
const MAX_CHARS = 24_000; // about 6k tokens of source text per GP
const WORKERS = 6;

const Hq = z.object({
  country_code: z.string().describe("ISO 3166-1 alpha-2 code of the firm's HQ country, e.g. US, GB, DE; empty if unknown"),
  city: z.string().describe("HQ city, empty if unknown"),
  state: z.string().describe("For the US, the 2-letter state code; for Canada and Australia, the province or state; else empty"),
  confidence: z.enum(["high", "medium", "low"]),
  evidence: z.string().describe("A few words from the source that support it"),
});

const SYSTEM = `You place private equity and venture capital GPs (fund managers) on a map for an investment \
adviser's CRM, using his meeting notes, the GPs' update emails and the names of files in the GP's folder.
Give the firm's headquarters: where the firm (or, for a pre-firm GP, its founder) is based. Look for statements \
like "based in", office addresses, email signatures, phone country codes, and where meetings took place. Portfolio \
companies, LPs and deal locations are not the HQ. If the sources don't point to a place, leave the fields empty \
and set confidence to low.`;

type Row = { id: number; folder_path: string; edited_fields: string[] | null; hq_city: string | null; hq_state: string | null; hq_country: string | null };
type DocRow = { path: string; file_name: string; ext: string | null; is_internal_note: boolean; onedrive_id: string | null };

let client: Anthropic | null = null;

export async function sourceText(firmId: number): Promise<string> {
  const { data } = await db().from("documents").select("path, file_name, ext, is_internal_note, onedrive_id")
    .eq("firm_id", firmId).is("removed_at", null).order("path");
  const docs = (data ?? []) as DocRow[];
  const parts: string[] = ["Files in the folder:", ...docs.map((d) => `- ${d.file_name}`)];
  for (const d of docs.filter((x) => x.is_internal_note || x.ext === "eml")) {
    if (parts.join("\n").length > MAX_CHARS) break;
    try {
      const buf = await readAll((await openDocument(d.path, d.onedrive_id)).body);
      const text = d.is_internal_note ? parseNote(buf, new Set()).text : (await parseEmail(buf)).text;
      parts.push("", `=== ${d.is_internal_note ? "NOTE" : "EMAIL"}: ${d.path} ===`, text);
    } catch (err) {
      console.error("hq: could not read", d.path, err);
    }
  }
  return parts.join("\n").slice(0, MAX_CHARS);
}

async function estimateOne(f: Row): Promise<{ placed: boolean; cost: number }> {
  client ??= new Anthropic({ apiKey: process.env.GP_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY });
  const text = await sourceText(f.id);
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 1000,
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(Hq) },
    messages: [{ role: "user", content: `GP folder: ${f.folder_path}\n\n${text}` }],
  });
  const cost = (response.usage.input_tokens / 1e6) * PRICE_IN + (response.usage.output_tokens / 1e6) * PRICE_OUT;
  const out = response.parsed_output;
  const cc = out?.country_code?.trim().toUpperCase() ?? "";
  const ok = out && /^[A-Z]{2}$/.test(cc) && out.confidence !== "low";
  const keep = new Set(f.edited_fields ?? []);
  const want: Record<string, string | null> = ok
    ? { hq_city: out.city.trim() || DEFAULT_CITY_BY_COUNTRY[cc] || null, hq_state: out.state.trim() || null, hq_country: countryName(cc), region: regionForCountry(cc) }
    : {};
  const patch: Record<string, unknown> = { hq_estimated: true };
  for (const [k, v] of Object.entries(want)) if (v && !keep.has(k) && !f[k as keyof Row]) patch[k] = v;
  const { error } = await db().from("firms").update(patch).eq("id", f.id).is("region", null);
  if (error) throw new Error(error.message);
  return { placed: Boolean(ok), cost };
}

export async function estimateMissingHq(budgetMs = 700_000): Promise<{ tried: number; placed: number; left: number; costUsd: number; errors: number }> {
  if (!aiConfigured()) throw new Error("GP_ANTHROPIC_API_KEY is not set in Vercel");
  const started = Date.now();
  const { data, error } = await db().from("firms")
    .select("id, folder_path, edited_fields, hq_city, hq_state, hq_country")
    .is("region", null).eq("hq_estimated", false).not("folder_path", "is", null).order("id");
  if (error) throw new Error(error.message);
  const todo = [...((data ?? []) as Row[])];
  const total = todo.length;
  let tried = 0, placed = 0, costUsd = 0, errors = 0;
  const worker = async () => {
    for (let f = todo.shift(); f; f = todo.shift()) {
      if (Date.now() - started > budgetMs) return;
      try {
        const r = await estimateOne(f);
        tried++;
        if (r.placed) placed++;
        costUsd += r.cost;
      } catch (err) {
        errors++;
        console.error("hq: firm", f.id, err);
      }
    }
  };
  await Promise.all(Array.from({ length: WORKERS }, worker));
  return { tried, placed, left: total - tried, costUsd: Math.round(costUsd * 100) / 100, errors };
}
