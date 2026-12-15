set search_path = '';

-- Match SexyCall's stale-session cleanup. The worker sets last_metered_at at
-- creation, including for unbilled calls that never reach their first reply.
create function public.call_session_is_stale(
  p_started_at timestamptz, p_last_metered_at timestamptz, p_now timestamptz
)
returns boolean
language sql
immutable
strict
security invoker
set search_path = ''
as $$
  select p_last_metered_at < p_now - interval '5 minutes'
      or p_started_at < p_now - interval '6 hours';
$$;

revoke all on function public.call_session_is_stale(timestamptz, timestamptz, timestamptz)
  from public, anon, authenticated;
grant execute on function public.call_session_is_stale(timestamptz, timestamptz, timestamptz)
  to service_role;

create or replace function public.guard_conversation_admission()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_table_name = 'call_sessions' then
    if new.status <> 'active' then
      return new;
    end if;
    if tg_op = 'UPDATE' and old.status = 'active'
        and new.user_id = old.user_id then
      return new;
    end if;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.user_id::text, 71903));

  -- Recheck the heartbeat as part of the update so concurrent metering wins
  -- when it refreshes the row before admission can retire it.
  update public.call_sessions
    set status = 'completed-manually', ended_at = pg_catalog.clock_timestamp()
    where user_id = new.user_id and status = 'active'
      and public.call_session_is_stale(started_at, last_metered_at, pg_catalog.clock_timestamp());

  if exists (select from public.call_sessions where user_id = new.user_id and status = 'active')
    or (tg_table_name = 'call_sessions' and exists (
      select from public.voice_conversation_leases
      where user_id = new.user_id and expires_at > pg_catalog.clock_timestamp()
    )) then
    raise exception 'Another call or reply is in progress'
      using errcode = '23505', constraint = 'conversation_admission',
        hint = 'conversation_admission';
  end if;

  return new;
end;
$$;

create or replace function public.has_active_voice_call(p_user_id uuid)
returns boolean
language sql
stable
security invoker
set search_path = ''
as $$
  select exists (
    select from public.call_sessions where user_id = p_user_id and status = 'active'
      and not public.call_session_is_stale(started_at, last_metered_at, pg_catalog.statement_timestamp())
  ) or exists (
    select from public.voice_conversation_leases
    where user_id = p_user_id and room_name not like 'chat:%'
      and expires_at > pg_catalog.statement_timestamp()
  );
$$;
