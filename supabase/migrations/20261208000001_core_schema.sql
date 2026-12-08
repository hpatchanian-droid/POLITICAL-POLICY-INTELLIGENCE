-- Northline Policy Intelligence — core schema
-- Applies to Supabase (production) and to local Postgres (after supabase/local shim).
-- Conventions:
--   * Public intelligence (developments, legislation, sources) is shared reference data:
--     readable by any authenticated user, writable only by the service role (ingestion).
--   * Everything belonging to a customer is keyed by organization_id and protected by RLS.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Reference: jurisdictions, institutions, sources
-- ---------------------------------------------------------------------------
create table public.jurisdictions (
  code text primary key,                      -- 'CA', 'CA-QC', 'CA-QC-MTL'
  name text not null,
  name_fr text,
  level text not null check (level in ('federal','provincial','municipal')),
  parent_code text references public.jurisdictions(code),
  country text not null default 'CA'
);

create table public.institutions (
  id uuid primary key default gen_random_uuid(),
  jurisdiction_code text not null references public.jurisdictions(code),
  name text not null,
  kind text not null default 'department',     -- department | agency | legislature | chamber | commission | municipality
  created_at timestamptz not null default now(),
  unique (jurisdiction_code, name)
);

create table public.sources (
  id text primary key,                          -- stable connector id, e.g. 'ca-legisinfo'
  name text not null,
  jurisdiction_code text not null references public.jurisdictions(code),
  publisher text not null,
  kind text not null check (kind in ('api','rss','html','pdf')),
  homepage_url text not null,
  description text,
  refresh_minutes integer not null default 360,
  enabled boolean not null default true,
  connection_status text not null default 'not_connected'
    check (connection_status in ('operational','degraded','failing','not_connected','planned')),
  last_run_at timestamptz,
  last_success_at timestamptz,
  last_error text,
  consecutive_failures integer not null default 0,
  record_count integer not null default 0,
  created_at timestamptz not null default now()
);

create table public.ingestion_runs (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.sources(id) on delete cascade,
  trigger text not null default 'manual',       -- manual | cron | test
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  status text not null default 'running' check (status in ('running','success','partial','failed')),
  fetched integer not null default 0,
  created integer not null default 0,
  updated integer not null default 0,
  unchanged integer not null default 0,
  error_count integer not null default 0,
  errors jsonb not null default '[]'::jsonb,
  duration_ms integer
);
create index ingestion_runs_source_started on public.ingestion_runs (source_id, started_at desc);

-- ---------------------------------------------------------------------------
-- Developments: the normalized intelligence unit (one per official record)
-- ---------------------------------------------------------------------------
create table public.developments (
  id uuid primary key default gen_random_uuid(),
  source_id text not null references public.sources(id),
  external_id text not null,                    -- id within the source (bill id, gazette URL, ...)
  type text not null check (type in (
    'bill','regulation_proposed','regulation_final','consultation','announcement','notice','order','other')),
  title text not null,
  title_alt text,                               -- other official language title when available
  summary text,                                 -- official / source-provided summary text (verbatim)
  body_text text,                               -- retrieved source text used for grounding AI analysis
  language text not null default 'en',
  jurisdiction_code text not null references public.jurisdictions(code),
  institution_name text,
  institution_id uuid references public.institutions(id),
  status text,                                  -- normalized status key (see src/lib/legislation/status.ts)
  status_label text,                            -- source wording, verbatim
  source_url text not null,
  published_at timestamptz,
  source_updated_at timestamptz,
  deadline_at timestamptz,                      -- consultation / comment deadline, when stated by the source
  effective_at timestamptz,                     -- coming-into-force date, when stated by the source
  first_seen_at timestamptz not null default now(),
  last_retrieved_at timestamptz not null default now(),
  last_changed_at timestamptz not null default now(),
  content_hash text not null,
  version integer not null default 1,
  raw jsonb,                                    -- normalized-from source record (preserved)
  topics text[] not null default '{}',
  industries text[] not null default '{}',
  classification jsonb not null default '{}'::jsonb,   -- matched terms per topic (explainability)
  significance integer not null default 0 check (significance between 0 and 100),
  significance_reasons jsonb not null default '[]'::jsonb,
  is_demo boolean not null default false,
  search tsvector generated always as (
    setweight(to_tsvector('simple', coalesce(title,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(title_alt,'')), 'A') ||
    setweight(to_tsvector('simple', coalesce(institution_name,'')), 'B') ||
    setweight(to_tsvector('simple', coalesce(summary,'')), 'B') ||
    setweight(to_tsvector('simple', left(coalesce(body_text,''), 20000)), 'C')
  ) stored,
  unique (source_id, external_id)
);
create index developments_published on public.developments (published_at desc nulls last);
create index developments_type on public.developments (type);
create index developments_jurisdiction on public.developments (jurisdiction_code);
create index developments_topics on public.developments using gin (topics);
create index developments_industries on public.developments using gin (industries);
create index developments_search on public.developments using gin (search);
create index developments_deadline on public.developments (deadline_at) where deadline_at is not null;

create table public.development_versions (
  id uuid primary key default gen_random_uuid(),
  development_id uuid not null references public.developments(id) on delete cascade,
  version integer not null,
  content_hash text not null,
  snapshot jsonb not null,
  retrieved_at timestamptz not null default now(),
  unique (development_id, version)
);

create table public.development_changes (
  id uuid primary key default gen_random_uuid(),
  development_id uuid not null references public.developments(id) on delete cascade,
  detected_at timestamptz not null default now(),
  change_type text not null check (change_type in ('created','status','title','deadline','effective','content','stage')),
  field text,
  old_value text,
  new_value text,
  summary text not null,
  notified boolean not null default false
);
create index development_changes_pending on public.development_changes (detected_at) where not notified;
create index development_changes_dev on public.development_changes (development_id, detected_at desc);

create table public.development_events (
  id uuid primary key default gen_random_uuid(),
  development_id uuid not null references public.developments(id) on delete cascade,
  occurred_at timestamptz not null,
  label text not null,
  chamber text,
  detail text,
  url text,
  unique (development_id, occurred_at, label, chamber)
);
create index development_events_dev on public.development_events (development_id, occurred_at);

create table public.development_references (
  id uuid primary key default gen_random_uuid(),
  development_id uuid not null references public.developments(id) on delete cascade,
  label text not null,
  url text not null,
  kind text not null default 'document',       -- document | bill_text | publication | vote | related
  unique (development_id, url)
);

create table public.development_relations (
  development_id uuid not null references public.developments(id) on delete cascade,
  related_id uuid not null references public.developments(id) on delete cascade,
  relation text not null,                        -- same_act | implements | reinstated_from | related
  primary key (development_id, related_id, relation),
  check (development_id <> related_id)
);

create table public.legislation (
  development_id uuid primary key references public.developments(id) on delete cascade,
  jurisdiction_code text not null references public.jurisdictions(code),
  legislature text not null,                     -- 'Parliament of Canada' | 'Assemblée nationale du Québec'
  parliament integer,
  session integer,
  bill_number text not null,
  bill_type text,                                -- source wording e.g. 'House Government Bill'
  is_government_bill boolean,
  originating_chamber text,
  sponsor text,
  stage text,                                    -- latest completed stage, source wording
  status text not null,                          -- normalized status key
  introduced_at timestamptz,
  passed_first_chamber_at timestamptz,
  passed_second_chamber_at timestamptz,
  royal_assent_at timestamptz,
  statute_reference text,                        -- e.g. 'S.C. 2025, c. 2' when assented
  votes jsonb not null default '[]'::jsonb,
  unique (jurisdiction_code, parliament, session, bill_number)
);
create index legislation_status on public.legislation (status);

create table public.regulatory_items (
  development_id uuid primary key references public.developments(id) on delete cascade,
  publication text not null,                     -- 'Canada Gazette, Part I'
  issue_date date,
  section text,                                  -- gazette section heading, e.g. 'Proposed Regulations'
  enabling_act text,
  registration_number text,                      -- SOR/2026-123, SI/2026-12
  comment_period_days integer,
  comment_deadline date
);

-- ---------------------------------------------------------------------------
-- AI analyses (versioned, tied to the source version they were generated from)
-- ---------------------------------------------------------------------------
create table public.ai_analyses (
  id uuid primary key default gen_random_uuid(),
  development_id uuid not null references public.developments(id) on delete cascade,
  version integer not null,
  status text not null check (status in ('completed','failed','refused')),
  provider text not null,
  model text not null,
  prompt_version text not null,
  source_content_hash text not null,
  source_version integer not null,
  output jsonb,
  citations_total integer not null default 0,
  citations_verified integer not null default 0,
  error text,
  usage jsonb,
  created_at timestamptz not null default now(),
  unique (development_id, version)
);
create index ai_analyses_dev on public.ai_analyses (development_id, version desc);

-- ---------------------------------------------------------------------------
-- Users, organizations, membership
-- ---------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text,
  active_organization_id uuid,
  created_at timestamptz not null default now()
);

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) between 1 and 200),
  industry text,
  company_type text,
  description text,
  plan text not null default 'professional' check (plan in ('starter','professional','enterprise')),
  subscription_status text not null default 'trialing',
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
alter table public.profiles add constraint profiles_active_org_fk
  foreign key (active_organization_id) references public.organizations(id) on delete set null;

create table public.organization_members (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role text not null check (role in ('owner','admin','analyst','viewer')),
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id)
);
create index organization_members_user on public.organization_members (user_id);

create table public.organization_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('admin','analyst','viewer')),
  token_hash text not null unique,
  invited_by uuid references auth.users(id),
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.intelligence_profiles (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  industries text[] not null default '{}',
  jurisdictions text[] not null default '{}',
  topics text[] not null default '{}',
  keywords text[] not null default '{}',
  regulatory_areas text[] not null default '{}',
  geography text,
  company_description text,
  updated_by uuid references auth.users(id),
  updated_at timestamptz not null default now()
);

create table public.relevance_scores (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  development_id uuid not null references public.developments(id) on delete cascade,
  score integer not null check (score between 0 and 100),
  priority text not null check (priority in ('critical','high','medium','low')),
  reasons jsonb not null default '[]'::jsonb,
  computed_at timestamptz not null default now(),
  primary key (organization_id, development_id)
);
create index relevance_scores_org_score on public.relevance_scores (organization_id, score desc);

-- ---------------------------------------------------------------------------
-- Workspace features
-- ---------------------------------------------------------------------------
create table public.saved_developments (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  development_id uuid not null references public.developments(id) on delete cascade,
  note text,
  created_at timestamptz not null default now(),
  primary key (organization_id, user_id, development_id)
);

create table public.tracked_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  kind text not null check (kind in ('development','topic','keyword')),
  development_id uuid references public.developments(id) on delete cascade,
  value text,
  created_at timestamptz not null default now(),
  check ((kind = 'development' and development_id is not null) or (kind <> 'development' and value is not null))
);
create unique index tracked_items_dev_unique on public.tracked_items (organization_id, development_id) where kind = 'development';
create unique index tracked_items_value_unique on public.tracked_items (organization_id, kind, lower(value)) where kind <> 'development';

create table public.saved_searches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (length(name) between 1 and 120),
  query jsonb not null,
  alerts_enabled boolean not null default false,
  last_checked_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  development_id uuid references public.developments(id) on delete cascade,
  kind text not null check (kind in ('new_bill','bill_status','new_regulation','announcement','consultation','deadline','tracked_change','saved_search','system')),
  priority text not null default 'medium' check (priority in ('critical','high','medium','low')),
  title text not null,
  body text,
  dedupe_key text not null,
  created_at timestamptz not null default now(),
  read_at timestamptz,
  emailed_at timestamptz,
  unique (user_id, organization_id, dedupe_key)
);
create index notifications_user_created on public.notifications (user_id, created_at desc);

create table public.notification_preferences (
  user_id uuid not null references auth.users(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  in_app boolean not null default true,
  email_enabled boolean not null default true,
  frequency text not null default 'daily' check (frequency in ('realtime','daily','weekly','off')),
  min_priority text not null default 'medium' check (min_priority in ('critical','high','medium','low')),
  kinds text[] not null default array['new_bill','bill_status','new_regulation','announcement','consultation','deadline','tracked_change','saved_search'],
  last_digest_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, organization_id)
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  created_by uuid references auth.users(id) on delete set null,
  title text not null,
  params jsonb not null,
  content jsonb not null,
  created_at timestamptz not null default now()
);
create index reports_org on public.reports (organization_id, created_at desc);

create table public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid references public.organizations(id) on delete cascade,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null,
  target_type text,
  target_id text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index audit_logs_org on public.audit_logs (organization_id, created_at desc);

-- ---------------------------------------------------------------------------
-- Internal infrastructure (service role only)
-- ---------------------------------------------------------------------------
create table public.email_outbox (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete set null,
  organization_id uuid references public.organizations(id) on delete set null,
  to_email text not null,
  subject text not null,
  html text not null,
  text_body text not null,
  kind text not null,
  status text not null default 'pending' check (status in ('pending','sent','failed','skipped')),
  provider text,
  provider_message_id text,
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table public.rate_limits (
  key text primary key,
  window_start timestamptz not null,
  count integer not null
);

create table public.jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  payload jsonb not null default '{}'::jsonb,
  dedupe_key text,
  status text not null default 'queued' check (status in ('queued','running','done','failed')),
  attempts integer not null default 0,
  run_after timestamptz not null default now(),
  locked_at timestamptz,
  last_error text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index jobs_queue on public.jobs (status, run_after) where status in ('queued','running');
create unique index jobs_dedupe_active on public.jobs (dedupe_key) where status in ('queued','running');
