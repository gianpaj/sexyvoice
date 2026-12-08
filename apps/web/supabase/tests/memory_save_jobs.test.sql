-- Run with pnpm test:db after applying migrations to local Supabase.
begin;
set local search_path = public, extensions;
select plan(17);

select ok((select relrowsecurity from pg_catalog.pg_class where oid = 'public.memory_save_jobs'::regclass),
  'memory save jobs have RLS');
select ok(not has_table_privilege('anon', 'public.memory_save_jobs', 'SELECT,INSERT,UPDATE,DELETE')
  and not has_table_privilege('authenticated', 'public.memory_save_jobs', 'SELECT,INSERT,UPDATE,DELETE'),
  'callers cannot read or change memory save jobs');
select ok(not has_function_privilege('authenticated', 'public.claim_memory_save_job(integer)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.claim_memory_save_job(integer)', 'EXECUTE'),
  'callers cannot claim memory save jobs');
select ok(not has_function_privilege('authenticated', 'public.cancel_memory_saves(uuid)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.cancel_memory_saves(uuid)', 'EXECUTE'),
  'callers cannot cancel memory saves directly');

-- Jobs already on a developer's database would compete for claims. The
-- rollback restores them.
delete from public.memory_save_jobs;

insert into auth.users (id, aud, role, email) values
  ('11111111-1111-4111-8111-111111111111', 'authenticated', 'authenticated', 'memory-save@example.com'),
  ('55555555-5555-4555-8555-555555555555', 'authenticated', 'authenticated', 'memory-save-2@example.com');
insert into public.profiles (id, username) values
  ('11111111-1111-4111-8111-111111111111', 'memory-save'),
  ('55555555-5555-4555-8555-555555555555', 'memory-save-2')
on conflict (id) do nothing;
insert into public.voices (id, user_id, name, language, model, type) values
  ('22222222-2222-4222-8222-222222222222', '11111111-1111-4111-8111-111111111111',
   'Memory save fixture', 'en', 'grok-voice-think-fast-2.0', 'call');
-- The first user's older call (3333) and newer call (4444), and another
-- user's call (6666).
insert into public.call_sessions (id, user_id, model, voice_id, status, transcript) values
  ('33333333-3333-4333-8333-333333333333', '11111111-1111-4111-8111-111111111111',
   'grok-voice-think-fast-2.0', '22222222-2222-4222-8222-222222222222', 'completed',
   '{"messages": [{"role": "user", "content": "Call me Sam"}]}'),
  ('44444444-4444-4444-8444-444444444444', '11111111-1111-4111-8111-111111111111',
   'grok-voice-think-fast-2.0', '22222222-2222-4222-8222-222222222222', 'completed',
   '{"messages": [{"role": "user", "content": "Call me Samantha"}]}'),
  ('66666666-6666-4666-8666-666666666666', '55555555-5555-4555-8555-555555555555',
   'grok-voice-think-fast-2.0', '22222222-2222-4222-8222-222222222222', 'completed',
   '{"messages": [{"role": "user", "content": "Hi"}]}');

set local role service_role;
insert into public.memory_save_jobs (call_session_id, segments, created_at, run_after) values
  ('33333333-3333-4333-8333-333333333333',
   '[{"character_id": "__shared__", "language": "en", "start": 0, "end": 1}]',
   pg_catalog.now() - interval '3 minutes', pg_catalog.now() - interval '3 minutes'),
  ('44444444-4444-4444-8444-444444444444',
   '[{"character_id": "__shared__", "language": "en", "start": 0, "end": 1}]',
   pg_catalog.now() - interval '2 minutes', pg_catalog.now() - interval '2 minutes'),
  ('66666666-6666-4666-8666-666666666666',
   '[{"character_id": "__shared__", "language": "en", "start": 0, "end": 1}]',
   pg_catalog.now() - interval '1 minute', pg_catalog.now() - interval '1 minute');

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
  $$ select call_session_id, user_id, attempts, messages from public.claim_memory_save_job(600) $$,
  $$ values ('33333333-3333-4333-8333-333333333333'::uuid,
             '11111111-1111-4111-8111-111111111111'::uuid, 1,
             '[{"role": "user", "content": "Call me Sam"}]'::jsonb) $$,
  'a claim leases the oldest due job with its call transcript'
);
select results_eq(
  $$ select call_session_id from public.claim_memory_save_job(600) $$,
  $$ values ('66666666-6666-4666-8666-666666666666'::uuid) $$,
  'another user''s save runs alongside'
);
select is_empty(
  $$ select * from public.claim_memory_save_job(600) $$,
  'a newer call waits for the same user''s older save, and a leased job is not claimed again'
);

select throws_ok(
  $$ update public.memory_save_jobs set leased_until = null
       where call_session_id = '33333333-3333-4333-8333-333333333333' $$,
  '23514', null,
  'a running job always has a lease'
);

update public.memory_save_jobs
  set lease_id = '99999999-9999-4999-8999-999999999999',
      leased_until = pg_catalog.now() - interval '1 second'
  where call_session_id = '33333333-3333-4333-8333-333333333333';
select results_eq(
  $$ select call_session_id, attempts, lease_id <> '99999999-9999-4999-8999-999999999999'
       from public.claim_memory_save_job(600) $$,
  $$ values ('33333333-3333-4333-8333-333333333333'::uuid, 2, true) $$,
  'an expired lease lets another processor take the job over under a new lease'
);

update public.memory_save_jobs
  set status = 'failed', lease_id = null, leased_until = null
  where call_session_id = '33333333-3333-4333-8333-333333333333';
select results_eq(
  $$ select call_session_id from public.claim_memory_save_job(600) $$,
  $$ values ('44444444-4444-4444-8444-444444444444'::uuid) $$,
  'a failed save does not hold back the user''s newer calls'
);
select is_empty(
  $$ select * from public.claim_memory_save_job(600) $$,
  'a failed save is never claimed'
);

update public.memory_save_jobs
  set status = 'pending', lease_id = null, leased_until = null,
      run_after = pg_catalog.now() + interval '1 minute'
  where call_session_id = '44444444-4444-4444-8444-444444444444';
select is_empty(
  $$ select * from public.claim_memory_save_job(600) $$,
  'a retry waits for its time'
);

select is(
  public.cancel_memory_saves('11111111-1111-4111-8111-111111111111'),
  2,
  'cancelling a user''s saves deletes their jobs, failed ones too'
);
select results_eq(
  $$ select call_session_id from public.memory_save_jobs $$,
  $$ values ('66666666-6666-4666-8666-666666666666'::uuid) $$,
  'cancelling leaves other users'' saves'
);

reset role;
insert into public.memory_save_jobs (call_session_id, segments) values
  ('33333333-3333-4333-8333-333333333333', '[]');
delete from public.call_sessions where id = '33333333-3333-4333-8333-333333333333';
select is_empty(
  $$ select * from public.memory_save_jobs
       where call_session_id = '33333333-3333-4333-8333-333333333333' $$,
  'deleting the call deletes its memory save job'
);

select * from finish();
rollback;
