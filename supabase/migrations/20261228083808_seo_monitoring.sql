begin;

-- One complete snapshot per Pacific day. No queries, visitor identifiers or raw OAuth responses.
create table if not exists public.seo_monitor_days (
  day date primary key,
  source text not null check (source in ('api', 'export')),
  segments jsonb not null,
  tests jsonb not null default '{}',
  top_paths text[] not null default '{}',
  imported_at timestamptz not null default now()
);
create table if not exists public.seo_monitor_state (
  name text primary key,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists public.seo_monitor_deployments (
  id text primary key,
  sha text not null,
  occurred_at timestamptz not null,
  source text not null check (source in ('vercel', 'observed', 'build'))
);

alter table public.seo_monitor_days enable row level security;
alter table public.seo_monitor_state enable row level security;
alter table public.seo_monitor_deployments enable row level security;
revoke all on public.seo_monitor_days, public.seo_monitor_state, public.seo_monitor_deployments
  from public, anon, authenticated;
grant select, insert, update, delete on public.seo_monitor_days, public.seo_monitor_state,
  public.seo_monitor_deployments to service_role;

insert into public.seo_monitor_state (name, data, updated_at)
values ('lease','{}','epoch') on conflict do nothing;
notify pgrst, 'reload schema';
commit;
