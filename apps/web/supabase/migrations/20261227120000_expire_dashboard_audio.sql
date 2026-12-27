set search_path = '';

select cron.unschedule(jobid)
from cron.job
where jobname = 'soft-delete-old-free-user-audio-files';

select cron.schedule(
  'soft-delete-expired-dashboard-audio',
  '17 3 * * *',
  $cron$
    update public.audio_files
    set status = 'deleted', deleted_at = now()
    where status = 'active'
      and created_at <= now() - interval '30 days'
      and case
        -- API speech shares the prefixes but keeps its account-based History policy.
        when usage ->> 'sourceType' = 'api_tts' then
          created_at < now() - interval '30 days'
          and exists (select 1 from public.profiles p where p.id = audio_files.user_id)
          and not exists (
            select 1 from public.credit_transactions ct
            where ct.user_id = audio_files.user_id and ct.type in ('purchase', 'topup')
          )
        when storage_key like any (array['generated-audio-free/%', 'cloned-audio-free/%']) then true
        when storage_key like any (array['generated-audio/%', 'cloned-audio/%']) then
          created_at <= now() - interval '90 days'
        else false
      end;
  $cron$
);
