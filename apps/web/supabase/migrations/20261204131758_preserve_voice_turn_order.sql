set search_path = '';

-- A typed turn is saved before the worker interrupts speech. Place the speech
-- committed during that wait before the typed turn in the same transaction.
create function public.insert_voice_call_message_before(
  p_user_id uuid, p_conversation_id uuid, p_room_name text,
  p_item_id text, p_role text, p_text text, p_interrupted boolean,
  p_before_item_id text
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
declare
  item_position bigint;
  before_position bigint;
begin
  -- Reuse the call admission and ownership checks, the thread lock, and the
  -- idempotent insert. The transaction holds the lock through position changes.
  perform public.append_voice_call_message(
    p_user_id, p_conversation_id, p_room_name, p_item_id, p_role, p_text, p_interrupted
  );

  select position into before_position from public.conversation_messages
    where conversation_id = p_conversation_id
      and id = p_room_name || ':' || p_before_item_id;
  -- The typed save may have failed while the earlier turn was finishing.
  if not found then
    return;
  end if;

  select position into item_position from public.conversation_messages
    where conversation_id = p_conversation_id
      and id = p_room_name || ':' || p_item_id;

  -- Either the insert just allocated the tail position or a replay finds
  -- the item already in place. The unique constraint checks at statement end.
  if item_position > before_position then
    update public.conversation_messages
      set position = case when position = item_position then before_position else position + 1 end
      where conversation_id = p_conversation_id
        and position between before_position and item_position;
  end if;
end;
$$;

revoke all on function public.insert_voice_call_message_before(uuid, uuid, text, text, text, text, boolean, text)
  from public, anon, authenticated;
grant execute on function public.insert_voice_call_message_before(uuid, uuid, text, text, text, text, boolean, text)
  to service_role;
