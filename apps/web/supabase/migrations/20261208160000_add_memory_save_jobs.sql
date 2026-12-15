set search_path = '';

-- The call agent queues each memory-enabled call's memory save at hang-up.
-- The memory processor (src/memory_saves.py in sexycall) claims queued saves
-- and extracts, checks, and writes the call's memories outside the call's
-- 20-second shutdown window. It reads the transcript from call_sessions.
--
-- The processor deletes a job once its save is written or skipped. A job
-- that runs out of retries stays `failed` for inspection.
create table public.memory_save_jobs (
  call_session_id uuid primary key
    references public.call_sessions (id) on delete cascade,
  -- Memory segments in call order, each
  -- {"character_id": text, "language": text, "start": int, "end": int}:
  -- messages [start, end) of call_sessions.transcript->'messages'.
  segments jsonb not null check (pg_catalog.jsonb_typeof(segments) = 'array'),
  status text not null default 'pending'
    check (status in ('pending', 'running', 'failed')),
  -- Segments already written; a retry resumes after them.
  segments_done integer not null default 0,
  -- Claims so far, including claims by a processor that died mid-job.
  attempts integer not null default 0,
  run_after timestamptz not null default pg_catalog.now(),
  -- The current claim. The processor's updates match it, so a processor
  -- whose lease expired cannot overwrite the job's new holder.
  lease_id uuid,
  leased_until timestamptz,
  -- Error class name only; never transcript or memory text.
  last_error text,
  created_at timestamptz not null default pg_catalog.now(),
  updated_at timestamptz not null default pg_catalog.now(),
  -- A running job without a lease could never be claimed again.
  check (status <> 'running' or (lease_id is not null and leased_until is not null))
);

comment on table public.memory_save_jobs is
  'Call memory saves queued at hang-up and run by the sexycall memory processor.';

create index memory_save_jobs_due_idx
  on public.memory_save_jobs (run_after)
  where status in ('pending', 'running');

-- Service role only: the call agent and the memory processor.
alter table public.memory_save_jobs enable row level security;
revoke all on public.memory_save_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.memory_save_jobs to service_role;

-- Lease the oldest due job: a pending job whose retry time has come, or a
-- running job whose processor's lease expired. SKIP LOCKED keeps two
-- processors from claiming the same job.
--
-- One user's saves run one at a time, in call order: a call waits while an
-- older call's save is queued, retrying or running. Otherwise a retried
-- save would apply an older call over a newer one's memories.
create function public.claim_memory_save_job(p_lease_seconds integer)
returns table (
  call_session_id uuid,
  user_id uuid,
  segments jsonb,
  segments_done integer,
  attempts integer,
  lease_id uuid,
  created_at timestamptz,
  messages jsonb
)
language plpgsql
volatile
security invoker
set search_path = ''
as $$
#variable_conflict use_column
begin
  -- No lease would strand the job; a lease of zero would let a second
  -- processor take it at once.
  if p_lease_seconds is null or p_lease_seconds <= 0 then
    raise exception 'p_lease_seconds must be positive' using errcode = '22023';
  end if;
  return query
  with next_job as (
    select j.call_session_id
      from public.memory_save_jobs j
      join public.call_sessions s on s.id = j.call_session_id
      where ((j.status = 'pending' and j.run_after <= pg_catalog.now())
          or (j.status = 'running' and j.leased_until <= pg_catalog.now()))
        and not exists (
          select from public.memory_save_jobs o
            join public.call_sessions os on os.id = o.call_session_id
            where os.user_id = s.user_id
              and o.status in ('pending', 'running')
              and (o.created_at, o.call_session_id) < (j.created_at, j.call_session_id))
      order by j.run_after
      limit 1
      for update of j skip locked
  ), claimed as (
    update public.memory_save_jobs j
      set status = 'running',
          attempts = j.attempts + 1,
          lease_id = pg_catalog.gen_random_uuid(),
          leased_until = pg_catalog.now()
            + pg_catalog.make_interval(secs => p_lease_seconds),
          updated_at = pg_catalog.now()
      from next_job
      where j.call_session_id = next_job.call_session_id
      returning j.*
  )
  select c.call_session_id, s.user_id, c.segments, c.segments_done, c.attempts,
         c.lease_id, c.created_at,
         coalesce(s.transcript -> 'messages', '[]'::jsonb)
    from claimed c
    join public.call_sessions s on s.id = c.call_session_id;
end;
$$;

revoke all on function public.claim_memory_save_job(integer) from public, anon, authenticated;
grant execute on function public.claim_memory_save_job(integer) to service_role;

-- "Delete all memories" and account deletion cancel the user's queued saves,
-- so none writes the deleted memories back. The processor checks its lease
-- before each extraction and write, so a save already running stops too.
create function public.cancel_memory_saves(p_user_id uuid)
returns integer
language sql
volatile
security invoker
set search_path = ''
as $$
  with cancelled as (
    delete from public.memory_save_jobs j
      using public.call_sessions s
      where s.id = j.call_session_id and s.user_id = p_user_id
      returning 1
  )
  select pg_catalog.count(*)::integer from cancelled;
$$;

revoke all on function public.cancel_memory_saves(uuid) from public, anon, authenticated;
grant execute on function public.cancel_memory_saves(uuid) to service_role;
