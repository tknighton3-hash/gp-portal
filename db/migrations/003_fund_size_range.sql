-- Fund sizes become a low/high range with the source quote. Safe to run more than once.
alter table funds add column if not exists target_size_low_usd_m numeric;
alter table funds add column if not exists target_size_high_usd_m numeric;
alter table funds add column if not exists size_quote text;
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'funds' and column_name = 'target_size_usd_m') then
    update funds set target_size_low_usd_m = coalesce(target_size_low_usd_m, target_size_usd_m),
                     target_size_high_usd_m = coalesce(target_size_high_usd_m, target_size_usd_m);
    alter table funds drop column target_size_usd_m;
  end if;
end $$;

-- The loader uses the service role; give it access to the portal tables.
grant usage on schema public to service_role;
grant select, insert, update, delete on all tables in schema public to service_role;
grant usage, select on all sequences in schema public to service_role;
notify pgrst, 'reload schema';
