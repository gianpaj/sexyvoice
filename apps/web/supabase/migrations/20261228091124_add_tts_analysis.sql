create table public.tts_analysis (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  analyzed_at timestamptz not null default now(),
  use_case text not null,
  format text not null,
  language text not null,
  delivery text not null,
  workflow text not null,
  credits_used bigint not null check (credits_used > 0),
  input_chars integer not null check (input_chars > 0),
  file_count integer not null check (file_count > 0)
);

create index tts_analysis_user_time_idx on public.tts_analysis (user_id, analyzed_at);

create table public.tts_analysis_files (
  audio_file_id uuid primary key references public.audio_files(id) on delete cascade,
  analysis_id uuid not null references public.tts_analysis(id) on delete cascade
);

create index tts_analysis_files_analysis_idx on public.tts_analysis_files (analysis_id);

alter table public.tts_analysis enable row level security;
alter table public.tts_analysis_files enable row level security;
revoke all on public.tts_analysis, public.tts_analysis_files from public, anon, authenticated;
grant delete on public.tts_analysis to service_role;
grant select, insert on public.tts_analysis, public.tts_analysis_files to service_role;

-- Lock each group's files in a stable order. A retried batch can arrive after
-- its first transaction committed but before the operator received a response.
create function public.save_tts_analysis(p_groups jsonb)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item jsonb;
  ids uuid[];
  group_id uuid;
begin
  for item in select jsonb_array_elements(p_groups) loop
    ids := array(select jsonb_array_elements_text(item->'fileIds')::uuid);
    -- A file can disappear or be analyzed while the batch is in flight.
    ids := array(
      select id from public.audio_files
      where id = any(ids) and user_id = (item->>'userId')::uuid
        and status = 'active' and deleted_at is null and credits_used > 0
        and storage_key like 'generated-audio/%' and usage->>'userHasPaid' = 'true'
      order by id for update
    );
    ids := array(
      select unnest(ids)
      except select audio_file_id from public.tts_analysis_files where audio_file_id = any(ids)
    );

    insert into public.tts_analysis
      (user_id, use_case, format, language, delivery, workflow, credits_used, input_chars, file_count)
    select (item->>'userId')::uuid, item->>'useCase', item->>'format', item->>'language',
      item->>'delivery', item->>'workflow', sum(credits_used), sum(length(text_content)), count(*)
    from public.audio_files
    where id = any(ids)
    having count(*) > 0
    returning id into group_id;

    if found then
      insert into public.tts_analysis_files (analysis_id, audio_file_id)
        select group_id, unnest(ids);
    end if;
  end loop;
end;
$$;

revoke all on function public.save_tts_analysis(jsonb) from public, anon, authenticated;
grant execute on function public.save_tts_analysis(jsonb) to service_role;

create view public.tts_analytics with (security_invoker = true) as
select use_case, count(distinct user_id) as users, sum(file_count) as files,
  sum(credits_used) as credits, sum(input_chars) as characters
from public.tts_analysis group by use_case;

revoke all on public.tts_analytics from public, anon, authenticated;
grant select on public.tts_analytics to service_role;
