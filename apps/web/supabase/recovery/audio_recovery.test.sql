begin;
set local time zone 'America/Los_Angeles';
select plan(16);

truncate maintenance.audio_daily_totals;
-- Keep the operator's preview output out of the TAP stream.
\o /dev/null
\ir recover-audio-history.sql
\o
select cron.alter_job(jobid, active := true)
from cron.job where jobname = 'delete-old-free-user-audio-files';
select throws_ok($$select pg_temp.recover_audio_history()$$,
  'P0001', 'Pause the audio hard-delete job before recovery.', 'active cleanup blocks recovery');
select cron.alter_job(jobid, active := false)
from cron.job where jobname = 'delete-old-free-user-audio-files';

select is(pg_temp.recover_audio_history(), 0::bigint, 'empty history adds no files');
select is_empty('select from maintenance.audio_daily_totals', 'empty recovery needs no placeholder row');

insert into maintenance.audio_daily_totals
values ('2000-01-01', false, false, 'deleted', 1, 0, 0, 0, 0, 0);
select throws_ok($$select pg_temp.recover_audio_history()$$,
  'P0001', 'Audio archive is nonempty. Recovery could double count deleted files.',
  'archived deletions prevent overlapping recovery');
truncate maintenance.audio_daily_totals;

create temp table fixture as
select gen_random_uuid() as owner_id, gen_random_uuid() as other_id;
insert into auth.users (id, email, created_at, raw_app_meta_data)
select id, id || '@example.test', now(), '{"provider":"email"}'
from (select owner_id as id from fixture union all select other_id from fixture) u;

insert into public.audio_files
  (id, user_id, voice_id, storage_key, duration, text_content, url, model, created_at, status, deleted_at)
select md5(label)::uuid, owner_id, (select id from public.voices limit 1), label,
  2, 'text', 'test', 'test', '2000-01-31 23:59+00', 'deleted', now()
from fixture cross join (values ('matched'), ('file_only')) f(label);

insert into public.usage_events
  (user_id, source_id, source_type, unit, quantity, credits_used, occurred_at, metadata)
select case when other then other_id else owner_id end, md5(label)::uuid,
       source::public.usage_source_type, unit::public.usage_unit_type,
       quantity, 10, '2000-02-01 02:00+02', meta::jsonb
from fixture cross join (values
  ('matched', false, 'tts', 'chars', 4, '{}'),
  ('tts', false, 'tts', 'chars', 20, '{"duration":"-1"}'),
  ('tts', false, 'tts', 'chars', 20, '{"duration":"-1"}'),
  ('speech', false, 'api_tts', 'chars', 8, '{}'),
  ('clone', false, 'voice_cloning', 'operation', 1, '{"audioDuration":1.5,"textLength":6}'),
  ('clone', false, 'audio_processing', 'secs', 12, '{}'),
  ('sample', false, 'voice_cloning', 'chars', 9, '{"operation":"saved_voice_sample"}'),
  ('ambiguous', false, 'voice_cloning', 'operation', 1, '{"referenceAudioOriginalDurationSeconds":22}'),
  ('failed', false, 'tts', 'chars', 5, '{"status":"failed"}'),
  ('conflict', false, 'tts', 'chars', 7, '{}'),
  ('conflict', true, 'api_tts', 'chars', 7, '{}'),
  (null, false, 'tts', 'chars', 40, '{}')
) e(label, other, source, unit, quantity, meta);

update public.profiles set username = 'gianpa@gmail.com' where id = (select other_id from fixture);
insert into public.usage_events
  (user_id, source_id, source_type, unit, quantity, credits_used, occurred_at, input_chars, duration_seconds)
select other_id, gen_random_uuid(), 'api_tts', 'chars', 13, 10, '2000-03-01 01:00+00', 12, 2.5
from fixture;

create temp table preview as
select outcome, sum(records)::bigint as n from pg_temp.audio_recovery_preview
where day in ('2000-01-31', '2000-02-01') group by outcome;
select set_eq('select * from preview',
  $$values ('matched', 1::bigint), ('file_only', 1), ('duplicate', 1), ('recoverable', 3),
           ('excluded', 3), ('conflict', 2), ('missing_id', 1)$$,
  'cross-month matching, conflicts and unsupported events are visible');
create function pg_temp.block_recovery() returns trigger language plpgsql as $$
begin
  raise exception 'cannot archive recovery';
end;
$$;
create trigger block_recovery after insert on maintenance.audio_daily_totals
for each row execute function pg_temp.block_recovery();
select throws_ok('select pg_temp.recover_audio_history()', 'P0001', 'cannot archive recovery',
  'failure aborts the recovery statement');
select is_empty('select 1 from maintenance.audio_daily_totals', 'failed recovery leaves no partial totals');
drop trigger block_recovery on maintenance.audio_daily_totals;
select is(pg_temp.recover_audio_history(), 4::bigint, 'recovery returns the total across all groups');
select results_eq(
  $$select files, characters, duration_seconds from maintenance.audio_history()
    where day = '2000-03-01' and internal and not cloned$$,
  $$values (1::bigint, 12::bigint, 2.5::numeric)$$,
  'recover internal API speech with its measured characters and duration'
);
select is_empty('select from pg_temp.audio_recovery_preview',
  'the preview closes once unmatched events can include archived files');
select results_eq(
  $$select cloned, files, duration_seconds, duration_count, characters, character_count, longest_text
    from maintenance.audio_daily_totals where day = '2000-02-01' and origin = 'recovered' order by cloned$$,
  $$values (false, 2::bigint, 0::numeric, 0::bigint, 28::bigint, 2::bigint, 20::bigint),
           (true, 1, 1.5, 1, 6, 1, 6)$$,
  'count individual speech and clone generations with known measurements only');
select is((select sum(files) from maintenance.audio_history() where day = '2000-01-31'), 2::numeric,
  'both hidden files count on the original UTC date');
select is((select sum(files) from maintenance.audio_history() where day = '2000-02-01'), 3::numeric,
  'recovered files contribute to history');
select is(pg_temp.recover_audio_history(), 0::bigint, 'reruns add nothing');
select is((select sum(files) from maintenance.audio_daily_totals where origin = 'recovered'),
  4::numeric, 'the recovered rows themselves mark completion');
select is((select sum(files) from maintenance.audio_history() where day = '2000-02-01'), 3::numeric,
  'rerunning preserves totals');

select * from finish();
rollback;
