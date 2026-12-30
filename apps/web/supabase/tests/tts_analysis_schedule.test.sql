begin;
set local search_path = public, extensions;
select plan(21);
select ok(not has_table_privilege('authenticated','public.tts_analysis_candidates','select'),'source text private');
select ok(not has_table_privilege('anon','public.tts_analysis_batches','select'),'batch records private');
select ok(not has_function_privilege('authenticated','public.queue_tts_analysis(uuid,boolean)','execute'),'queue private');
insert into auth.users(id,aud,role,email) values
 ('14141414-1414-4414-8414-141414141414','authenticated','authenticated','test1@example.test'),
 ('14141414-1414-4414-8414-141414141415','authenticated','authenticated','test2@example.test');
insert into public.voices(id,user_id,name,language,model,type) values
 ('34343434-3434-4434-8434-343434343434','14141414-1414-4414-8414-141414141414','TTS fixture','en','grok-voice-think-fast-2.0','call');
insert into public.audio_files(id,user_id,voice_id,storage_key,url,duration,text_content,model,credits_used,usage)
select ('64646464-6464-4464-8464-64646464646'||n)::uuid,
  case when n=5 then '14141414-1414-4414-8414-141414141415' else '14141414-1414-4414-8414-141414141414' end::uuid,
  '34343434-3434-4434-8434-343434343434','generated-audio/'||n,'https://example.test/'||n,1,
  case when n=4 then 'Hello ' else 'Hello' end,'grok-voice',
  case when n=5 then 50000 else 26000 end,'{"userHasPaid":true}'
from generate_series(1,5) n;
insert into public.audio_files(user_id,voice_id,storage_key,url,duration,text_content,model,credits_used,usage,created_at,deleted_at)
select user_id,voice_id,case when n=1 then 'clones/test' else 'generated-audio/excluded-'||n end,
  url||n,1,case when n=2 then '  ' else 'excluded' end,model,case when n=3 then 0 else 60000 end,
  case when n=4 then '{"userHasPaid":false}'::jsonb else usage end,
  case when n=5 then now()-interval '31 days' else now() end,case when n=6 then now() end
from public.audio_files cross join generate_series(1,6) n
where id='64646464-6464-4464-8464-646464646461';
set local role service_role;
select is((select count(*) from public.tts_analysis_candidates where text_content is distinct from 'Hello' and text_content is distinct from 'Hello '),0::bigint,'excludes clones, blank, free, unpaid, old and deleted files');
select public.save_tts_analysis('[{"userId":"14141414-1414-4414-8414-141414141414","fileIds":["64646464-6464-4464-8464-646464646461"],"useCase":"fixture","workflow":"sequence","language":"en","format":"dialogue","delivery":"neutral"}]');
select is(public.queue_tts_analysis(),2,'reuse two exact matches');
select is((select credits from public.tts_analytics where use_case='fixture'),78000::numeric,'charges include repeats');
select is((select count(*) from public.tts_analysis_queue),1::bigint,'whitespace differs and exactly 50k stays unqueued');
update public.tts_analysis_schedule set since=now()+interval '1 day' where singleton;
select is((select count(*) from public.tts_analysis_candidates where queued),1::bigint,'queued file survives a later cutoff');
select is((select count(*) from public.tts_analysis_candidates where not queued),0::bigint,'later cutoff excludes unqueued files');
update public.tts_analysis_schedule set since=now()-interval '30 days' where singleton;
reset role;
update public.audio_files set credits_used=50001 where id='64646464-6464-4464-8464-646464646465';
set local role service_role;
select is(public.queue_tts_analysis(),0,'other owner cannot reuse');
select is((select count(*) from public.tts_analysis_queue),2::bigint,'remaining balance stays queued');
insert into public.tts_analysis_batches(id,contexts) values ('11111111-1111-4111-8111-111111111111','[{"files":[{"id":"64646464-6464-4464-8464-646464646464"}]}]');
select throws_ok($$insert into public.tts_analysis_batches(id,contexts) values (gen_random_uuid(),'[{"files":[{"id":"64646464-6464-4464-8464-646464646464"},{"id":"64646464-6464-4464-8464-646464646465"}]}]')$$,'P0001','TTS selection changed','partially overlapping claim rejected');
select is((select count(*) from public.tts_analysis_candidates),1::bigint,'pending files stay hidden and queued files appear only once');
update public.tts_analysis_batches set provider_id='provider' where id='11111111-1111-4111-8111-111111111111';
select public.finish_tts_batch('11111111-1111-4111-8111-111111111111','[]','{"64646464-6464-4464-8464-646464646464":"provider_error"}');
select public.finish_tts_batch('11111111-1111-4111-8111-111111111111','[]','{}');
select public.queue_tts_analysis();
select is((select count(*) from public.tts_analysis_queue where failure is not null),1::bigint,'failure survives replay and weekly runs');
select public.queue_tts_analysis('14141414-1414-4414-8414-141414141414',true);
select is((select count(*) from public.tts_analysis_queue where failure is null),2::bigint,'explicit retry');
delete from public.tts_analysis_queue;
select public.import_tts_checkpoint('{"since":"2026-10-01","remaining":["64646464-6464-4464-8464-646464646465"],"failed":["64646464-6464-4464-8464-646464646465"],"pending":{"batchId":"legacy","contexts":[{"files":[{"id":"64646464-6464-4464-8464-646464646464"}]}]}}');
select is((select count(*) from public.tts_analysis_queue where batch_id is not null),1::bigint,'import reserves submitted files');
select is((select count(*) from public.tts_analysis_queue where failure is not null),1::bigint,'import keeps failures even when also listed as remaining');
select ok(not has_function_privilege('authenticated','public.reserve_tts_create_slot()','execute'),'creation slots are private');
update public.tts_analysis_schedule set next_create_at = clock_timestamp() + interval '1 minute' where singleton;
select public.reserve_tts_create_slot();
select public.reserve_tts_create_slot();
select ok((select next_create_at > clock_timestamp() + interval '60 seconds' from public.tts_analysis_schedule),'two reservations add at least a second of spacing');
select public.finish_tts_batch((select id from public.tts_analysis_batches where provider_id='legacy'),
  '[{"userId":"14141414-1414-4414-8414-141414141414","fileIds":["64646464-6464-4464-8464-646464646464"],"useCase":"fixture","workflow":"sequence","language":"en","format":"dialogue","delivery":"neutral"}]','{}');
select is((select credits from public.tts_analytics where use_case='fixture'),104000::numeric,'finishing a batch saves its results');
select is((select count(*) from public.tts_analysis_queue where file_id='64646464-6464-4464-8464-646464646464'),0::bigint,'completed file leaves queue');
select * from finish();
rollback;
