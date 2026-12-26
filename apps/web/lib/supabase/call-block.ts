import type { CallBlock } from '@/lib/call-refusal';
import { MINIMUM_CREDITS_FOR_CALL } from './constants';
import { getCredits, isFreeUserOverCallLimit } from './queries';

/**
 * Whether the account can start any call. The call page reads it to explain
 * the block before asking for the microphone; `/api/call-token` enforces it.
 */
export async function getCallBlock(userId: string): Promise<CallBlock | null> {
  const [credits, overFreeLimit] = await Promise.all([
    getCredits(userId),
    isFreeUserOverCallLimit(userId),
  ]);
  if (credits < MINIMUM_CREDITS_FOR_CALL) return 'credits';
  return overFreeLimit ? 'free_call_limit' : null;
}
