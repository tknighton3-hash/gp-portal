/**
 * What clients can see. Everything a client page reads must use these column
 * lists: internal fields (summary_internal, summary_client_draft, size_quote,
 * folder_path, interaction bodies, deals) never leave the server for a client.
 */
export const CLIENT_FIRM_COLUMNS =
  "id, name, gp_type, is_pre_firm, strategy, sectors, stage, geography, website, linkedin_url, summary_client";

export const CLIENT_FUND_COLUMNS =
  "id, firm_id, name, target_size_low_usd_m, target_size_high_usd_m, vintage, status, first_close, final_close";

export const CLIENT_PERSON_COLUMNS = "id, firm_id, name, role, linkedin_url";

// Only update emails are shown, as date and subject. Meeting entries come from
// Trey's own notes and stay internal.
export const CLIENT_UPDATE_COLUMNS = "id, firm_id, occurred_on, title";

export const CLIENT_DOCUMENT_COLUMNS = "id, firm_id, file_name, ext, size_bytes, modified_at, is_nda";

/** Signed NDAs and confidentiality agreements between Trey and a GP are legal
 *  paperwork, not research, so clients never see them wherever they're filed. */
export const CLIENT_HIDDEN_FILE_NAME = /(^|[^a-z])nda([^a-z]|$)|non[- ]?disclosure|confidentiality agreement/i;

/** File types clients never see: saved emails contain Trey's correspondence. */
export const CLIENT_HIDDEN_EXTS = ["eml", "msg"];

/** Update emails whose subject shows Trey forwarded or replied to them are his
 *  own correspondence (often deal or NDA detail), so clients don't see them.
 *  Used as PostgREST "not ilike" filters on interactions.title. */
export const CLIENT_HIDDEN_UPDATE_PREFIXES = ["fwd:%", "fw:%", "wg:%", "re:%", "aw:%", "tr:%", "sv:%"];

export const RAISING_STATUSES = ["raising", "pre-marketing", "first close"];

export type ClientFirm = {
  id: number;
  name: string;
  gp_type: "PE" | "VC" | null;
  is_pre_firm: boolean;
  strategy: string | null;
  sectors: string[] | null;
  stage: string | null;
  geography: string | null;
  website: string | null;
  linkedin_url: string | null;
  summary_client: string | null;
};

export type ClientFund = {
  id: number;
  firm_id: number;
  name: string;
  target_size_low_usd_m: number | null;
  target_size_high_usd_m: number | null;
  vintage: number | null;
  status: string | null;
  first_close: string | null;
  final_close: string | null;
};

export type ClientDocument = {
  id: number;
  firm_id: number;
  file_name: string;
  ext: string | null;
  size_bytes: number | null;
  modified_at: string | null;
  is_nda: boolean;
};
