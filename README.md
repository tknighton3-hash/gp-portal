# GP portal

A CRM for tracking PE and VC GPs, with a read-only portal for paying clients.
OneDrive stays the source of truth for files. This project reads the
`PE Prelim DD` and `VC Prelim DD` folders and builds structured records from them.

## Layout

- `db/schema.sql`: Postgres schema for firms, people, funds, deals, documents,
  interactions, clients and the access log.
- `ingest/scan.py`: phase 1 read-only scan (no AI). It builds a SQLite snapshot of
  firms, documents (with NDA flags), LinkedIn profiles, dated meetings and saved
  update emails.

- `ingest/extract.py`: AI step. Sends each GP's notes and emails to Claude and
  stores structured firms, people, funds, deals and two summaries (internal, and a
  client draft that Trey approves before clients see it).
- `ingest/linkedin.py`: imports `Connections.csv` from LinkedIn's official data
  export (it never visits linkedin.com). Matches each connection to a person by
  profile URL, then by name + company, then to a firm by company, and adds
  GP-like connections it can't match as LinkedIn-only firms (hidden from clients).
- `portal/`: the client portal and admin screens (Next.js, hosted on Vercel).
  See `portal/README.md` for access rules and setup.
- `ingest/load.py`: pushes the snapshot into Supabase. Re-runs update in place and
  never overwrite fields Trey sets by hand.

## Phase 1 pipeline

```sh
pip install -r requirements.txt
python3 ingest/scan.py "<path to OneDrive-GPE>" gp.sqlite   # read-only, stdlib only
python3 ingest/extract.py gp.sqlite --limit 50              # sample + cost estimate
python3 ingest/extract.py gp.sqlite                         # all firms (resumable)
python3 ingest/load.py gp.sqlite                            # into Supabase
python3 ingest/linkedin.py Connections.csv --dry-run --report linkedin_report.csv
python3 ingest/linkedin.py Connections.csv                  # after load.py, each time
```

## Coverage

The `firm_coverage` view (migration 004) gives each GP a `coverage` value:
`full` (folder with notes or meetings and materials), `notes_only`,
`materials_only`, `folder_empty`, or `linkedin_only` (a LinkedIn connection only:
not met, no materials). It also counts notes, materials, emails, meetings and
LinkedIn connections per firm.

Environment variables: `ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
Files in OneDrive are never modified.

## Keeping it current

After the first load, the portal syncs itself from OneDrive every hour (see
`portal/README.md`, "Hourly OneDrive sync"). The scripts above are only needed for a
full rebuild.

## Access rules

- Files inside any folder with "NDA" in its name (below the GP folder) are restricted to NDA-covered clients.
- Word notes at the top of a GP folder are internal and never shown to clients.
