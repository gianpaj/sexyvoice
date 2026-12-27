begin;
set local search_path = public, extensions;
select plan(3);

insert into auth.users (id, aud, role, email) values
  ('14141414-1414-4414-8414-141414141414', 'authenticated', 'authenticated', 'retention-owner@example.test');
insert into public.profiles (id, username) values
  ('14141414-1414-4414-8414-141414141414', 'retention-owner')
  on conflict (id) do nothing;
insert into public.voices (id, user_id, name, language, model, type) values
  ('34343434-3434-4434-8434-343434343434', '14141414-1414-4414-8414-141414141414',
    'Retention fixture', 'en', 'grok-voice-think-fast-2.0', 'call');

insert into public.credit_transactions (user_id, type, amount, description, reference_id, created_at)
values ('14141414-1414-4414-8414-141414141414', 'purchase', 100, 'Upgrade', 'retention-test-payment', now() - interval '20 days');

insert into public.audio_files
  (user_id, voice_id, storage_key, created_at, usage, url, duration, text_content, model)
select '14141414-1414-4414-8414-141414141414', '34343434-3434-4434-8434-343434343434',
  key, now() - age, metadata, 'https://example.test/' || key, 1, 'Hello', 'grok-voice'
from (values
  ('generated-audio-free/a', interval '30 days', null::jsonb),
  ('cloned-audio-free/b', interval '31 days', null),
  ('generated-audio/c', interval '90 days', '{}'::jsonb),
  ('cloned-audio/d', interval '91 days', null),
  ('generated-audio-free/e', interval '29 days', null),
  ('cloned-audio/f', interval '89 days', null),
  ('generated-audio/g', interval '95 days', '{"sourceType":"api_tts"}'),
  ('generated-audio-free/h', interval '95 days', '{"sourceType":"api_tts"}'),
  ('other/i', interval '95 days', null)
) as files(key, age, metadata);

insert into auth.users (id, aud, role, email) values
  ('24242424-2424-4424-8424-242424242424', 'authenticated', 'authenticated', 'free-api@example.test');
insert into public.profiles (id, username) values
  ('24242424-2424-4424-8424-242424242424', 'free-api') on conflict (id) do nothing;
insert into public.audio_files
  (user_id, voice_id, storage_key, created_at, usage, url, duration, text_content, model)
select '24242424-2424-4424-8424-242424242424', voice_id, storage_key || '-free-user',
  now() - interval '31 days', usage, url || '-free-user', duration, text_content, model
from public.audio_files where storage_key = 'generated-audio-free/h';

select is_empty(
  $$select 1 from cron.job where jobname = 'soft-delete-old-free-user-audio-files'$$,
  'the account-based soft delete job is retired'
);

do $$
begin
  execute (select command from cron.job where jobname = 'soft-delete-expired-dashboard-audio' and active);
end;
$$;

select results_eq(
  $$select storage_key from public.audio_files
    where user_id = '14141414-1414-4414-8414-141414141414'
      and status = 'deleted' and deleted_at is not null order by storage_key$$,
  $$values ('cloned-audio-free/b'), ('cloned-audio/d'), ('generated-audio-free/a'), ('generated-audio/c')$$,
  'only expired dashboard uploads are hidden, including free files after an upgrade'
);
select is(
  (select status from public.audio_files where storage_key = 'generated-audio-free/h-free-user'),
  'deleted',
  'API speech stays hidden after 30 days for accounts that never paid'
);
select * from finish();
rollback;
