begin;
set local search_path = public, extensions;
select plan(16);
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
set local role service_role;
select public.save_tts_analysis('[{"userId":"14141414-1414-4414-8414-141414141414","fileIds":["64646464-6464-4464-8464-646464646461"],"useCase":"fixture","workflow":"sequence","language":"en","format":"dialogue","delivery":"neutral"}]');
select is(public.queue_tts_analysis(),2,'reuse two exact matches');
select is((select credits from public.tts_analytics where use_case='fixture'),78000::numeric,'charges include repeats');
select is((select count(*) from public.tts_analysis_queue),1::bigint,'whitespace differs and exactly 50k stays unqueued');
reset role;
update public.audio_files set credits_used=50001 where id='64646464-6464-4464-8464-646464646465';
set local role service_role;
select is(public.queue_tts_analysis(),0,'other owner cannot reuse');
select is((select count(*) from public.tts_analysis_queue),2::bigint,'remaining balance stays queued');
insert into public.tts_analysis_batches(id,contexts) values ('11111111-1111-4111-8111-111111111111','[{"files":[{"id":"64646464-6464-4464-8464-646464646464"}]}]');
select throws_ok($$insert into public.tts_analysis_batches(id,contexts) values (gen_random_uuid(),'[{"files":[{"id":"64646464-6464-4464-8464-646464646464"}]}]')$$,'P0001','TTS selection changed','overlapping claim rejected');
select is((select count(*) from public.tts_analysis_candidates where queued),1::bigint,'pending excluded');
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
update public.tts_analysis_schedule set next_create_at = clock_timestamp() + interval '1 minute';
select public.reserve_tts_create_slot();
select public.reserve_tts_create_slot();
select ok((select next_create_at > clock_timestamp() + interval '60 seconds' from public.tts_analysis_schedule),'two reservations add at least a second of spacing');
select * from finish();
rollback;
