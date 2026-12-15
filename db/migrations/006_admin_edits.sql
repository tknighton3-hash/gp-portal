-- Admin edits: LinkedIn links, team members and GP fields Trey changes by hand. Safe to run more than once.
-- Run this before deploying the portal version that uses it.

-- Company LinkedIn page for a GP, set by hand in the admin.
alter table firms add column if not exists linkedin_url text;

-- People Trey adds or edits by hand are kept when ingest/load.py re-loads a firm
-- (it only replaces people with manual = false). Hidden people stay in the table,
-- so a re-load doesn't bring them back, but clients don't see them.
alter table people add column if not exists manual boolean not null default false;
alter table people add column if not exists hidden_from_clients boolean not null default false;

notify pgrst, 'reload schema';

-- Firm fields Trey edits in the admin are listed here, and ingest/load.py leaves
-- those fields alone on later re-loads.
alter table firms add column if not exists edited_fields text[] not null default '{}';
notify pgrst, 'reload schema';
