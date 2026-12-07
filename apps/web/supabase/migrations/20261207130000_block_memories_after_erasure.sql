set search_path = '';

-- The call agent flushes memories after the call ends, which can land seconds
-- after account deletion has erased the account's memories. Reject those late
-- writes until the erasure deadline (`blocked_until`) passes, as conversations
-- already do.
create trigger reject_erased_account_memory
before insert or update on public.agent_memories
for each row execute function public.reject_erased_account_conversation();
