-- Uptime monitor (Go-Live SOW, 16 Dec 2026). Server-side only: RLS on, no policies, so the anon key reads nothing.
create table if not exists public.uptime_minutes (
  minute timestamptz primary key,
  ok boolean not null,
  db_ok boolean not null,
  web_ok boolean not null,
  checked_at timestamptz not null default now()
);
create table if not exists public.uptime_days (
  day date primary key,
  expected integer not null,
  down integer not null
);
alter table public.uptime_minutes enable row level security;
alter table public.uptime_days enable row level security;
