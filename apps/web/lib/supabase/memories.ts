import type { SupabaseClient } from '@supabase/supabase-js';

export function deleteUserMemories(
  supabase: SupabaseClient<Database>,
  userId: string,
) {
  return supabase
    .from('agent_memories')
    .delete()
    .eq('user_id', userId)
    .select('id');
}

/**
 * Cancels the user's queued call memory saves, so none writes deleted
 * memories back. The queue is service-role only: pass the admin client.
 */
export function cancelMemorySaves(
  admin: SupabaseClient<Database>,
  userId: string,
) {
  return admin.rpc('cancel_memory_saves', { p_user_id: userId });
}
