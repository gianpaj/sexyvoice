-- Only fresh files need a date range scan. Imported files and retries may
-- predate the cutoff and can be looked up directly by their queued IDs.
create or replace view public.tts_analysis_candidates with (security_invoker = true) as
with eligible as not materialized (
  select encode(sha256(convert_to('tts-owner:' || f.user_id::text, 'UTF8')), 'hex') as owner_key,
    50000 as credit_threshold, f.id, f.user_id, f.credits_used, f.created_at, f.text_content, f.voice_id
  from public.audio_files f
  where f.user_id is not null and f.status = 'active' and f.deleted_at is null
    and f.storage_key like 'generated-audio/%' and f.credits_used > 0
    and f.usage->>'userHasPaid' = 'true' and f.text_content !~ '^[[:space:]]*$'
    and not exists (select from public.tts_analysis_files l where l.audio_file_id = f.id)
)
select f.*, false as queued, null::text as failure
from eligible f
where f.created_at >= (select since from public.tts_analysis_schedule)
  and not exists (select from public.tts_analysis_queue q where q.file_id = f.id)
union all
-- Expose the queue key so Postgres can filter IDs before the lateral lookup.
select f.owner_key, f.credit_threshold, q.file_id as id, f.user_id, f.credits_used,
  f.created_at, f.text_content, f.voice_id, true as queued, q.failure
from public.tts_analysis_queue q
cross join lateral (select e.* from eligible e where e.id = q.file_id limit 1) f
where q.batch_id is null;

-- A claim only needs the queued branch, even when fresh files exist.
create or replace function public.claim_tts_batch() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare
  ids uuid[];
  claimed integer;
begin
  perform 1 from public.tts_analysis_schedule for update;
  ids := array(select (f->>'id')::uuid from jsonb_array_elements(new.contexts) c
    cross join lateral jsonb_array_elements(c->'files') f);
  update public.tts_analysis_queue q set batch_id = new.id
    from public.tts_analysis_candidates v
    where v.queued and v.id = any(ids) and q.file_id = v.id and q.file_id = any(ids)
      and q.batch_id is null and q.failure is null;
  get diagnostics claimed = row_count;
  if claimed <> cardinality(ids) or claimed = 0 then raise exception 'TTS selection changed'; end if;
  return new;
end;
$$;
