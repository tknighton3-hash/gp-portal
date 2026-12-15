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

## Run the phase 1 scan

```sh
python3 ingest/scan.py "<path to OneDrive-GPE>" gp.sqlite
```

Only the Python standard library is used. Files are never modified.

## Access rules

- Files inside a GP's `NDA` folder are restricted to NDA-covered clients.
- Word notes at the top of a GP folder are internal and never shown to clients.
