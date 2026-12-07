set search_path = '';

-- The call agent flushes memories after the call ends, which can land seconds
-- after account deletion has erased the account's memories. Reject those late
-- writes for as long as the erasure lock holds, as conversations already do.
create trigger reject_erased_account_memory
before insert or update on public.agent_memories
for each row execute function public.reject_erased_account_conversation();
