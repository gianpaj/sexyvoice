import { NextResponse } from 'next/server';

import { APIErrorResponse } from '@/lib/error-ts';
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { cancelMemorySaves, deleteUserMemories } from '@/lib/supabase/memories';
import { createClient } from '@/lib/supabase/server';

/**
 * DELETE /api/memories — "forget all my memories".
 *
 * Erases every long-term voice-call memory stored for the authenticated user
 * (data-subject erasure). Per-user only for now: this wipes the user's whole
 * bucket across all characters; per-character selective deletion is deferred.
 *
 * Uses the cookie-authenticated client and relies on the agent_memories
 * owner-only RLS DELETE policy; the explicit user_id filter is belt-and-braces.
 * It first cancels the user's queued memory saves with the admin client. A
 * call still in progress, or one that queues its save after the cancel, can
 * still save its memories afterwards.
 */
export async function DELETE() {
  const supabase = await createClient();
  const claims = await getVerifiedClaims(supabase);

  if (!claims?.sub) {
    return APIErrorResponse('Unauthorized', 401);
  }

  const { error: cancelError } = await cancelMemorySaves(
    createAdminClient(),
    claims.sub,
  );

  if (cancelError) {
    return APIErrorResponse('Failed to delete memories', 500);
  }

  const { data, error } = await deleteUserMemories(supabase, claims.sub);

  if (error) {
    return APIErrorResponse('Failed to delete memories', 500);
  }

  return NextResponse.json(
    { deleted: data?.length ?? 0, success: true },
    { status: 200 },
  );
}
