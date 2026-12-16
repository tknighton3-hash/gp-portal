-- Hourly OneDrive sync (portal/app/api/cron/sync). Safe to run more than once.
-- Paste into the Supabase SQL editor before deploying the portal version that uses it.

-- 1. Documents and firms remember their OneDrive item, so renames and moves keep
--    the same row (and its access-log history). Files deleted in OneDrive are
--    marked removed instead of deleted, because the access log points at them.
alter table documents add column if not exists onedrive_id text;
alter table documents add column if not exists removed_at timestamptz;
alter table documents add column if not exists synced_at timestamptz;
create unique index if not exists documents_onedrive_id_key on documents (onedrive_id);
alter table firms add column if not exists onedrive_id text;
create unique index if not exists firms_onedrive_id_key on firms (onedrive_id);
-- When the AI last rewrote the client summary draft, so the admin can show
-- "new draft since you approved".
alter table firms add column if not exists summary_draft_updated_at timestamptz;
alter table firms add column if not exists synced_at timestamptz;

-- 2. Sync state
-- Every folder in the OneDrive, by id: Microsoft's change feed gives parents by
-- id only, so paths are rebuilt from this table.
create table if not exists onedrive_folders (
  id         text primary key,
  parent_id  text,
  name       text not null
);
-- Files whose parent folder had not arrived yet; retried on the next run.
create table if not exists sync_pending_items (
  id         text primary key,
  item       jsonb not null,
  added_at   timestamptz not null default now()
);
create table if not exists sync_state (
  id                    int primary key default 1 check (id = 1),
  delta_link            text,          -- where the next run resumes the change feed
  next_link             text,          -- mid-way through a page sequence
  bootstrap_started_at  timestamptz,   -- set while the first full pass is running
  bootstrapped_at       timestamptz,
  lock_until            timestamptz,
  lock_owner            text
);
insert into sync_state (id) values (1) on conflict do nothing;
-- Firms whose notes or emails changed and need the AI step again.
create table if not exists sync_queue (
  firm_id    bigint primary key references firms(id) on delete cascade,
  reason     text,
  queued_at  timestamptz not null default now(),
  attempts   int not null default 0,
  last_error text
);
create table if not exists sync_runs (
  id              bigserial primary key,
  started_at      timestamptz not null default now(),
  finished_at     timestamptz,
  trigger         text,              -- 'cron' | 'admin'
  status          text not null default 'running',  -- running | ok | partial | error | skipped
  items_seen      int not null default 0,
  firms_added     int not null default 0,
  docs_added      int not null default 0,
  docs_updated    int not null default 0,
  docs_removed    int not null default 0,
  firms_refreshed int not null default 0,
  queue_left      int not null default 0,
  ai_cost_usd     numeric not null default 0,
  error           text,
  detail          jsonb
);
create index if not exists sync_runs_started_idx on sync_runs (started_at desc);

-- 3. One run at a time. Returns true if this caller got the lock.
create or replace function sync_try_lock(owner text, seconds int) returns boolean
language plpgsql security definer set search_path = public as $$
declare got int;
begin
  update sync_state set lock_until = now() + make_interval(secs => seconds), lock_owner = owner
   where id = 1 and (lock_until is null or lock_until < now() or lock_owner = owner);
  get diagnostics got = row_count;
  return got > 0;
end $$;

create or replace function sync_unlock(owner text) returns void
language sql security definer set search_path = public as $$
  update sync_state set lock_until = null, lock_owner = null where id = 1 and lock_owner = owner;
$$;

-- 4. A folder was renamed or moved: rewrite every stored path under it.
create or replace function sync_rename_prefix(old_prefix text, new_prefix text) returns void
language plpgsql security definer set search_path = public as $$
begin
  update documents set path = new_prefix || substr(path, length(old_prefix) + 1)
   where left(path, length(old_prefix) + 1) = old_prefix || '/';
  update interactions set source_path = new_prefix || substr(source_path, length(old_prefix) + 1)
   where left(source_path, length(old_prefix) + 1) = old_prefix || '/';
  update firms set folder_path = new_prefix || substr(folder_path, length(old_prefix) + 1)
   where folder_path = old_prefix or left(folder_path, length(old_prefix) + 1) = old_prefix || '/';
end $$;

-- 5. Coverage ignores removed files.
create or replace view firm_coverage as
with d as (
  select firm_id,
         count(*) filter (where is_internal_note)                                   as n_notes,
         count(*) filter (where not is_internal_note and coalesce(ext, '') <> 'eml') as n_materials,
         count(*) filter (where ext = 'eml')                                        as n_emails
  from documents where removed_at is null group by firm_id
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

-- 6. Server only, like every other table.
alter table onedrive_folders enable row level security;
alter table sync_pending_items enable row level security;
alter table sync_state enable row level security;
alter table sync_queue enable row level security;
alter table sync_runs enable row level security;
revoke all on onedrive_folders, sync_pending_items, sync_state, sync_queue, sync_runs, firm_coverage from anon, authenticated;
revoke all on function sync_try_lock(text, int), sync_unlock(text), sync_rename_prefix(text, text) from public, anon, authenticated;
grant select, insert, update, delete on onedrive_folders, sync_pending_items, sync_state, sync_queue, sync_runs to service_role;
grant select on firm_coverage to service_role;
grant usage, select on all sequences in schema public to service_role;
grant execute on function sync_try_lock(text, int), sync_unlock(text), sync_rename_prefix(text, text) to service_role;
notify pgrst, 'reload schema';
