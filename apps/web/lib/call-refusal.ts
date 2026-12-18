/**
 * Why `/api/call-token` refused a call, and the `call` message that explains
 * it. The route sends the key as `code` with a 402 or 403, and call attempts
 * record it as `http_<status>_<code>`.
 */
export const CALL_REFUSAL_MESSAGE = {
  credits: 'notEnoughCredits',
  free_call_limit: 'freeUserCallLimitExceeded',
  paid_character: 'customCharacterUpgradeRequired',
  paid_scene: 'sceneUpgradeRequired',
} as const;

export type CallRefusal = keyof typeof CALL_REFUSAL_MESSAGE;

/** Refusals that stop every call until the account buys credits. */
export type CallBlock = Extract<CallRefusal, 'credits' | 'free_call_limit'>;

export function isCallBlock(value: unknown): value is CallBlock {
  return value === 'credits' || value === 'free_call_limit';
}

function isCallRefusal(value: unknown): value is CallRefusal {
  return (
    typeof value === 'string' && Object.hasOwn(CALL_REFUSAL_MESSAGE, value)
  );
}

/** Reads the refusal from a failed call-token response. */
export async function readCallRefusal(
  response: Response,
): Promise<CallRefusal | null> {
  if (response.status === 402) return 'credits';
  if (response.status !== 403) return null;
  try {
    const { code } = await response.json();
    return isCallRefusal(code) ? code : null;
  } catch {
    return null;
  }
}

/** The call attempt `reason` for a failed call-token response. */
export function callRefusalReason(status: number, refusal: CallRefusal | null) {
  return refusal ? `http_${status}_${refusal}` : `http_${status}`;
}
