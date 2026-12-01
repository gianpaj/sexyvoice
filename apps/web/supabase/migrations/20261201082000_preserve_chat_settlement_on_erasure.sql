set search_path = '';

create or replace function public.erase_account_conversations(p_user_id uuid)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  deleted_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 71903));

  -- Apply the normal timeout policy before erasing a run the reaper has not reached.
  update public.voice_chat_runs set status = 'interrupted'
    where user_id = p_user_id and status = 'streaming' and reserved_credits > 0
      and expires_at <= pg_catalog.clock_timestamp();

  -- The producer needs the run and its lease to settle measured usage.
  if exists (
    select from public.voice_chat_runs
      where user_id = p_user_id and status = 'streaming' and reserved_credits > 0
  ) then
    raise exception 'Chat settlement pending' using errcode = 'SV409';
  end if;

  insert into public.account_conversation_erasures (user_id)
    values (p_user_id)
    on conflict (user_id) do update set blocked_until = excluded.blocked_until;
  delete from public.conversations where user_id = p_user_id;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;
