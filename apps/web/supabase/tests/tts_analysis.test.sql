begin;
set local search_path = public, extensions;
select plan(9);

select ok(not has_table_privilege('authenticated', 'public.tts_analysis', 'SELECT,INSERT,UPDATE,DELETE'),
  'clients cannot read or write classifications');
select ok(not has_table_privilege('anon', 'public.tts_analysis_files', 'SELECT,INSERT,UPDATE,DELETE'),
  'anonymous users cannot access links');
select ok(not has_table_privilege('authenticated', 'public.tts_analytics', 'SELECT'),
  'the aggregate is private');
select ok(not has_function_privilege('authenticated', 'public.save_tts_analysis(jsonb)', 'EXECUTE'),
  'clients cannot record results');

insert into auth.users (id, aud, role, email) values
  ('14141414-1414-4414-8414-141414141414', 'authenticated', 'authenticated', 'tts-owner@example.test');
insert into public.voices (id, user_id, name, language, model, type) values
  ('34343434-3434-4434-8434-343434343434', '14141414-1414-4414-8414-141414141414',
    'TTS fixture', 'en', 'grok-voice-think-fast-2.0', 'call');
insert into public.audio_files (id, user_id, voice_id, storage_key, url, duration, text_content, model, credits_used, usage)
select id::uuid, '14141414-1414-4414-8414-141414141414', '34343434-3434-4434-8434-343434343434',
  'generated-audio/' || id, 'https://example.test/' || id, 1, 'Hello', 'grok-voice', 26000, '{"userHasPaid":true}'
from (values ('64646464-6464-4464-8464-646464646464'), ('64646464-6464-4464-8464-646464646465'), ('64646464-6464-4464-8464-646464646466')) as files(id);

update public.audio_files set deleted_at = now()
where id = '64646464-6464-4464-8464-646464646466';

set local role service_role;
do $$
declare
  payload jsonb := '[{"userId":"14141414-1414-4414-8414-141414141414",
    "fileIds":["64646464-6464-4464-8464-646464646464","64646464-6464-4464-8464-646464646465","64646464-6464-4464-8464-646464646466"],
    "useCase":"fixture","workflow":"sequence","language":"en","format":"dialogue","delivery":"neutral","credits":1}]';
begin
  perform public.save_tts_analysis(jsonb_set(payload, '{0,userId}', '"14141414-1414-4414-8414-141414141415"'));
  perform public.save_tts_analysis(payload);
  perform public.save_tts_analysis(payload);
end;
$$;
select is((select count(*) from public.tts_analysis where use_case = 'fixture'), 1::bigint, 'replays save one group');
select is((select count(*) from public.tts_analysis_files f join public.tts_analysis a on a.id=f.analysis_id where a.use_case='fixture'), 2::bigint, 'only the two surviving files link to the group');
select is((select credits from public.tts_analytics where use_case='fixture'), 52000::numeric, 'charges come from audio files');
select is((select characters from public.tts_analytics where use_case='fixture'), 10::bigint, 'summary counts input characters');
delete from public.tts_analysis where user_id = '14141414-1414-4414-8414-141414141414';
select is((select count(*) from public.tts_analysis_files where audio_file_id = '64646464-6464-4464-8464-646464646464'), 0::bigint, 'account cleanup removes file links');
select * from finish();
rollback;
