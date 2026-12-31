set search_path = '';

-- Only aggregates survive the 45-day free-account cleanup.
create table maintenance.audio_daily_totals (
  day date not null,
  internal boolean not null,
  cloned boolean not null,
  origin text not null check (origin in ('deleted', 'recovered')),
  files bigint not null check (files > 0),
  duration_seconds numeric not null check (duration_seconds >= 0),
  duration_count bigint not null check (duration_count between 0 and files),
  characters bigint not null check (characters >= 0),
  character_count bigint not null check (character_count between 0 and files),
  longest_text bigint not null check (longest_text between 0 and characters),
  primary key (day, internal, cloned, origin)
);
alter table maintenance.audio_daily_totals enable row level security;
revoke all on maintenance.audio_daily_totals from public, anon, authenticated, service_role;

-- Keep the classifications in sync with INTERNAL_USER_EMAILS and VOICE_CLONING_MODELS.
create function maintenance.is_internal_user(owner_id uuid)
returns boolean language sql stable security invoker set search_path = ''
as $$
  select exists (
    select from public.profiles
    where id = owner_id and username in ('gianpa@gmail.com', 'alex.kostinskyi@gmail.com')
  )
$$;

create function maintenance.is_clone_model(model text)
returns boolean language sql immutable security invoker set search_path = ''
as $$
  select coalesce(model in (
    'resemble-ai/chatterbox-multilingual', 'resemble-ai/chatterbox',
    'voxtral-mini-tts-2603', 'voxtral-mini-tts-3-0', 'voxtral-mini-tts-3-1',
    'inworld-tts-2'
  ), false)
$$;

-- JavaScript string.length counts a supplementary code point as two UTF-16 units.
create function maintenance.text_length(content text)
returns integer language sql immutable strict security invoker set search_path = ''
as $$
  select length(regexp_replace(content, '[\U00010000-\U0010ffff]', 'xx', 'g'))
$$;

create function maintenance.audio_measurements(f public.audio_files)
returns table (day date, internal boolean, cloned boolean, seconds numeric, chars integer)
language sql stable security invoker set search_path = ''
as $$
  select (f.created_at at time zone 'UTC')::date,
         maintenance.is_internal_user(f.user_id),
         maintenance.is_clone_model(f.model),
         case when f.duration > 0 and f.duration < 'Infinity'::float then f.duration::numeric end,
         maintenance.text_length(f.text_content)
$$;

create function maintenance.archive_expired_audio()
returns void language sql volatile security invoker set search_path = ''
as $$
  with removed as (
    delete from public.audio_files f
    using public.profiles p
    where f.user_id = p.id and f.created_at < now() - interval '45 days'
      and not exists (
        select from public.credit_transactions t
        where t.user_id = p.id and t.type in ('purchase', 'topup')
      )
    returning f as file
  )
  insert into maintenance.audio_daily_totals as a
    (day, internal, cloned, origin, files, duration_seconds, duration_count,
     characters, character_count, longest_text)
  select day, internal, cloned, 'deleted', count(*), coalesce(sum(seconds), 0), count(seconds),
         coalesce(sum(chars), 0), count(chars), coalesce(max(chars), 0)
  from removed cross join lateral maintenance.audio_measurements(removed.file)
  group by day, internal, cloned
  order by day, internal, cloned
  on conflict (day, internal, cloned, origin) do update set
    files = a.files + excluded.files,
    duration_seconds = a.duration_seconds + excluded.duration_seconds,
    duration_count = a.duration_count + excluded.duration_count,
    characters = a.characters + excluded.characters,
    character_count = a.character_count + excluded.character_count,
    longest_text = greatest(a.longest_text, excluded.longest_text)
$$;

-- A single snapshot sees each file either before or after its deletion.
create function maintenance.audio_history()
returns table (
  day date, internal boolean, cloned boolean, files bigint,
  duration_seconds numeric, duration_count bigint, characters bigint,
  character_count bigint, longest_text bigint
)
language sql stable security invoker set search_path = ''
as $$
  select day, internal, cloned, sum(files)::bigint, sum(duration_seconds),
         sum(duration_count)::bigint, sum(characters)::bigint, sum(character_count)::bigint,
         max(longest_text)
  from (
    select m.day, m.internal, m.cloned, count(*) as files,
           coalesce(sum(m.seconds), 0) as duration_seconds, count(m.seconds) as duration_count,
           coalesce(sum(m.chars), 0) as characters, count(m.chars) as character_count,
           coalesce(max(m.chars), 0)::bigint as longest_text
    from public.audio_files f cross join lateral maintenance.audio_measurements(f) m
    group by m.day, m.internal, m.cloned
    union all
    select day, internal, cloned, files, duration_seconds, duration_count,
           characters, character_count, longest_text
    from maintenance.audio_daily_totals
  ) buckets
  group by day, internal, cloned
$$;

revoke execute on function maintenance.archive_expired_audio(), maintenance.audio_history(),
  maintenance.audio_measurements(public.audio_files), maintenance.is_internal_user(uuid),
  maintenance.is_clone_model(text), maintenance.text_length(text)
from public, anon, authenticated, service_role;

-- Once a batch is archived, unmatched events can no longer be recovered safely.
-- Leave fresh installs running and never reactivate a paused job.
select cron.alter_job(jobid,
  command := 'select maintenance.archive_expired_audio()',
  active := active and not exists (select from public.audio_files)
                   and not exists (select from public.usage_events))
from cron.job where jobname = 'delete-old-free-user-audio-files';
