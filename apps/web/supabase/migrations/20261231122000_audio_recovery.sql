set search_path = '';

-- A zero-row recovery must also close the window for scanning unmatched IDs.
create table maintenance.audio_recovery_run (
  complete boolean primary key default true check (complete),
  completed_at timestamptz not null default now()
);
alter table maintenance.audio_recovery_run enable row level security;
revoke all on maintenance.audio_recovery_run from public, anon, authenticated, service_role;

-- Match over the entire history. A background event can arrive in a later
-- month than the file it describes, even if the file is hidden from History.
create view maintenance.audio_recovery_preview with (security_invoker = true) as
with events as (
  select source_id, user_id, source_type, occurred_at,
    row_number() over by_file as ordinal,
    first_value(user_id) over by_file as first_owner,
    first_value(source_type) over by_file as first_type,
    case
      when metadata ->> 'operation' is not null
        or metadata ->> 'error' is not null
        or metadata ->> 'status' in ('failed', 'error', 'cancelled')
        then false
      when source_type in ('tts', 'api_tts') then unit = 'chars'
      -- Saved samples can also have a source ID. One-off clone producers
      -- report the generated text length and charge a single operation.
      when source_type = 'voice_cloning' then unit = 'operation' and quantity = 1
        and (metadata ->> 'textLength') ~ '^[0-9]{1,9}$'
      else false
    end as generation,
    coalesce(input_chars,
      case when (metadata ->> 'textLength') ~ '^[0-9]{1,9}$'
        then (metadata ->> 'textLength')::integer end,
      case when unit = 'chars' and quantity = trunc(quantity) then quantity::bigint end
    ) as chars,
    case when source_type = 'voice_cloning' then metadata ->> 'audioDuration'
      else coalesce(duration_seconds::text, metadata ->> 'duration')
    end as seconds
  from public.usage_events
  where source_type in ('tts', 'api_tts', 'voice_cloning')
  window by_file as (partition by source_id order by occurred_at, id)
), checked as (
  select *, bool_or(user_id <> first_owner or source_type <> first_type)
    over (partition by source_id) as conflict
  from events
), classified as (
  select
    case when f.id is null then (e.occurred_at at time zone 'UTC')::date else m.day end as day,
    case when f.id is null then maintenance.is_internal_user(e.user_id) else m.internal end as internal,
    coalesce(e.source_type::text, 'file_only') as source_type,
    case when f.id is null then e.source_type = 'voice_cloning'
      else m.cloned end as cloned,
    case
      when e.source_id is null and f.id is not null then 'file_only'
      when f.id is not null then 'matched'
      when e.source_id is null then 'missing_id'
      when e.conflict then 'conflict'
      when e.ordinal > 1 then 'duplicate'
      when e.generation is not true then 'excluded'
      else 'recoverable'
    end as outcome,
    case when f.id is not null then m.chars else e.chars end as chars,
    case when f.id is not null then m.seconds
      when e.seconds ~ '^[0-9]{1,10}([.][0-9]+)?$' then e.seconds::numeric end as seconds
  from checked e
  full join public.audio_files f on f.id = e.source_id and e.ordinal = 1
  left join lateral maintenance.audio_measurements(f) m on f.id is not null
)
select day, internal, source_type, cloned, outcome, count(*) as records,
  coalesce(sum(seconds) filter (where seconds > 0), 0) as duration_seconds,
  count(*) filter (where seconds > 0) as duration_count,
  coalesce(sum(chars), 0)::bigint as characters, count(chars) as character_count,
  coalesce(max(chars), 0) as longest_text
from classified
where not exists (select from maintenance.audio_recovery_run)
  and not exists (select from maintenance.audio_daily_totals)
group by day, internal, source_type, cloned, outcome;
revoke all on maintenance.audio_recovery_preview from public, anon, authenticated, service_role;

create function maintenance.recover_audio_history()
returns bigint
language plpgsql security invoker
set search_path = ''
as $$
begin
  lock table maintenance.audio_daily_totals in share row exclusive mode;
  if exists (select from maintenance.audio_recovery_run) then
    return 0;
  end if;
  if exists (select from maintenance.audio_daily_totals) then
    raise exception 'Audio archive is nonempty. Recovery could double count deleted files.';
  end if;
  if exists (select from cron.job where jobname = 'delete-old-free-user-audio-files' and active) then
    raise exception 'Pause the audio hard-delete job before recovery.';
  end if;

  insert into maintenance.audio_daily_totals
    (day, internal, cloned, origin, files, duration_seconds, duration_count,
     characters, character_count, longest_text)
  select day, internal, cloned, 'recovered', sum(records), sum(duration_seconds),
    sum(duration_count), sum(characters), sum(character_count), max(longest_text)
  from maintenance.audio_recovery_preview
  where outcome = 'recoverable'
  group by day, internal, cloned;

  insert into maintenance.audio_recovery_run default values;
  return (select coalesce(sum(files), 0) from maintenance.audio_daily_totals where origin = 'recovered');
end;
$$;
revoke all on function maintenance.recover_audio_history() from public, anon, authenticated, service_role;
