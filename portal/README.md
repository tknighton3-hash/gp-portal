# Client portal

Read-only Next.js portal for clients, plus admin screens for Trey, hosted on
Vercel Pro under its own domain. It reads the
Supabase data that `ingest/` loads and streams documents from OneDrive on demand.

## How access works

- **No public sign-up.** Clients sign in with a one-time email code, and a code is
  only sent to emails Trey has added under Admin → Clients. Every page and file
  request re-checks that the user's client is still active, so switching a client
  off cuts access on the next click.
- **Server-only data.** All reads use the Supabase service role on the server. The
  service key, Supabase anon key and Microsoft secret are never sent to the browser.
  Migration `005_portal_access.sql` turns on row-level security with no policies and
  revokes the public API roles, so the Supabase API returns nothing without the
  service key.
- **Client-safe fields only.** Client pages read the column lists in
  `lib/visibility.ts`. Internal summaries, AI drafts, size quotes, folder paths,
  meeting notes, deals, Trey's Word notes and saved emails (.eml) never reach a client.
  Forwarded or replied-to email subjects are left out of the update feed.
  A firm's summary shows only after Trey approves it.
- **Documents.** Files outside `NDA` folders: any active client can view or download.
  Files inside `NDA` folders: only NDA-covered clients, PDF only, watermarked on every
  page with the client's name, email and time; downloads are off unless turned on for
  that client. `lib/data/documents.ts` is the one place that decides access.
- **Audit log.** Sign-ins, refused sign-ins, GP page views, document views and
  downloads, refused document requests and admin changes go to `access_log`, written
  before any file bytes are sent. Admin → Access log shows it.
- **Map.** GP locations are worked out on the server from each firm's geography text
  against a bundled city list (`lib/geo`), so no outside map or geocoding service sees
  the data.

## Hourly OneDrive sync

`app/api/cron/sync` runs every hour at :07 (`vercel.json`) and `lib/sync/` does the work:

- It reads Microsoft's change feed for the OneDrive, so each run only sees what changed.
  The first run walks the whole drive once (it may take a couple of runs) and matches
  files to the existing records.
- New GP folders in `PE Prelim DD` / `VC Prelim DD` become firms; new, changed, renamed
  and moved files update `documents` (same row, so the access log stays linked).
  Files deleted in OneDrive get `removed_at` and disappear from the portal.
- A file is NDA if any folder between the GP folder and the file has the word "NDA" in
  its name (`NDA`, `Dataroom (NDA)`, `NDA-Clyde`). `ingest/scan.py` uses the same rule.
- When a GP's Word notes or saved emails change, that firm goes into `sync_queue`. The
  run re-reads its meetings, update emails and LinkedIn links and re-runs the AI step
  for that firm only (about 5¢ each, at most `SYNC_MAX_AI_FIRMS` per run, default 15).
  Fields in `edited_fields`, people marked `manual`, the approved `summary_client` and
  `hidden_from_clients` are never changed. A new AI draft for an approved GP shows under
  Admin → GP summaries → "New draft since approval".
- Admin → OneDrive sync lists recent runs, what's waiting, and has a "Sync now" button.

Needs migration `db/migrations/008_onedrive_sync.sql` and the `CRON_SECRET` and
`GP_ANTHROPIC_API_KEY` environment variables.

## Setup

The portal runs on its own domain, bought through Vercel with DNS managed in
Vercel, so nothing on the company domain (and its Microsoft 365 email records)
is touched. The same domain sends the sign-in emails through Resend.

1. **Database:** run `db/migrations/005_portal_access.sql` in the Supabase SQL
   editor. (Done 15 Dec 2026.)
2. **Vercel Pro:** sign up at vercel.com with GitHub, choose Pro, and import
   `gp-portal` with Root Directory set to `portal`. Add the environment variables
   below (the Microsoft ones can be added later), then deploy.
3. **Portal domain:** in Vercel, Domains → Buy a domain (for example
   `gpeadvisoryportal.com`), then add it to the project under Settings → Domains.
   Vercel manages its DNS.
4. **Email sender (Resend, free plan):** in Resend, Domains → Add Domain → the
   portal domain. Add the DNS records Resend shows in Vercel (Domains → the
   domain → DNS Records), then Verify. Create an API key with sending access.
5. **Supabase Auth** (Authentication in the Supabase dashboard):
   - Sign In / Providers: Email on; **Allow new users to sign up** off.
   - Emails → Templates → Magic Link: subject `Your sign-in code`, body
     `<p>Your sign-in code is <strong>{{ .Token }}</strong></p>`.
   - Emails → SMTP Settings: custom SMTP on; sender `portal@<portal domain>`;
     host `smtp.resend.com`, port `465`, username `resend`, password = the Resend
     API key.
   - URL Configuration: Site URL `https://<portal domain>`; add
     `https://<portal domain>/auth/callback` to Redirect URLs.
6. **Microsoft 365** (read-only OneDrive access): in Entra admin center → App
   registrations → New registration ("GP Portal"). Under API permissions add
   Microsoft Graph → Application permissions → `Files.Read.All`, then Grant admin
   consent. Under Certificates & secrets create a client secret. Put the IDs and
   secret in Vercel's environment variables and redeploy.

Secrets (Supabase service key, Resend key, Microsoft secret) go only into Vercel
or Supabase settings, never into the repo or a chat.

## Environment variables

| Name | What |
| --- | --- |
| `SUPABASE_URL` | Project URL |
| `SUPABASE_ANON_KEY` | Anon (publishable) key, used server-side for sign-in only |
| `SUPABASE_SERVICE_ROLE_KEY` | Service role key (secret) |
| `ADMIN_EMAILS` | Comma-separated emails that get the admin screens |
| `PORTAL_NAME` | Name in the header and on the sign-in page |
| `MS_TENANT_ID`, `MS_CLIENT_ID`, `MS_CLIENT_SECRET` | From the Microsoft app registration |
| `MS_DRIVE_USER` | Sign-in email of the OneDrive that holds the GP folders (or `MS_DRIVE_ID`) |
| `CRON_SECRET` | Random string (letters and numbers, 32+ characters). Vercel sends it to the hourly sync; other callers are refused |
| `GP_ANTHROPIC_API_KEY` | Anthropic API key for the sync's AI step |
| `SYNC_MAX_AI_FIRMS` | Optional: most GPs the AI step re-reads per hourly run (default 15) |
| `ONEDRIVE_BASE_PATH` | Folder holding `PE Prelim DD` and `VC Prelim DD`, relative to the OneDrive root; empty if they're at the top |

For local development only, `DOCUMENTS_LOCAL_ROOT` reads files from a folder on disk.

## Develop

```sh
npm install
npm run dev        # http://localhost:3000
npm run build && npx tsc --noEmit && npm run lint
```
