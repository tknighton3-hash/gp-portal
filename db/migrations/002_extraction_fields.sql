-- Run this once if you created the tables from the first version of schema.sql.
-- Safe to run more than once.
alter table firms add column if not exists sectors text[];
alter table firms add column if not exists stage text;
alter table firms add column if not exists summary_client_draft text;
alter table interactions add column if not exists source_path text;

alter table people drop constraint if exists people_linkedin_url_key;
alter table people drop constraint if exists people_firm_id_linkedin_url_key;
alter table people add constraint people_firm_id_linkedin_url_key unique (firm_id, linkedin_url);

alter table funds drop constraint if exists funds_firm_id_name_key;
alter table funds add constraint funds_firm_id_name_key unique (firm_id, name);

alter table deals drop constraint if exists deals_firm_id_project_name_company_key;
alter table deals add constraint deals_firm_id_project_name_company_key unique (firm_id, project_name, company);
