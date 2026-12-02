-- Rename the preview job table in place so databases with existing jobs keep their data.
alter table public.speech_render_jobs rename to speech_generation_jobs;

alter table public.speech_generation_jobs
  rename constraint speech_render_jobs_pkey to speech_generation_jobs_pkey;
alter table public.speech_generation_jobs
  rename constraint speech_render_jobs_user_id_fkey to speech_generation_jobs_user_id_fkey;
alter table public.speech_generation_jobs
  rename constraint speech_render_jobs_script_check to speech_generation_jobs_script_check;
alter table public.speech_generation_jobs
  rename constraint speech_render_jobs_status_check to speech_generation_jobs_status_check;

alter index public.speech_render_jobs_user_id_idx
  rename to speech_generation_jobs_user_id_idx;
alter index public.speech_render_jobs_one_active_per_user
  rename to speech_generation_jobs_one_active_per_user;

alter policy "Owners read speech render jobs" on public.speech_generation_jobs
  rename to "Owners read speech generation jobs";
