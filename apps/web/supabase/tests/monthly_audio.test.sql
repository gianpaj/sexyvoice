begin;
set local time zone 'America/Los_Angeles';
select plan(6);

select ok((select 'statement_timeout=60s' = any(proconfig)
           from pg_proc where oid = 'public.get_monthly_audio(boolean,date,date,boolean)'::regprocedure),
          'PostgREST allows a minute for the full Wrapped measurement');

insert into maintenance.audio_daily_totals values
  ('1999-12-31', false, false, 'deleted', 10, 0, 0, 0, 0, 0),
  ('2000-01-01', false, true, 'deleted', 2, 4, 1, 8, 2, 5),
  ('2000-01-01', false, true, 'recovered', 1, 0, 0, 0, 0, 0),
  ('2000-12-15', true, true, 'deleted', 7, 0, 0, 0, 0, 0);
insert into public.audio_files
  (voice_id, storage_key, created_at, duration, text_content, url, model, status)
select (select id from public.voices limit 1), key, created, 2, 'a🤖', key, 'test', 'active'
from (values
  ('period/end', '2000-12-15 23:59:59+00'::timestamptz),
  ('period/next', '2000-12-16 00:00+00')
) files(key, created);

select ok(not has_function_privilege('authenticated', 'public.get_monthly_audio(boolean,date,date,boolean)', 'execute')
      and not has_function_privilege('anon', 'public.get_monthly_audio(boolean,date,date,boolean)', 'execute')
      and not has_function_privilege('authenticated', 'maintenance.audio_history(boolean,date,date)', 'execute'),
      'browser roles cannot read historical totals');
select ok(not has_table_privilege('service_role','maintenance.audio_daily_totals','select')
      and not has_table_privilege('service_role','maintenance.internal_users','select'),
      'server has no direct archive or internal view access');

set local role service_role;
select results_eq(
  $$select * from public.get_monthly_audio(false,'2000-01-01','2000-12-16')$$,
  $$values ('2000-01-01'::date,3::bigint,3::bigint,4::numeric,1::bigint,8::bigint,2::bigint,5::bigint),
           ('2000-12-01',1,0,2,1,3,1,3)$$,
  'external totals combine both archive sources and retained files within UTC bounds');
select is((select sum(files) from public.get_monthly_audio(true,'2000-01-01','2000-12-16')),
          11::numeric, 'Wrapped can include internal files');
select is((select sum(files) from public.get_monthly_audio(false,p_before=>'2000-12-16',p_counts_only=>true)
           where audio_month between '2000-01-01' and '2000-12-01'),4::numeric,
          'daily counts agree with the external export for the same months');
reset role;
select * from finish();
rollback;
