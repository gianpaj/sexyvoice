create table public.speech_generation_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  script text not null check (char_length(script) between 1 and 6000),
  language text not null,
  voice_id uuid not null,
  voice_name text not null,
  model text not null check (model = 'gpro31'),
  style text check (char_length(style) <= 300),
  status text not null default 'queued'
    check (status in ('queued', 'running', 'succeeded', 'failed')),
  run_id text,
  created_at timestamptz not null default now()
);

create index speech_generation_jobs_user_id_idx
  on public.speech_generation_jobs (user_id);

create unique index speech_generation_jobs_one_active_per_user
  on public.speech_generation_jobs (user_id)
  where status in ('queued', 'running');

alter table public.speech_generation_jobs enable row level security;

revoke all on public.speech_generation_jobs from public, anon, authenticated;
grant select on public.speech_generation_jobs to authenticated;
grant select, insert, update, delete on public.speech_generation_jobs to service_role;

create policy "Owners read speech generation jobs"
  on public.speech_generation_jobs for select
  to authenticated
  using ((select auth.uid()) = user_id);
