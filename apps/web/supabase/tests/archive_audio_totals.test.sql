begin;
set local time zone 'America/Los_Angeles';
select plan(13);

select results_eq(
  $$select schedule, command from cron.job where jobname = 'delete-old-free-user-audio-files'$$,
  $$values ('47 3 * * *', 'select maintenance.archive_expired_audio()')$$,
  'the existing hard-delete job archives each batch'
);
select ok(not has_table_privilege('authenticated', 'maintenance.audio_daily_totals', 'select')
          and not has_table_privilege('service_role', 'maintenance.audio_daily_totals', 'insert')
          and not has_function_privilege('anon', 'maintenance.audio_history(boolean,date,date)', 'execute'),
          'only maintenance can access the archive');

create temp table owners as select n, gen_random_uuid() id from generate_series(1,4) n;
insert into auth.users (id, email, created_at)
select id, id || '@example.test', now() from owners;
update public.profiles set username = 'gianpa@gmail.com' where id = (select id from owners where n = 3);
insert into public.credit_transactions (user_id, type, amount, description, reference_id)
select id, 'topup', 100, 'test', 'archive-test' from owners where n = 2;
insert into public.credit_transactions (user_id, type, amount, description, reference_id)
select id, 'purchase', 100, 'test', 'archive-sub' from owners where n = 4;

insert into public.audio_files
  (user_id, voice_id, storage_key, created_at, duration, text_content, url, model, status, deleted_at)
select o.id, (select id from public.voices limit 1), key, created, seconds, content, key, model,
       case when key = 'archive/hidden' then 'deleted' else 'active' end,
       case when key = 'archive/hidden' then now() end
from (values
  (1, 'archive/hidden', '2000-02-01 00:01+00'::timestamptz, 1.5, 'a🤖', 'test'),
  (1, 'archive/unknown', '2000-02-01 00:03+00', 0, '¡Hola!', 'test'),
  (1, 'archive/clone', '2000-01-31 23:59+00', 2, 'abc', 'inworld-tts-2'),
  (1, 'archive/recent', now() - interval '45 days', 1, 'new', 'test'),
  (2, 'archive/paid', '2000-02-01 02:00+00', 2, 'paid', 'test'),
  (3, 'archive/internal', '2000-02-01 03:00+00', 3, 'internal', 'test'),
  (4, 'archive/subscriber', '2000-02-02 03:00+00', 3, 'subscriber', 'test'),
  (null, 'archive/unowned', '2000-02-01 04:00+00', 1, 'free', 'test')
) files(n, key, created, seconds, content, model) left join owners o using (n);

create temp table before_cleanup as select * from maintenance.audio_history();
select is((select files from before_cleanup where day = '2000-02-01' and not internal and not cloned),
          4::bigint, 'hidden and unowned audio count before cleanup');

create function pg_temp.block_archive() returns trigger language plpgsql as $$
begin
  raise exception 'archive unavailable';
end;
$$;
create trigger block_archive before insert on maintenance.audio_daily_totals
for each row execute function pg_temp.block_archive();
select throws_ok('select maintenance.archive_expired_audio()', 'P0001', 'archive unavailable',
                 'an archive failure aborts cleanup');
drop trigger block_archive on maintenance.audio_daily_totals;
select is((select count(*) from public.audio_files where storage_key like 'archive/%'),
          8::bigint, 'failed archival rolls back deletion');

select maintenance.archive_expired_audio();
select results_eq(
  $$select storage_key from public.audio_files where storage_key like 'archive/%' order by storage_key$$,
  $$values ('archive/paid'), ('archive/recent'), ('archive/subscriber'), ('archive/unowned')$$,
  'retain paid, exactly 45-day-old and unowned audio'
);
select results_eq(
  $$select files, duration_seconds, duration_count, characters, character_count, longest_text
    from maintenance.audio_daily_totals
    where day = '2000-02-01' and not internal and not cloned and origin = 'deleted'$$,
  $$values (2::bigint, 1.5, 1::bigint, 9::bigint, 2::bigint, 6::bigint)$$,
  'count UTF-16 units and exclude unknown duration from coverage'
);
select is((select files from maintenance.audio_daily_totals where day = '2000-01-31' and cloned),
          1::bigint, 'cloned audio uses its original UTC day');
select is((select files from maintenance.audio_daily_totals where day = '2000-02-01' and internal),
          1::bigint, 'internal accounts remain a separate audience');
select set_eq('select * from maintenance.audio_history()', 'select * from before_cleanup',
              'totals match across deletion');
select maintenance.archive_expired_audio();
select set_eq('select * from maintenance.audio_history()', 'select * from before_cleanup',
              'retry adds nothing');

update public.audio_files set created_at = '2000-02-01 05:00+00' where storage_key = 'archive/recent';
select maintenance.archive_expired_audio();
select results_eq(
  $$select files, duration_seconds, duration_count, characters, character_count, longest_text
    from maintenance.audio_daily_totals
    where day = '2000-02-01' and not internal and not cloned and origin = 'deleted'$$,
  $$values (3::bigint, 2.5, 2::bigint, 12::bigint, 3::bigint, 6::bigint)$$,
  'a later batch adds measurements and keeps the longest text'
);

insert into maintenance.audio_daily_totals
values ('2000-02-01', false, false, 'recovered', 1, 0, 0, 0, 0, 0);
select is((select files from maintenance.audio_history() where day = '2000-02-01' and not internal and not cloned),
          6::bigint, 'read retained, deleted and recovered generations together');
select * from finish();
rollback;
