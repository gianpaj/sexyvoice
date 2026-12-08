-- Run with pnpm test:db after applying migrations to local Supabase.
begin;
set local search_path = public, extensions;
select no_plan();

select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'public.memory_save_jobs'::regclass),
  'memory save jobs have RLS');
select ok(not has_table_privilege('anon', 'public.memory_save_jobs', 'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated', 'public.memory_save_jobs', 'SELECT,INSERT,UPDATE,DELETE'),
  'callers cannot read or change memory save jobs');
select ok(not has_function_privilege('authenticated', 'public.claim_memory_save_job(integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.claim_memory_save_job(integer)', 'EXECUTE'),
  'callers cannot claim memory save jobs');

insert into auth.users (id, aud, role, email) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'memory-save@example.com');
insert into public.profiles (id, username) values
  ('11111111-1111-4111-8111-111111111111', 'memory-save')
on conflict (id) do nothing;
insert into public.voices (id, user_id, name, language, model, type) values
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111',
   'Memory save fixture', 'en', 'grok-voice-think-fast-2.0', 'call');
insert into public.call_sessions (id, user_id, model, voice_id, status, transcript) values
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
   'grok-voice-think-fast-2.0', '22222222-2222-4222-8222-222222222222', 'completed',
   '{"messages": [{"role": "user", "content": "Call me Sam"}]}');

set local role service_role;
insert into public.memory_save_jobs (call_session_id, segments) values
  ('33333333-3333-4333-8333-333333333333',
   '[{"character_id": "__shared__", "language": "en", "start": 0, "end": 1}]');

select throws_ok(
  $$ select * from public.claim_memory_save_job(null) $$,
  '22023', 'p_lease_seconds must be positive',
  'a claim without a lease is rejected'
);
select throws_ok(
  $$ select * from public.claim_memory_save_job(0) $$,
  '22023', 'p_lease_seconds must be positive',
  'a claim whose lease expires at once is rejected'
);

select results_eq(
  $$ select user_id, attempts, messages from public.claim_memory_save_job(600) $$,
  $$ values ('11111111-1111-4111-8111-111111111111'::uuid, 1,
             '[{"role": "user", "content": "Call me Sam"}]'::jsonb) $$,
  'a claim leases the due job with its call transcript'
);
select is_empty(
  $$ select * from public.claim_memory_save_job(600) $$,
  'a leased job cannot be claimed again'
);
select throws_ok(
  $$ update public.memory_save_jobs set leased_until = null
       where call_session_id = '33333333-3333-4333-8333-333333333333' $$,
  '23514', null,
  'a running job always has a lease'
);

update public.memory_save_jobs set leased_until = pg_catalog.now() - interval '1 second';
select results_eq(
  $$ select attempts from public.claim_memory_save_job(600) $$,
  $$ values (2) $$,
  'an expired lease lets another processor take the job over'
);

update public.memory_save_jobs
  set status = 'pending', run_after = pg_catalog.now() + interval '1 minute';
select is_empty(
  $$ select * from public.claim_memory_save_job(600) $$,
  'a retry waits for its time'
);

reset role;
delete from public.call_sessions where id = '33333333-3333-4333-8333-333333333333';
select is_empty(
  $$ select * from public.memory_save_jobs $$,
  'deleting the call deletes its memory save job'
);

select * from finish();
rollback;
