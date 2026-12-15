-- Client portal: lock every table to the server, and extend clients and the
-- access log. Safe to run more than once, before or
-- after 004 (LinkedIn import). Paste into the Supabase SQL editor.

-- 1. Row-level security on every table in public, with no policies: the
--    public (anon) and signed-in (authenticated) API roles can read nothing,
--    tables or views. Only the server, using the service role, reaches the
--    data, and the portal enforces client access itself.
do $$
declare t text;
begin
  for t in select tablename from pg_tables where schemaname = 'public' loop
    execute format('alter table public.%I enable row level security', t);
  end loop;
end $$;
revoke all on all tables in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from anon, authenticated;
-- Tables, views and functions created later start locked too.
alter default privileges in schema public revoke all on tables from anon, authenticated;
alter default privileges in schema public revoke all on sequences from anon, authenticated;
alter default privileges in schema public revoke all on functions from anon, authenticated;

-- 2. Clients
alter table clients add column if not exists allow_nda_download boolean not null default false;
alter table clients add column if not exists created_at timestamptz not null default now();
alter table client_users add column if not exists name text;
alter table client_users add column if not exists created_at timestamptz not null default now();
-- Emails are matched case-insensitively at login.
create unique index if not exists client_users_email_lower_key on client_users (lower(email));

-- 3. Access log: also record admin activity, sign-ins and request details.
alter table access_log alter column client_user_id drop not null;
alter table access_log add column if not exists client_id bigint references clients(id);
alter table access_log add column if not exists actor_email text;
alter table access_log add column if not exists ip text;
alter table access_log add column if not exists user_agent text;
alter table access_log add column if not exists detail text;
create index if not exists access_log_at_idx on access_log (at desc);
create index if not exists access_log_client_idx on access_log (client_id, at desc);

-- 4. Indexes the portal's lists and filters use
create index if not exists funds_firm_idx on funds (firm_id);
create index if not exists people_firm_idx on people (firm_id);
create index if not exists documents_firm_idx on documents (firm_id);
create index if not exists interactions_firm_idx on interactions (firm_id, occurred_on desc);

grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
