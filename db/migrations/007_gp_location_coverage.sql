-- HQ location and region per GP, plus a list view with coverage facts worked
-- out live from the files. Safe to run more than once.

alter table firms add column if not exists hq_city text;
alter table firms add column if not exists hq_state text;     -- US state code, e.g. 'TX'
alter table firms add column if not exists hq_country text;   -- country name, e.g. 'United States'
alter table firms add column if not exists region text;       -- 'US' | 'Europe' | 'RoW'
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'firms_region_check') then
    alter table firms add constraint firms_region_check check (region in ('US', 'Europe', 'RoW'));
  end if;
end $$;
create index if not exists firms_region_idx on firms (region);

-- Set by the OneDrive sync (008) when a file is deleted in OneDrive; rows are
-- kept because the access log points at them. Added here too so this file
-- works before or after 008.
alter table documents add column if not exists removed_at timestamptz;

-- One row per GP for the portal's list and filters. has_folder, has_notes and
-- last_meeting come from documents and interactions, so they stay current as
-- the OneDrive sync adds files; nothing has to be stored for them.
--   has_folder    the GP has a folder in PE Prelim DD or VC Prelim DD
--   has_notes     that folder has Trey's Word notes (top-level .docx)
--   last_meeting  latest dated meeting entry in the notes, not in the future
create or replace view firm_list as
select f.id, f.name, f.gp_type, f.is_pre_firm, f.stage, f.strategy, f.sectors, f.geography,
       f.website, f.linkedin_url, f.hidden_from_clients,
       f.hq_city, f.hq_state, f.hq_country, f.region,
       f.folder_path is not null as has_folder,
       exists (select 1 from documents d where d.firm_id = f.id and d.is_internal_note and d.removed_at is null) as has_notes,
       (select max(i.occurred_on) from interactions i
         where i.firm_id = f.id and i.kind = 'meeting' and i.occurred_on <= current_date) as last_meeting
from firms f;

revoke all on firm_list from anon, authenticated;
grant select on firm_list to service_role;
grant select, insert, update, delete on firms to service_role;
notify pgrst, 'reload schema';
