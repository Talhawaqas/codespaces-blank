-- The Founder's Journey (founders-only history archive) -- initial schema.
-- Apply only with founder approval. Rollback: fj_0001_down.sql (drops only fj_* tables; Business OS is untouched).
-- Access is server-side with the service-role key. RLS is ON with NO policies, so anon/authenticated keys read nothing.

create table if not exists fj_sources (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  kind text not null check (kind in ('git','chatgpt','document','recollection','screenshot','other')),
  title text not null,
  source_date date,
  date_precision text not null default 'unknown',
  timezone text not null default 'UTC',
  status text not null default 'draft' check (status in ('draft','published','withdrawn')),
  review_status text not null default 'needs_review' check (review_status in ('needs_review','reviewed')),
  current_version int not null default 1,
  published_version int,
  withdrawn_at timestamptz,
  purge_after timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists fj_source_versions (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references fj_sources(id) on delete cascade,
  version int not null,
  original_hash text,
  sanitized_hash text not null,
  redaction_count int not null default 0,
  redaction_kinds jsonb not null default '{}'::jsonb,
  reviewed_at timestamptz,
  reviewed_by text,
  review_note text,
  created_at timestamptz not null default now(),
  unique (source_id, version)
);

create table if not exists fj_excerpts (
  id uuid primary key default gen_random_uuid(),
  source_id uuid not null references fj_sources(id) on delete cascade,
  version int not null,
  locator text not null,
  role text,
  event_at timestamptz,
  local_date date,
  date_precision text not null default 'unknown',
  evidence_class text not null default 'unverified' check (evidence_class in ('contemporaneous','recollection','inferred','unverified')),
  branch text not null default 'canonical' check (branch in ('canonical','alternate')),
  parent_locator text,
  body text not null,
  content_hash text,
  created_at timestamptz not null default now(),
  fts tsvector generated always as (to_tsvector('english', coalesce(body, ''))) stored,
  unique (source_id, version, locator)
);
create index if not exists fj_excerpts_fts on fj_excerpts using gin (fts);
create index if not exists fj_excerpts_src on fj_excerpts (source_id, version, event_at);
create index if not exists fj_excerpts_hash on fj_excerpts (content_hash);

create table if not exists fj_chapters (
  id uuid primary key default gen_random_uuid(),
  number int not null unique,
  title text not null,
  summary text not null default '',
  period_label text,
  status text not null default 'draft' check (status in ('draft','published')),
  provisional boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists fj_milestones (
  id uuid primary key default gen_random_uuid(),
  chapter_id uuid references fj_chapters(id) on delete set null,
  title text not null,
  summary text, context text, decision text, alternatives text, challenge text, outcome text,
  event_start date,
  event_end date,
  date_precision text not null default 'unknown' check (date_precision in ('day','month','year','range','unknown')),
  evidence_status text not null default 'unverified' check (evidence_status in ('contemporaneous','recollection','inferred','unverified','conflicting')),
  tags text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft','published')),
  revision int not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  fts tsvector generated always as (to_tsvector('english', coalesce(title, '') || ' ' || coalesce(summary, ''))) stored,
  check (event_end is null or event_start is null or event_end >= event_start)
);
create index if not exists fj_milestones_fts on fj_milestones using gin (fts);

create table if not exists fj_milestone_revisions (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references fj_milestones(id) on delete cascade,
  revision int not null,
  snapshot jsonb not null,
  changed_by text,
  changed_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table if not exists fj_links (
  id uuid primary key default gen_random_uuid(),
  milestone_id uuid not null references fj_milestones(id) on delete cascade,
  excerpt_id uuid not null references fj_excerpts(id) on delete cascade,
  relation text not null default 'supports' check (relation in ('supports','conflicts','context')),
  note text,
  created_by text,
  created_at timestamptz not null default now(),
  unique (milestone_id, excerpt_id)
);

create table if not exists fj_access_grants (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  role text not null default 'reader' check (role in ('reader')),
  granted_by text not null,
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by text,
  created_at timestamptz not null default now()
);
create unique index if not exists fj_access_one_active on fj_access_grants (email) where revoked_at is null;

create table if not exists fj_reading_progress (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  item_type text not null check (item_type in ('chapter','milestone','source')),
  item_id text not null,
  bookmark boolean not null default false,
  position text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  unique (email, item_type, item_id)
);

create table if not exists fj_import_jobs (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  status text not null,
  total int not null default 0,
  done int not null default 0,
  errors jsonb not null default '[]'::jsonb,
  report jsonb not null default '{}'::jsonb,
  started_by text,
  finished_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists fj_audit (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default now(),
  actor text not null,
  action text not null,
  target_type text,
  target_id text,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

do $$ declare t text; begin
  foreach t in array array['fj_sources','fj_source_versions','fj_excerpts','fj_chapters','fj_milestones','fj_milestone_revisions','fj_links','fj_access_grants','fj_reading_progress','fj_import_jobs','fj_audit'] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from public', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then execute format('revoke all on %I from anon', t); end if;
    if exists (select 1 from pg_roles where rolname = 'authenticated') then execute format('revoke all on %I from authenticated', t); end if;
  end loop;
end $$;
