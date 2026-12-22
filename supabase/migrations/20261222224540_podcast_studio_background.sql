-- Older databases already have job_kind and script_request. Existing audio jobs
-- stay outside the Studio runner, including all former publish reservations.
begin;
alter table public.podcast_jobs
  add column if not exists job_kind text not null default 'audio' check (job_kind in ('script', 'audio', 'script_audio')),
  add column if not exists script_request jsonb,
  add column if not exists studio_phase text;

-- The Studio has a single recording desk, also across devices and concurrent clicks.
create unique index if not exists podcast_studio_one_active
  on public.podcast_jobs (created_by)
  where created_by = 'podcast-studio-v1' and status in ('pending', 'processing');
notify pgrst, 'reload schema';
commit;
