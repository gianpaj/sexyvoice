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
      -- API speech shares the generated prefixes in a separate bucket.
      and usage ->> 'sourceType' is distinct from 'api_tts'
      and (
        (storage_key like any (array['generated-audio-free/%', 'cloned-audio-free/%'])
          and created_at <= now() - interval '30 days')
        or
        (storage_key like any (array['generated-audio/%', 'cloned-audio/%'])
          and created_at <= now() - interval '90 days')
      );
  $cron$
);
