-- GP portal schema (Postgres). OneDrive is the source of truth for files;
-- this database holds structured records extracted from them.

create type gp_type as enum ('PE', 'VC');
create type interaction_kind as enum ('meeting', 'email_update', 'other');

create table firms (
  id            bigserial primary key,
  folder_path   text not null unique,          -- e.g. 'PE Prelim DD/Trivara'
  name          text not null,
  gp_type       gp_type not null,
  is_pre_firm   boolean not null default false, -- folder name in parentheses
  strategy      text,
  sectors       text[],
  stage         text,                          -- emerging, established
  geography     text,
  website       text,
  summary_internal text,                        -- from notes; never shown to clients
  summary_client_draft text,                    -- AI draft, not visible to clients
  summary_client   text,                        -- approved by Trey for clients
  hidden_from_clients boolean not null default false,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create table people (
  id            bigserial primary key,
  firm_id       bigint references firms(id) on delete cascade,
  name          text,
  role          text,
  linkedin_url  text,
  bio           text,
  unique (firm_id, linkedin_url)
);

create table funds (
  id            bigserial primary key,
  firm_id       bigint not null references firms(id) on delete cascade,
  name          text not null,
  target_size_low_usd_m  numeric,
  target_size_high_usd_m numeric,
  size_quote    text,          -- source words the size came from
  vintage       int,
  status        text,          -- e.g. 'raising', 'closed', 'pre-marketing'
  first_close   date,
  final_close   date,
  unique (firm_id, name)
);

create table deals (
  id            bigserial primary key,
  firm_id       bigint not null references firms(id) on delete cascade,
  project_name  text,
  company       text,
  sector        text,
  ev_usd_m      numeric,
  status        text,
  unique (firm_id, project_name, company)
);

create table documents (
  id            bigserial primary key,
  firm_id       bigint not null references firms(id) on delete cascade,
  path          text not null unique,          -- relative to the OneDrive root
  file_name     text not null,
  ext           text,
  size_bytes    bigint,
  modified_at   timestamptz,
  is_nda        boolean not null default false, -- inside an 'NDA' folder
  is_internal_note boolean not null default false, -- Trey's own notes; never shown to clients
  deal_id       bigint references deals(id),
  fund_id       bigint references funds(id)
);

create table interactions (
  id            bigserial primary key,
  firm_id       bigint not null references firms(id) on delete cascade,
  kind          interaction_kind not null,
  occurred_on   date,
  title         text,
  sender        text,
  body_excerpt  text,
  source_document_id bigint references documents(id) on delete set null,
  source_path   text
);

create table clients (
  id            bigserial primary key,
  name          text not null,
  nda_covered   boolean not null default false,
  active        boolean not null default true
);

create table client_users (
  id            bigserial primary key,
  client_id     bigint not null references clients(id) on delete cascade,
  email         text not null unique
);

create table access_log (
  id            bigserial primary key,
  client_user_id bigint not null references client_users(id),
  document_id   bigint references documents(id),
  firm_id       bigint references firms(id),
  action        text not null,                  -- 'view' | 'download'
  at            timestamptz not null default now()
);
