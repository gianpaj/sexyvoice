begin;
select plan(6);

alter table public.speech_generation_jobs
  alter constraint speech_generation_jobs_user_id_fkey deferrable initially deferred;

insert into public.speech_generation_jobs (id, user_id, script, language, voice_id, voice_name, model)
values
  ('10000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
   'Owner one script.', 'en', '30000000-0000-4000-8000-000000000001', 'kore', 'gpro31'),
  ('10000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000002',
   'Owner two script.', 'en', '30000000-0000-4000-8000-000000000001', 'eve', 'xai');

select throws_ok(
  $$ insert into public.speech_generation_jobs
       (id, user_id, script, language, voice_id, voice_name, model)
     select '10000000-0000-4000-8000-000000000003', user_id, script, language,
            voice_id, voice_name, model
     from public.speech_generation_jobs where id = '10000000-0000-4000-8000-000000000001' $$,
  '23505', 'duplicate key value violates unique constraint "speech_generation_jobs_one_active_per_user"',
  'an owner can have only one queued or running render'
);

set local role anon;
select throws_ok(
  $$ select script from public.speech_generation_jobs $$,
  '42501', 'permission denied for table speech_generation_jobs',
  'anonymous users cannot read scripts'
);
reset role;

set local request.jwt.claims =
  '{"role":"authenticated","sub":"20000000-0000-4000-8000-000000000001"}';
set local role authenticated;

select results_eq(
  $$ select script from public.speech_generation_jobs $$,
  $$ values ('Owner one script.'::text) $$,
  'owners can read their own render only'
);
select is_empty(
  $$ select id from public.speech_generation_jobs where id = '10000000-0000-4000-8000-000000000002' $$,
  'knowing a job ID does not bypass ownership'
);
select throws_ok(
  $$ update public.speech_generation_jobs set status = 'succeeded' $$,
  '42501', 'permission denied for table speech_generation_jobs',
  'only the server can update a job'
);
select throws_ok(
  $$ insert into public.speech_generation_jobs (script) values ('A new script') $$,
  '42501', 'permission denied for table speech_generation_jobs',
  'clients must use the preview entry point to enqueue'
);
reset role;

select * from finish();
rollback;
