-- LinkedIn connections (from LinkedIn's official data export, Connections.csv)
-- and a coverage flag per GP. Safe to run more than once.

-- GPs found only through LinkedIn have no OneDrive folder, and their PE/VC type
-- may be unknown, so these two columns become optional. Folder firms keep both.
alter table firms alter column folder_path drop not null;
alter table firms alter column gp_type drop not null;
alter table firms add column if not exists source text not null default 'folder';  -- 'folder' | 'linkedin'
alter table firms add column if not exists name_key text;                           -- normalized name, for matching
-- Set only on LinkedIn-only firms, so the importer can upsert them by name.
create unique index if not exists firms_name_key_key on firms (name_key);

create table if not exists linkedin_connections (
  id            bigserial primary key,
  profile_url   text not null unique,          -- normalized: https://www.linkedin.com/in/<slug>
  first_name    text,
  last_name     text,
  email         text,                          -- only when the connection shares it
  company       text,
  position      text,
  connected_on  date,
  person_id     bigint references people(id) on delete set null,
  firm_id       bigint references firms(id) on delete set null,
  match_method  text,     -- 'url' | 'name_company' | 'company' | 'company_fuzzy' | 'new_firm' | null (not a GP)
  gp_class      text,     -- 'PE' | 'VC' | 'other_gp' | 'not_gp' | null (not classified)
  imported_at   timestamptz not null default now()
);
create index if not exists linkedin_connections_firm_idx on linkedin_connections (firm_id);

-- Coverage per GP, computed live from documents, interactions and connections.
--   full            folder with Trey's notes and substantive materials (decks, PDFs, models)
--   notes_only      folder with notes or meetings but no materials
--   materials_only  folder with materials or emails but no notes
--   folder_empty    folder with nothing in it
--   linkedin_only   no folder: a LinkedIn connection only, not met, no materials
create or replace view firm_coverage as
with d as (
  select firm_id,
         count(*) filter (where is_internal_note)                                   as n_notes,
         count(*) filter (where not is_internal_note and coalesce(ext, '') <> 'eml') as n_materials,
         count(*) filter (where ext = 'eml')                                        as n_emails
  from documents group by firm_id
), i as (
  select firm_id,
         count(*) filter (where kind = 'meeting') as n_meetings,
         max(occurred_on) filter (where kind = 'meeting') as last_meeting
  from interactions group by firm_id
), l as (
  select firm_id, count(*) as n_connections, min(connected_on) as first_connected
  from linkedin_connections where firm_id is not null group by firm_id
)
select f.id as firm_id, f.name, f.gp_type, f.source,
       f.folder_path is not null                        as has_folder,
       coalesce(d.n_notes, 0)      as n_notes,
       coalesce(d.n_materials, 0)  as n_materials,
       coalesce(d.n_emails, 0)     as n_emails,
       coalesce(i.n_meetings, 0)   as n_meetings,
       i.last_meeting,
       coalesce(l.n_connections, 0) as n_linkedin_connections,
       l.first_connected,
       case
         when f.folder_path is null then 'linkedin_only'
         when coalesce(d.n_notes, 0) + coalesce(i.n_meetings, 0) > 0 and coalesce(d.n_materials, 0) > 0 then 'full'
         when coalesce(d.n_notes, 0) + coalesce(i.n_meetings, 0) > 0 then 'notes_only'
         when coalesce(d.n_materials, 0) + coalesce(d.n_emails, 0) > 0 then 'materials_only'
         else 'folder_empty'
       end as coverage
from firms f
left join d on d.firm_id = f.id
left join i on i.firm_id = f.id
left join l on l.firm_id = f.id;

-- Connections are personal data: only the service role (Trey's tools) can read them.
alter table linkedin_connections enable row level security;
revoke all on linkedin_connections from anon, authenticated;
revoke all on firm_coverage from anon, authenticated;
grant select, insert, update, delete on linkedin_connections to service_role;
grant usage, select on all sequences in schema public to service_role;
grant select on firm_coverage to service_role;
notify pgrst, 'reload schema';
