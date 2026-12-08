begin;
set local search_path = public, extensions;
select plan(7);

insert into auth.users (id, aud, role, email) values
  ('41414141-4141-4141-8141-414141414141', 'authenticated', 'authenticated', 'erase-memory@example.test'),
  ('42424242-4242-4242-8242-424242424242', 'authenticated', 'authenticated', 'keep-memory@example.test');

set local role service_role;
insert into public.agent_memories (user_id, memory_type, content) values
  ('41414141-4141-4141-8141-414141414141', 'preferred_name', 'Sam'),
  ('42424242-4242-4242-8242-424242424242', 'preferred_name', 'Alex');

select public.erase_account_conversations('41414141-4141-4141-8141-414141414141');
delete from public.agent_memories where user_id = '41414141-4141-4141-8141-414141414141';

select throws_ok($$insert into public.agent_memories (user_id, memory_type, content)
  values ('41414141-4141-4141-8141-414141414141', 'episode:late', 'Late call memory.')$$,
  'P0002', null, 'a late call flush cannot restore memories after erasure');
select throws_ok($$insert into public.agent_memories (user_id, memory_type, content)
  values ('41414141-4141-4141-8141-414141414141', 'preferred_name', 'Sam')
  on conflict (user_id, character_id, memory_type) do update set content = excluded.content$$,
  'P0002', null, 'the agent upsert is rejected too');
select lives_ok($$update public.agent_memories set content = 'Alexander'
  where user_id = '42424242-4242-4242-8242-424242424242'$$,
  'other accounts keep writing memories');
select is((select content from public.agent_memories
  where user_id = '42424242-4242-4242-8242-424242424242'), 'Alexander', 'the other account update was saved');
select is((select count(*)::int from public.agent_memories
  where user_id = '41414141-4141-4141-8141-414141414141'), 0, 'no memories survive erasure');

update public.account_conversation_erasures
  set blocked_until = pg_catalog.clock_timestamp() - interval '1 second'
  where user_id = '41414141-4141-4141-8141-414141414141';
select lives_ok($$insert into public.agent_memories (user_id, memory_type, content)
  values ('41414141-4141-4141-8141-414141414141', 'preferred_name', 'Sam')$$,
  'a retained account can build new memories after the lock expires');
select is((select count(*)::int from public.agent_memories
  where user_id = '41414141-4141-4141-8141-414141414141'), 1, 'the new memory was saved');

select * from finish();
rollback;
