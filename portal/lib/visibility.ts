/**
 * What clients can see. Everything a client page reads must use these column
 * lists: internal fields (summary_internal, summary_client_draft, size_quote,
 * folder_path, interaction bodies, deals) never leave the server for a client.
 */
export const CLIENT_FIRM_COLUMNS =
  "id, name, gp_type, strategy, sectors, geography, website, linkedin_url, hq_city, hq_state, hq_country, region, hq_estimated, other_offices, summary_client";

/** Columns of the firm_list view (db/migrations/007, 009). Trey chose to show all of
 *  them to clients, coverage facts included. */
export const FIRM_LIST_COLUMNS =
  "id, name, gp_type, strategy, geography, linkedin_url, hq_city, hq_state, hq_country, region, has_folder, has_notes, last_meeting, last_note_meeting, last_calendar_meeting, hq_estimated, hidden_from_clients";

export type FirmListRow = {
  id: number; name: string; gp_type: "PE" | "VC" | "GE" | null; strategy: string | null; geography: string | null;
  linkedin_url: string | null; hq_city: string | null; hq_state: string | null; hq_country: string | null; region: string | null;
  has_folder: boolean; has_notes: boolean; last_meeting: string | null;
  last_note_meeting: string | null; last_calendar_meeting: string | null; hq_estimated: boolean; hidden_from_clients: boolean;
};

export const CLIENT_FUND_COLUMNS =
  "id, firm_id, name, target_size_low_usd_m, target_size_high_usd_m, vintage, status, first_close, final_close";

export const CLIENT_PERSON_COLUMNS = "id, firm_id, name, role, linkedin_url";

// Only update emails are shown, as date and subject. Meeting entries parsed from
// Trey's notes aren't listed; clients open the Word notes file itself instead.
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
  gp_type: "PE" | "VC" | "GE" | null;
  strategy: string | null;
  sectors: string[] | null;
  geography: string | null;
  website: string | null;
  linkedin_url: string | null;
  hq_city: string | null;
  hq_state: string | null;
  hq_country: string | null;
  region: string | null;
  hq_estimated: boolean;
  other_offices: string[] | null;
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
