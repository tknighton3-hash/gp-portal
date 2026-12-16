import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

/**
 * The AI step for one GP: the same model, prompt and checks as
 * ingest/extract.py. Keep the two in step when either changes.
 */

export const MODEL = "claude-opus-5-5";
// Opus 5.5 pricing, USD per million tokens, for the run log's cost figure only.
const PRICE_IN = 4.0;
const PRICE_OUT = 20.0;

const Person = z.object({
  name: z.string(),
  role: z.string().optional().describe("Title or role at the firm, e.g. Managing Partner"),
  linkedin_url: z.string().optional().describe("Only a URL that appears in the source text"),
  bio: z.string().optional().describe("One or two lines: prior firms, years, background"),
});

const Fund = z.object({
  name: z.string().describe("e.g. 'Fund II' or the fund's full name"),
  target_size_low_usd_m: z.number().optional().describe(
    "Target size in USD millions, only if the text ties it to this exact fund. " +
      "For a range like '$200-250mm' this is the low end; for a single number, that number",
  ),
  target_size_high_usd_m: z.number().optional().describe(
    "High end of the target range in USD millions; same as the low value for a single number",
  ),
  size_quote: z.string().describe(
    "The exact words from the source that state this fund's size, copied verbatim; empty if no size is given",
  ),
  vintage: z.number().int().optional(),
  status: z.enum(["pre-marketing", "raising", "first close", "final close", "closed", "unknown"]).optional(),
  // Required plain strings (empty = unknown) keep the schema under the API's limit on optional fields.
  first_close: z.string().describe("YYYY-MM-DD if stated, else empty"),
  final_close: z.string().describe("YYYY-MM-DD if stated, else empty"),
});

const Deal = z.object({
  project_name: z.string().optional().describe("Code name, e.g. 'Project Zeus'"),
  company: z.string().optional(),
  sector: z.string().optional(),
  ev_usd_m: z.number().optional().describe("Enterprise value in USD millions if stated"),
  status: z.string().optional().describe("e.g. 'under LOI', 'closed', 'raising co-invest'"),
});

const FirmExtraction = z.object({
  firm_name: z.string().describe("The firm's proper name"),
  strategy: z.string().optional().describe("One line, e.g. 'Lower mid-market B2B software buyouts'"),
  sectors: z.array(z.string()),
  geography: z.string().optional(),
  stage: z.enum(["pre-firm", "emerging", "established"]).optional().describe(
    "pre-firm: independent sponsor or spin-out with no fund yet; emerging: Fund I-III; established: beyond",
  ),
  website: z.string().optional().describe("Only a URL that appears in the source text"),
  people: z.array(Person),
  funds: z.array(Fund),
  deals: z.array(Deal),
  summary_internal: z.string().describe(
    "3-5 sentences for Trey: who they are, track record, his view, open follow-ups",
  ),
  summary_client_draft: z.string().describe(
    "2-4 neutral sentences suitable for paying clients: who they are, strategy, what they are raising. " +
      "No personal opinions, no gossip, nothing about how Trey met them.",
  ),
});

export type Extraction = z.infer<typeof FirmExtraction>;
export type ExtractedFund = Omit<z.infer<typeof Fund>, "first_close" | "final_close" | "size_quote"> & {
  first_close: string | null;
  final_close: string | null;
  size_quote: string | null;
};

const SYSTEM = `You extract structured CRM records about private equity and venture capital GPs (fund managers) \
from an investment adviser's own meeting notes and the update emails GPs sent him.

Rules:
- Use only facts stated in the source text. Leave a field empty rather than guess.
- Copy URLs exactly as they appear. Never construct a LinkedIn or website URL.
- Notes are informal shorthand (e.g. "$15mm rev", "indy sponsor", "FKA"). Interpret them, but do not invent numbers.
- A fund size must be stated for that specific fund. Do not carry a number over from another fund, \
a prior firm, a hard cap, a company's revenue or funding, or an equity check. Quote the words in size_quote.
- For a size range, fill both the low and the high value; never average or pick one end.
- When sources disagree, prefer the most recent dated source.
- The client summary will be shown to the adviser's paying clients: keep it factual and neutral.`;

export type FirmInput = {
  folderPath: string;
  gpType: string | null;
  isPreFirm: boolean;
  texts: { path: string; kind: "note" | "email"; text: string }[];
  otherFiles: string[];
};

export function buildPrompt(f: FirmInput): string {
  const parts = [
    `GP folder: ${f.folderPath}`,
    `Type: ${f.gpType}` + (f.isPreFirm ? " (folder named after a person; may be pre-firm)" : ""),
    "",
    "Other files in the folder (names only, contents not included):",
    ...(f.otherFiles.length ? f.otherFiles.map((n) => `- ${n}`) : ["- none"]),
  ];
  // Notes first, then emails, each by path (scan.py: order by kind desc, path).
  const texts = [...f.texts].sort((a, b) =>
    a.kind === b.kind ? (a.path < b.path ? -1 : a.path > b.path ? 1 : 0) : a.kind === "note" ? -1 : 1,
  );
  for (const t of texts) parts.push("", `=== ${t.kind.toUpperCase()}: ${t.path} ===`, t.text);
  return parts.join("\n");
}

let client: Anthropic | null = null;

export function aiConfigured(): boolean {
  return Boolean(process.env.GP_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY);
}

export async function extractFirm(f: FirmInput): Promise<{
  data: Omit<Extraction, "funds"> & { funds: ExtractedFund[] };
  costUsd: number;
}> {
  client ??= new Anthropic({ apiKey: process.env.GP_ANTHROPIC_API_KEY || process.env.ANTHROPIC_API_KEY });
  const prompt = buildPrompt(f);
  const response = await client.beta.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: SYSTEM,
    output_config: { effort: "low", format: betaZodOutputFormat(FirmExtraction) },
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    messages: [{ role: "user", content: prompt }],
  });
  if (response.stop_reason === "refusal") {
    throw new Error(`refused: ${response.stop_details?.category ?? "unknown"}`);
  }
  if (response.stop_reason === "max_tokens") throw new Error("output cut off at max_tokens");
  const parsed = response.parsed_output;
  if (!parsed) throw new Error("no structured output");
  const costUsd = (response.usage.input_tokens / 1e6) * PRICE_IN + (response.usage.output_tokens / 1e6) * PRICE_OUT;

  // Drop any fund size whose supporting quote is not in the source text verbatim.
  const flat = prompt.split(/\s+/).join(" ").toLowerCase();
  const dateOk = (v: string | undefined | null) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null);
  const funds: ExtractedFund[] = parsed.funds.map((fund) => {
    const out: ExtractedFund = { ...fund, first_close: dateOk(fund.first_close), final_close: dateOk(fund.final_close) };
    const quote = (fund.size_quote || "").split(/\s+/).filter(Boolean).join(" ").toLowerCase();
    const hasSize = fund.target_size_low_usd_m != null || fund.target_size_high_usd_m != null;
    if (hasSize && (!quote || !flat.includes(quote))) {
      out.target_size_low_usd_m = undefined;
      out.target_size_high_usd_m = undefined;
      out.size_quote = null;
    } else if (hasSize) {
      out.target_size_low_usd_m = fund.target_size_low_usd_m || fund.target_size_high_usd_m;
      out.target_size_high_usd_m = fund.target_size_high_usd_m || fund.target_size_low_usd_m;
    } else {
      out.size_quote = fund.size_quote || null;
    }
    return out;
  });
  return { data: { ...parsed, funds }, costUsd };
}
