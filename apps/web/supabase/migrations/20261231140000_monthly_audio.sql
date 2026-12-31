set search_path = '';

-- Resolve the small internal audience once per scan, including during cleanup.
create or replace view maintenance.internal_users with (security_invoker = true) as
  select id from public.profiles
  where username in ('gianpa@gmail.com', 'alex.kostinskyi@gmail.com');
revoke all on maintenance.internal_users from public, anon, authenticated, service_role;

create or replace function maintenance.is_internal_user(owner_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (select from maintenance.internal_users where id = owner_id)
$$;

-- A SQL-standard body binds names at creation. A function-local SET would
-- prevent inlining and repeat the profile lookup for every audio file.
-- Supabase CLI 2 splits BEGIN ATOMIC at the first unquoted semicolon.
do $migration$
begin
  execute $definition$
create or replace function maintenance.audio_measurements(f public.audio_files)
returns table (day date, internal boolean, cloned boolean, seconds numeric, chars integer)
language sql stable security invoker
begin atomic
  select (f.created_at at time zone 'UTC')::date,
         coalesce(f.user_id in (select id from maintenance.internal_users), false),
         coalesce(f.model in (
           'resemble-ai/chatterbox-multilingual', 'resemble-ai/chatterbox',
           'voxtral-mini-tts-2603', 'voxtral-mini-tts-3-0', 'voxtral-mini-tts-3-1',
           'inworld-tts-2'
         ), false),
         case when f.duration > 0 and f.duration < 'Infinity'::float then f.duration::numeric end,
         length(regexp_replace(f.text_content, '[\U00010000-\U0010ffff]', 'xx', 'g'));
end
  $definition$;
end
$migration$;

-- Only the private aggregate needs owner access to the archive.
drop function maintenance.audio_history();
create function maintenance.audio_history(
  p_counts_only boolean default false,
  p_start date default null,
  p_before date default null
)
returns table (
  day date, internal boolean, cloned boolean, files bigint,
  duration_seconds numeric, duration_count bigint, characters bigint,
  character_count bigint, longest_text bigint
)
language sql stable security definer set search_path = ''
as $$
  -- Evaluate the UTF-16 length once for sum, count and maximum.
  with measured as materialized (
    select m.day, m.internal, m.cloned,
           case when not p_counts_only then m.seconds end as seconds,
           case when not p_counts_only then m.chars end as chars
    from public.audio_files f cross join lateral maintenance.audio_measurements(f) m
    where (p_start is null or f.created_at >= (p_start::timestamp at time zone 'UTC'))
      and (p_before is null or f.created_at < (p_before::timestamp at time zone 'UTC'))
  )
  select day, internal, cloned, sum(files)::bigint,
         case when not p_counts_only then sum(duration_seconds) end,
         case when not p_counts_only then sum(duration_count)::bigint end,
         case when not p_counts_only then sum(characters)::bigint end,
         case when not p_counts_only then sum(character_count)::bigint end,
         case when not p_counts_only then max(longest_text) end
  from (
    select m.day, m.internal, m.cloned, count(*) as files,
           coalesce(sum(m.seconds), 0) as duration_seconds, count(m.seconds) as duration_count,
           coalesce(sum(m.chars), 0) as characters, count(m.chars) as character_count,
           coalesce(max(m.chars), 0)::bigint as longest_text
    from measured m
    group by m.day, m.internal, m.cloned
    union all
    select day, internal, cloned, files, duration_seconds, duration_count,
           characters, character_count, longest_text
    from maintenance.audio_daily_totals
    where (p_start is null or day >= p_start) and (p_before is null or day < p_before)
  ) buckets
  group by day, internal, cloned
$$;
revoke execute on function maintenance.audio_history(boolean, date, date) from public, anon, authenticated;
grant execute on function maintenance.audio_history(boolean, date, date) to service_role;

create or replace function public.get_monthly_audio(
  p_include_internal boolean,
  p_start date default '-infinity',
  p_before date default 'infinity',
  p_counts_only boolean default false
)
returns table (
  audio_month date, files bigint, clones bigint, duration_seconds numeric,
  duration_count bigint, characters bigint, character_count bigint, longest_text bigint
)
language sql stable security invoker set search_path = ''
-- PostgREST applies this limit to the RPC. Measuring all retained text
-- for Wrapped can exceed the API's eight-second default.
set statement_timeout = '60s'
as $$
  select date_trunc('month', h.day::timestamp)::date,
         sum(h.files)::bigint, coalesce(sum(h.files) filter (where h.cloned), 0)::bigint,
         sum(h.duration_seconds), sum(h.duration_count)::bigint, sum(h.characters)::bigint,
         sum(h.character_count)::bigint, max(h.longest_text)
  from maintenance.audio_history(p_counts_only, p_start, p_before) h
  where h.day is not null and (p_include_internal or not h.internal)
  group by 1 order by 1
$$;
revoke execute on function public.get_monthly_audio(boolean, date, date, boolean)
  from public, anon, authenticated;
grant execute on function public.get_monthly_audio(boolean, date, date, boolean) to service_role;
