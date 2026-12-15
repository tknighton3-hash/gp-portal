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
```

Environment variables: `ANTHROPIC_API_KEY`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`.
Files in OneDrive are never modified.

## Access rules

- Files inside a GP's `NDA` folder are restricted to NDA-covered clients.
- Word notes at the top of a GP folder are internal and never shown to clients.
