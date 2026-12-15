set search_path = '';

-- A call that was running when the account erased its content must not write
-- that content back, however long it keeps running. Record when each erasure
-- happened so a call can be compared with it.
alter table public.account_conversation_erasures
  add column erased_at timestamptz;
update public.account_conversation_erasures
  set erased_at = blocked_until - interval '10 minutes';
alter table public.account_conversation_erasures
  alter column erased_at set default pg_catalog.clock_timestamp(),
  alter column erased_at set not null;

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
    on conflict (user_id) do update
      set blocked_until = excluded.blocked_until, erased_at = excluded.erased_at;
  delete from public.conversations where user_id = p_user_id;
  get diagnostics deleted_count = row_count;
  return deleted_count;
end;
$$;

-- The call agent asks this before saving a call's memories.
create function public.call_session_erased(p_call_session_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from public.call_sessions s
      join public.account_conversation_erasures e on e.user_id = s.user_id
      where s.id = p_call_session_id and e.erased_at >= s.started_at
  );
$$;

revoke all on function public.call_session_erased(uuid) from public, anon, authenticated;
grant execute on function public.call_session_erased(uuid) to service_role;

-- The agent checkpoints the whole transcript every few seconds and again with
-- the final billing update. Keep the erased transcript empty instead of
-- rejecting the update, so billing still lands.
create function public.keep_erased_call_transcript_empty()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if exists (
    select from public.account_conversation_erasures
      where user_id = new.user_id and erased_at >= old.started_at
  ) then
    new.transcript := '[]'::jsonb;
  end if;
  return new;
end;
$$;

revoke all on function public.keep_erased_call_transcript_empty() from public, anon, authenticated;

create trigger keep_erased_call_transcript_empty
before update of transcript on public.call_sessions
for each row execute function public.keep_erased_call_transcript_empty();
