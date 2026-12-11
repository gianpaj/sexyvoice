set search_path = '';

-- Count typed turns on the call's billing row, so usage stats keep them after
-- the thread or the account's conversations are deleted. Existing calls keep
-- NULL: nothing counted their typed turns. The defaults apply to new rows only.
alter table public.call_sessions
  add column typed_turns integer check (typed_turns >= 0),
  add column typed_turns_version smallint,
  add constraint call_sessions_typed_turns_version_check
    check (typed_turns_version is null or typed_turns is not null);
alter table public.call_sessions
  alter column typed_turns set default 0,
  alter column typed_turns_version set default 1;

comment on column public.call_sessions.typed_turns is
  'Typed user turns saved to the linked thread during this call. Unlinked calls offer no typing and keep 0. NULL: not counted.';
comment on column public.call_sessions.typed_turns_version is
  'How typed_turns was counted. 1: append_voice_call_message counted each new typed turn it saved. NULL with a count: backfilled from saved messages, so only a positive count is evidence.';

create or replace function public.append_voice_call_message(
  p_user_id uuid, p_conversation_id uuid, p_room_name text,
  p_item_id text, p_role text, p_text text, p_interrupted boolean
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  linked_call_id uuid;
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user_id::text, 71903));
  perform 1 from public.conversations
    where id = p_conversation_id and user_id = p_user_id for update;
  if not found then
    raise exception 'Conversation unavailable' using errcode = 'P0002';
  end if;

  select id into linked_call_id from public.call_sessions
    where user_id = p_user_id and conversation_id = p_conversation_id
      and livekit_room_name = p_room_name and status = 'active'
    for share;
  if not found then
    perform 1 from public.voice_conversation_leases
      where user_id = p_user_id and conversation_id = p_conversation_id
        and room_name = p_room_name and expires_at > pg_catalog.clock_timestamp()
      for share;
    if not found then
      raise exception 'Voice call is no longer active' using errcode = 'P0002';
    end if;
  end if;

  insert into public.conversation_messages (
    conversation_id, id, position, role, source, parts, status, source_item_id, call_session_id
  ) values (
    p_conversation_id, p_room_name || ':' || p_item_id,
    (select coalesce(max(position), 0) + 1 from public.conversation_messages
      where conversation_id = p_conversation_id),
    p_role, 'voice',
    pg_catalog.jsonb_build_array(pg_catalog.jsonb_build_object('type', 'text', 'content', p_text)),
    case when p_interrupted then 'interrupted' else 'completed' end, p_item_id, linked_call_id
  )
  on conflict (conversation_id, id) do nothing;

  -- The worker saves each typed turn as `typed:<browser ID>` before
  -- confirming it. A replay inserts nothing, so it counts once. The advisory
  -- lock above serializes concurrent saves for the account.
  if found and linked_call_id is not null and p_role = 'user'
    and pg_catalog.starts_with(p_item_id, 'typed:') then
    update public.call_sessions set typed_turns = typed_turns + 1
      where id = linked_call_id;
  end if;
end;
$$;
