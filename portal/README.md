# Client portal

Read-only Next.js portal for clients, plus admin screens for Trey. It reads the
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

## Setup

1. **Database:** run `db/migrations/005_portal_access.sql` in the Supabase SQL editor.
2. **Supabase Auth** (Authentication in the Supabase dashboard):
   - Sign In / Providers → Email: on. Turn **off** "Allow new users to sign up".
   - Emails → Templates → Magic Link: include the code, for example
     `<p>Your sign-in code is <strong>{{ .Token }}</strong></p>`.
   - Emails → SMTP: add your own sender (Supabase's built-in sender is limited to a
     few emails an hour and is meant for testing).
   - URL Configuration: set Site URL to the portal's address.
3. **Microsoft 365** (read-only OneDrive access): in Entra admin center → App
   registrations → New registration ("GP Portal"). Under API permissions add Microsoft
   Graph → Application permissions → `Files.Read.All`, then Grant admin consent. Under
   Certificates & secrets create a client secret.
4. **Vercel:** import the GitHub repo, set Root Directory to `portal`, add the
   environment variables below, deploy, then add your domain.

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
| `ONEDRIVE_BASE_PATH` | Folder holding `PE Prelim DD` and `VC Prelim DD`, relative to the OneDrive root; empty if they're at the top |

For local development only, `DOCUMENTS_LOCAL_ROOT` reads files from a folder on disk.

## Develop

```sh
npm install
npm run dev        # http://localhost:3000
npm run build && npx tsc --noEmit && npm run lint
```
