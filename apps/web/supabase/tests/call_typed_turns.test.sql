begin;
set local search_path = public, extensions;
select plan(17);

insert into auth.users (id, aud, role, email) values
  ('10101010-1010-4010-8010-101010101010', 'authenticated', 'authenticated', 'typed-turns@example.test');
insert into public.profiles (id, username) values
  ('10101010-1010-4010-8010-101010101010', 'typed-turns')
  on conflict (id) do nothing;
insert into public.voices (id, user_id, name, language, model, type) values
  ('30303030-3030-4030-8030-303030303030', '10101010-1010-4010-8010-101010101010',
   'Typed turns fixture', 'en', 'grok-voice-think-fast-2.0', 'call');

select ok(not has_column_privilege('authenticated', 'public.call_sessions', 'typed_turns', 'UPDATE'),
  'the browser cannot change a typed-turn count');
select ok(not has_column_privilege('authenticated', 'public.call_sessions', 'typed_turns_version', 'UPDATE'),
  'the browser cannot change a counting version');

set local role service_role;
insert into public.conversations (id, user_id, character_name, language, uses_default_character)
  values ('60606060-6060-4060-8060-606060606061', '10101010-1010-4010-8010-101010101010',
    'Example', 'en', true);
insert into public.call_sessions (id, user_id, model, voice_id, conversation_id, livekit_room_name)
  values ('80808080-8080-4080-8080-808080808081', '10101010-1010-4010-8010-101010101010',
    'inworld-tts', '30303030-3030-4030-8030-303030303030',
    '60606060-6060-4060-8060-606060606061', 'voice-chat-typed-a');

prepare typed_turn(text, text) as select public.append_voice_call_message(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061',
  'voice-chat-typed-a', $1, 'user', $2, false);
prepare spoken_turn(text, text, text) as select public.append_voice_call_message(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061',
  'voice-chat-typed-a', $1, $2, $3, false);
prepare typed_count as select typed_turns from public.call_sessions
  where id = '80808080-8080-4080-8080-808080808081';

select results_eq($$select typed_turns, typed_turns_version from public.call_sessions
  where id = '80808080-8080-4080-8080-808080808081'$$,
  $$values (0, 1::smallint)$$, 'a new call starts with no typed turns under counting version 1');

execute spoken_turn('item_speech_1', 'user', 'Hello by voice');
execute spoken_turn('item_reply_1', 'assistant', 'Hi there');
select results_eq('execute typed_count', $$values (0)$$, 'speech and replies are not typed turns');

execute typed_turn('typed:aaaaaaaa-0000-4000-8000-000000000001', 'Hello by text');
select results_eq('execute typed_count', $$values (1)$$, 'a saved typed turn counts');

execute typed_turn('typed:aaaaaaaa-0000-4000-8000-000000000001', 'Hello by text');
select results_eq('execute typed_count', $$values (1)$$, 'a retried save of the same turn counts once');

execute spoken_turn('item_speech_2', 'user', 'Back to voice');
execute typed_turn('typed:aaaaaaaa-0000-4000-8000-000000000002', 'Text again');
select results_eq('execute typed_count', $$values (2)$$, 'mixed speech and text counts only the typed turns');

select results_eq($$select count(*)::int from public.conversation_messages
  where conversation_id = '60606060-6060-4060-8060-606060606061'$$,
  $$values (5)$$, 'counting adds no message rows');

prepare ordered_typed as select public.insert_voice_call_message_before(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061',
  'voice-chat-typed-a', 'typed:aaaaaaaa-0000-4000-8000-000000000003', 'user', 'Ordered',
  false, 'typed:aaaaaaaa-0000-4000-8000-000000000002');
execute ordered_typed;
execute ordered_typed;
select results_eq('execute typed_count', $$values (3)$$, 'an ordered save counts once too');

update public.call_sessions set status = 'completed'
  where id = '80808080-8080-4080-8080-808080808081';
select throws_ok($$execute typed_turn('typed:aaaaaaaa-0000-4000-8000-000000000004', 'Late')$$,
  'P0002', null, 'a turn after the call ends is rejected');
select results_eq('execute typed_count', $$values (3)$$, 'a rejected turn does not count');

-- A call that started before counting existed keeps an unknown count.
insert into public.call_sessions (id, user_id, model, voice_id, conversation_id, livekit_room_name,
    typed_turns, typed_turns_version)
  values ('80808080-8080-4080-8080-808080808082', '10101010-1010-4010-8010-101010101010',
    'inworld-tts', '30303030-3030-4030-8030-303030303030',
    '60606060-6060-4060-8060-606060606061', 'voice-chat-typed-b', null, null);
select lives_ok($$select public.append_voice_call_message(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061',
  'voice-chat-typed-b', 'typed:bbbbbbbb-0000-4000-8000-000000000001', 'user', 'Old call', false)$$,
  'a call without a count still saves typed turns');
select results_eq($$select typed_turns, typed_turns_version from public.call_sessions
  where id = '80808080-8080-4080-8080-808080808082'$$,
  $$values (null::integer, null::smallint)$$, 'a call without a count stays unknown');
select throws_ok($$update public.call_sessions set typed_turns_version = 1
  where id = '80808080-8080-4080-8080-808080808082'$$,
  '23514', null, 'a counting version needs a count');
update public.call_sessions set status = 'completed'
  where id = '80808080-8080-4080-8080-808080808082';

-- A JS call holds a lease and has no billing row to count on.
select public.open_voice_call(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061', true, 'js-typed-room');
select lives_ok($$select public.append_voice_call_message(
  '10101010-1010-4010-8010-101010101010', '60606060-6060-4060-8060-606060606061',
  'js-typed-room', 'typed:cccccccc-0000-4000-8000-000000000001', 'user', 'JS turn', false)$$,
  'a leased call without a billing row saves typed turns');
delete from public.voice_conversation_leases where room_name = 'js-typed-room';

delete from public.conversations where id = '60606060-6060-4060-8060-606060606061';
select results_eq($$select typed_turns, livekit_room_name, conversation_id from public.call_sessions
  where id = '80808080-8080-4080-8080-808080808081'$$,
  $$values (3, 'voice-chat-typed-a', null::uuid)$$,
  'deleting the thread keeps the count and the linked room');

select public.erase_account_conversations('10101010-1010-4010-8010-101010101010');
update public.call_sessions set transcript = '[]'::jsonb
  where user_id = '10101010-1010-4010-8010-101010101010';
select results_eq('execute typed_count', $$values (3)$$, 'account erasure keeps the count');

select * from finish();
rollback;
