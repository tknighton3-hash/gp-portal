-- GPE meetings from the Outlook calendar (portal/lib/calendar). Safe to run more than once.
-- Paste into the Supabase SQL editor before deploying the portal version that uses it.

-- Extra email domains per GP, for matching calendar attendees when the website
-- domain is missing or different. Editable in the admin.
alter table firms add column if not exists email_domains text[];

-- HQ fields that were estimated (from notes, materials or general knowledge)
-- rather than stated. Saving the GP in the admin clears it.
alter table firms add column if not exists hq_estimated boolean not null default false;

-- Where a firm's LinkedIn link came from: 'notes' (a company link in GPE's notes
-- or emails), 'web' (found through a public web search; worth checking) or 'admin'.
alter table firms add column if not exists linkedin_source text;
update firms set linkedin_source = 'notes' where linkedin_url is not null and linkedin_source is null;

-- One row per calendar meeting matched to a GP. Only dates, domains and the
-- matched GPs are kept: no subjects, bodies or attendee names. Meetings that
-- match no GP, and any meeting with an excluded LP or client, are never stored.
create table if not exists calendar_meetings (
  event_id      text primary key,          -- Graph iCalUId + start, so a recurring series gives one row per occurrence
  occurred_on   date not null,              -- in the calendar's own time zone
  organizer_domain text,
  domains       text[] not null default '{}',  -- outside attendee domains
  n_external    int not null default 0,
  firm_ids      bigint[] not null default '{}',
  synced_at     timestamptz not null default now()
);
create index if not exists calendar_meetings_on_idx on calendar_meetings (occurred_on desc);
create index if not exists calendar_meetings_firms_idx on calendar_meetings using gin (firm_ids);

create table if not exists calendar_state (
  id            int primary key default 1 check (id = 1),
  backfilled_at timestamptz,
  last_run_at   timestamptz,
  last_error    text,
  events_seen   int
);
insert into calendar_state (id) values (1) on conflict do nothing;

-- LPs and clients whose meetings must never be read into the portal. Each entry is
-- either an email domain ("barrelrate.com", which also covers its subdomains) or a
-- word ("galini") that blocks any attendee domain containing it. A meeting with
-- anyone matching an entry is skipped entirely, even if a GP was also there.
-- Editable under Admin > Sync.
create table if not exists calendar_exclusions (
  pattern    text primary key check (pattern = lower(btrim(pattern)) and length(pattern) >= 3),
  label      text,
  created_at timestamptz not null default now()
);
insert into calendar_exclusions (pattern, label) values
  ('moorecap.com', 'Moore (LP client)'),
  ('galini', 'Galini (LP client)'),
  ('barrelrate.com', 'Barrel Rate (LP client)'),
  ('spheres.io', 'Spheres (LP client)'),
  ('lcvero.com', 'LC Vero (LP client)')
on conflict do nothing;

alter table calendar_meetings enable row level security;
alter table calendar_exclusions enable row level security;
alter table calendar_state enable row level security;
revoke all on calendar_meetings, calendar_state, calendar_exclusions from anon, authenticated;
grant select, insert, update, delete on calendar_meetings, calendar_state, calendar_exclusions to service_role;

-- Last GPE meeting = the later of the Word-note meeting lines and the calendar.
-- New columns go at the end so "create or replace" keeps the existing ones.
create or replace view firm_list as
with n as (
  select firm_id, max(occurred_on) as d from interactions
   where kind = 'meeting' and occurred_on <= current_date group by firm_id
), c as (
  select u.firm_id, max(m.occurred_on) as d
    from calendar_meetings m cross join unnest(m.firm_ids) as u(firm_id)
   where m.occurred_on <= current_date group by u.firm_id
)
select f.id, f.name, f.gp_type, f.is_pre_firm, f.stage, f.strategy, f.sectors, f.geography,
       f.website, f.linkedin_url, f.hidden_from_clients,
       f.hq_city, f.hq_state, f.hq_country, f.region,
       f.folder_path is not null as has_folder,
       exists (select 1 from documents d where d.firm_id = f.id and d.is_internal_note and d.removed_at is null) as has_notes,
       greatest(n.d, c.d) as last_meeting,
       n.d as last_note_meeting,
       c.d as last_calendar_meeting,
       f.hq_estimated
from firms f
left join n on n.firm_id = f.id
left join c on c.firm_id = f.id;

revoke all on firm_list from anon, authenticated;
grant select on firm_list to service_role;
notify pgrst, 'reload schema';
