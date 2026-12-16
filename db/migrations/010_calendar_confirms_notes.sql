-- The Outlook calendar confirms meeting dates. When the latest dated line in a GP's
-- Word notes has a calendar meeting with that GP within 7 days of it, the calendar's
-- date is used instead (the nearest one). Note dates with no calendar meeting nearby
-- (an in-person meeting that wasn't on the calendar) still count as written.
-- Last GPE meeting = the later of that confirmed note date and the latest calendar meeting.
-- Same columns as before, so "create or replace" works. Safe to run more than once.
create or replace view firm_list as
with n as (
  select firm_id, max(occurred_on) as d from interactions
   where kind = 'meeting' and occurred_on <= current_date group by firm_id
), cm as (
  select u.firm_id, m.occurred_on as d
    from calendar_meetings m cross join unnest(m.firm_ids) as u(firm_id)
   where m.occurred_on <= current_date
), c as (
  select firm_id, max(d) as d from cm group by firm_id
), nc as (
  select distinct on (n.firm_id) n.firm_id, cm.d
    from n join cm on cm.firm_id = n.firm_id and abs(cm.d - n.d) <= 7
   order by n.firm_id, abs(cm.d - n.d), cm.d desc
)
select f.id, f.name, f.gp_type, f.is_pre_firm, f.stage, f.strategy, f.sectors, f.geography,
       f.website, f.linkedin_url, f.hidden_from_clients,
       f.hq_city, f.hq_state, f.hq_country, f.region,
       f.folder_path is not null as has_folder,
       exists (select 1 from documents d where d.firm_id = f.id and d.is_internal_note and d.removed_at is null) as has_notes,
       greatest(coalesce(nc.d, n.d), c.d) as last_meeting,
       coalesce(nc.d, n.d) as last_note_meeting,
       c.d as last_calendar_meeting,
       f.hq_estimated
from firms f
left join n on n.firm_id = f.id
left join nc on nc.firm_id = f.id
left join c on c.firm_id = f.id;

revoke all on firm_list from anon, authenticated;
grant select on firm_list to service_role;
notify pgrst, 'reload schema';
