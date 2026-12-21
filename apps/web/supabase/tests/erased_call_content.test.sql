begin;
set local search_path = public, extensions;
select plan(10);

insert into auth.users (id, aud, role, email) values
  ('51515151-5151-4151-8151-515151515151', 'authenticated', 'authenticated', 'erase-running-call@example.test'),
  ('52525252-5252-4252-8252-525252525252', 'authenticated', 'authenticated', 'keep-call@example.test');
insert into public.voices (id, user_id, name, language, model, type) values
  ('59595959-5959-4959-8959-595959595959', '51515151-5151-4151-8151-515151515151',
   'Erased call fixture', 'en', 'grok-voice-think-fast-2.0', 'call');

select ok(not has_function_privilege('authenticated', 'public.call_session_erased(uuid)', 'EXECUTE'),
  'the browser cannot probe erasures');

set local role service_role;
-- Within one test transaction now() is fixed, so start times are explicit.
insert into public.call_sessions (id, user_id, model, voice_id, started_at, transcript) values
  ('53535353-5353-4353-8353-535353535353', '51515151-5151-4151-8151-515151515151',
   'grok-voice-think-fast-2.0', '59595959-5959-4959-8959-595959595959',
   pg_catalog.clock_timestamp() - interval '1 hour', '{"messages":[{"role":"user","content":"Before."}]}'),
  ('54545454-5454-4454-8454-545454545454', '52525252-5252-4252-8252-525252525252',
   'grok-voice-think-fast-2.0', '59595959-5959-4959-8959-595959595959',
   pg_catalog.clock_timestamp() - interval '1 hour', '{"messages":[{"role":"user","content":"Keep."}]}');

select is(public.call_session_erased('53535353-5353-4353-8353-535353535353'), false,
  'a call is not erased before its account is');
select public.erase_account_conversations('51515151-5151-4151-8151-515151515151');
select ok((select erased_at is not null from public.account_conversation_erasures
  where user_id = '51515151-5151-4151-8151-515151515151'), 'erasure records when it happened');
select is(public.call_session_erased('53535353-5353-4353-8353-535353535353'), true,
  'a call running at erasure is erased');
select is(public.call_session_erased('54545454-5454-4454-8454-545454545454'), false,
  'other accounts are unaffected');

-- The running call checkpoints its transcript, then ends with billing, long
-- after the 10-minute write block has expired.
update public.account_conversation_erasures
  set blocked_until = pg_catalog.clock_timestamp() - interval '1 second'
  where user_id = '51515151-5151-4151-8151-515151515151';
update public.call_sessions
  set transcript = '{"messages":[{"role":"user","content":"Restored."}]}'
  where id = '53535353-5353-4353-8353-535353535353';
select is((select transcript from public.call_sessions where id = '53535353-5353-4353-8353-535353535353'),
  '[]'::jsonb, 'a late checkpoint cannot restore the erased transcript');
update public.call_sessions
  set transcript = '{"messages":[{"role":"user","content":"Final."}]}',
      status = 'completed', credits_used = 1500
  where id = '53535353-5353-4353-8353-535353535353';
select is((select credits_used from public.call_sessions where id = '53535353-5353-4353-8353-535353535353'),
  1500, 'the final billing update still lands');
select is((select transcript from public.call_sessions where id = '53535353-5353-4353-8353-535353535353'),
  '[]'::jsonb, 'the final transcript stays erased');

insert into public.call_sessions (id, user_id, model, voice_id, started_at) values
  ('55555555-5555-4555-8555-555555555555', '51515151-5151-4151-8151-515151515151',
   'grok-voice-think-fast-2.0', '59595959-5959-4959-8959-595959595959',
   pg_catalog.clock_timestamp() + interval '1 second');
update public.call_sessions
  set transcript = '{"messages":[{"role":"user","content":"New call."}]}'
  where id = '55555555-5555-4555-8555-555555555555';
select is((select transcript->'messages'->0->>'content' from public.call_sessions
  where id = '55555555-5555-4555-8555-555555555555'), 'New call.', 'a call started after erasure keeps its transcript');
select is(public.call_session_erased('55555555-5555-4555-8555-555555555555'), false,
  'a call started after erasure can save memories');

select * from finish();
rollback;
