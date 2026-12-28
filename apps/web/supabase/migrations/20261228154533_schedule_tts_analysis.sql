-- Scope hashes to one account. The links cascade away with its analysis.
alter table public.tts_analysis_files add column script_hash bytea;
update public.tts_analysis_files l set script_hash =
  sha256(convert_to(f.user_id::text || ':' || f.text_content, 'UTF8'))
from public.audio_files f where f.id = l.audio_file_id;
create index tts_analysis_script_hash on public.tts_analysis_files(script_hash);

create function public.hash_tts_analysis_file() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  select sha256(convert_to(user_id::text || ':' || text_content, 'UTF8'))
    into new.script_hash from public.audio_files where id = new.audio_file_id;
  return new;
end;
$$;
create trigger hash_tts_analysis_file before insert on public.tts_analysis_files
for each row execute function public.hash_tts_analysis_file();

create table public.tts_analysis_schedule (
  singleton boolean primary key default true check (singleton),
  enabled boolean not null default false,
  next_create_at timestamptz not null default now(),
  since timestamptz not null default now() - interval '30 days'
);
insert into public.tts_analysis_schedule default values;

create table public.tts_analysis_batches (
  id uuid primary key,
  created_at timestamptz not null default now(),
  provider_id text unique,
  input_id text,
  contexts jsonb not null
);

create table public.tts_analysis_queue (
  file_id uuid primary key references public.audio_files(id) on delete cascade,
  batch_id uuid references public.tts_analysis_batches(id) on delete set null,
  failure text check (failure in ('missing_result','invalid_response','provider_error','legacy')),
  check (batch_id is null or failure is null)
);
create index tts_analysis_queue_batch on public.tts_analysis_queue(batch_id);

alter table public.tts_analysis_schedule enable row level security;
alter table public.tts_analysis_batches enable row level security;
alter table public.tts_analysis_queue enable row level security;
revoke all on public.tts_analysis_schedule, public.tts_analysis_batches, public.tts_analysis_queue from public, anon, authenticated;
grant select, update on public.tts_analysis_schedule to service_role;
grant select, insert, update, delete on public.tts_analysis_batches, public.tts_analysis_queue to service_role;

create view public.tts_analysis_candidates with (security_invoker = true) as
select encode(sha256(convert_to('tts-owner:' || f.user_id::text, 'UTF8')), 'hex') as owner_key,
  50000 as credit_threshold, f.id, f.user_id, f.credits_used, f.created_at, f.text_content, f.voice_id,
  q.file_id is not null as queued, q.failure
from public.audio_files f
left join public.tts_analysis_queue q on q.file_id = f.id
where f.user_id is not null and f.status = 'active' and f.deleted_at is null
  and f.storage_key like 'generated-audio/%' and f.credits_used > 0
  and f.usage->>'userHasPaid' = 'true' and f.text_content !~ '^[[:space:]]*$'
  and (q.file_id is not null or f.created_at >= (select since from public.tts_analysis_schedule))
  and q.batch_id is null
  and not exists (select from public.tts_analysis_files l where l.audio_file_id = f.id);
revoke all on public.tts_analysis_candidates from public, anon, authenticated;
grant select on public.tts_analysis_candidates to service_role;

-- Serialize admission and cache reuse. Only fresh files count towards the threshold.
create function public.queue_tts_analysis(p_user uuid default null, p_retry boolean default false)
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  hits jsonb;
  reused integer;
begin
  perform 1 from public.tts_analysis_schedule for update;
  if p_retry then
    update public.tts_analysis_queue q set failure = null
    from public.audio_files f where f.id = q.file_id and q.failure is not null
      and (p_user is null or f.user_id = p_user);
  end if;
  insert into public.tts_analysis_queue(file_id)
  select id from (
    select id, credit_threshold, sum(credits_used) over (partition by user_id) as credits
    from public.tts_analysis_candidates where not queued and (p_user is null or user_id = p_user)
  ) fresh where credits > credit_threshold on conflict do nothing;

  with scripts as materialized (
    select user_id, sha256(convert_to(user_id::text || ':' || text_content, 'UTF8')) as hash,
      array_agg(id) as files
    from public.tts_analysis_candidates
    where queued and failure is null and (p_user is null or user_id = p_user)
    group by user_id, hash
  ), matches as materialized (
    select f.files, prior.analysis_id
    from scripts f
    cross join lateral (
      select l.analysis_id from public.tts_analysis_files l
      join public.tts_analysis a on a.id = l.analysis_id
      where l.script_hash = f.hash
        and a.user_id = f.user_id
      order by a.analyzed_at desc, a.id limit 1
    ) prior
  ), grouped as (
    select analysis_id, jsonb_agg(id) as ids from matches cross join lateral unnest(files) id group by analysis_id
  )
  select jsonb_agg(jsonb_build_object('userId', a.user_id, 'fileIds', g.ids,
      'useCase', a.use_case, 'format', a.format, 'language', a.language,
      'delivery', a.delivery, 'workflow', a.workflow))
  into hits from grouped g join public.tts_analysis a on a.id = g.analysis_id;
  perform public.save_tts_analysis(coalesce(hits, '[]'));
  delete from public.tts_analysis_queue q using public.tts_analysis_files l
    where q.file_id = l.audio_file_id and q.batch_id is null;
  get diagnostics reused = row_count;
  return reused;
end;
$$;

-- A competing submitter must claim every file or abandon the whole upload.
create function public.claim_tts_batch() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  ids uuid[];
  claimed integer;
begin
  perform 1 from public.tts_analysis_schedule for update;
  ids := array(select (f->>'id')::uuid from jsonb_array_elements(new.contexts) c
    cross join lateral jsonb_array_elements(c->'files') f);
  update public.tts_analysis_queue q set batch_id = new.id
    from public.tts_analysis_candidates v where q.file_id = v.id and q.file_id = any(ids)
      and q.batch_id is null and q.failure is null;
  get diagnostics claimed = row_count;
  if claimed <> cardinality(ids) or claimed = 0 then raise exception 'TTS selection changed'; end if;
  return new;
end;
$$;
create trigger claim_tts_batch after insert on public.tts_analysis_batches
for each row when (new.provider_id is null) execute function public.claim_tts_batch();

create function public.finish_tts_batch(p_id uuid, p_groups jsonb, p_failures jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.tts_analysis_batches where id = p_id and provider_id is not null for update;
  if not found then return; end if;
  perform public.save_tts_analysis(p_groups);
  update public.tts_analysis_queue set failure = p_failures->>file_id::text, batch_id = null
    where batch_id = p_id and p_failures ? file_id::text;
  delete from public.tts_analysis_queue where batch_id = p_id;
  delete from public.tts_analysis_batches where id = p_id;
end;
$$;

-- Import a stopped CLI writer once, before enabling the schedule.
create function public.import_tts_checkpoint(p_report jsonb)
returns void language plpgsql security invoker set search_path = '' as $$
declare
  pending jsonb := p_report->'pending';
  batch uuid := gen_random_uuid();
begin
  perform 1 from public.tts_analysis_schedule for update;
  if (select enabled from public.tts_analysis_schedule) or exists(select from public.tts_analysis_queue)
    or exists(select from public.tts_analysis_batches) then raise exception 'Queue already active'; end if;
  update public.tts_analysis_schedule set since = (p_report->>'since')::timestamptz where singleton;
  if pending is not null then
    if nullif(pending->>'batchId','') is null then raise exception 'Resolve missing batch ID before import'; end if;
    insert into public.tts_analysis_batches(id, provider_id, input_id, contexts)
      values(batch, pending->>'batchId', pending->>'fileId', pending->'contexts');
    insert into public.tts_analysis_queue(file_id,batch_id)
      select a.id, batch from jsonb_array_elements(pending->'contexts') c
      cross join lateral jsonb_array_elements(c->'files') f
      join public.audio_files a on a.id = (f->>'id')::uuid;
  end if;
  insert into public.tts_analysis_queue(file_id,failure)
    select id, coalesce(p_report->'failureReasons'->>id::text,'legacy') from public.audio_files
    where id in (select value::uuid from jsonb_array_elements_text(p_report->'failed'));
  insert into public.tts_analysis_queue(file_id)
    select id from public.audio_files where id in
      (select value::uuid from jsonb_array_elements_text(p_report->'remaining')) on conflict (file_id) do nothing;
end;
$$;

revoke all on function public.hash_tts_analysis_file(), public.claim_tts_batch(),
  public.queue_tts_analysis(uuid,boolean), public.finish_tts_batch(uuid,jsonb,jsonb),
  public.import_tts_checkpoint(jsonb) from public, anon, authenticated;
grant execute on function public.queue_tts_analysis(uuid,boolean), public.finish_tts_batch(uuid,jsonb,jsonb),
  public.import_tts_checkpoint(jsonb) to service_role;

-- Pace CLI and Inngest creates together. Wait outside the transaction.
create function public.reserve_tts_create_slot()
returns integer language plpgsql security invoker set search_path = '' as $$
declare
  slot timestamptz;
begin
  update public.tts_analysis_schedule
    set next_create_at = greatest(next_create_at, clock_timestamp()) + interval '550 milliseconds'
    where singleton
    returning next_create_at - interval '550 milliseconds' into strict slot;
  return greatest(0, ceil(extract(epoch from slot - clock_timestamp()) * 1000)::integer);
end;
$$;
revoke all on function public.reserve_tts_create_slot() from public, anon, authenticated;
grant execute on function public.reserve_tts_create_slot() to service_role;
