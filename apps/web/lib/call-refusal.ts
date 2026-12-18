/**
 * Why `/api/call-token` refused a call. The route sends it as `code` with a
 * 402 or 403, and call attempts record it as `http_<status>_<code>`.
 */
export type CallRefusal =
  | 'credits'
  | 'free_call_limit'
  | 'paid_character'
  | 'paid_scene';

/** Refusals that stop every call until the account buys credits. */
export type CallBlock = Extract<CallRefusal, 'credits' | 'free_call_limit'>;

const refusals = new Set<string>([
  'credits',
  'free_call_limit',
  'paid_character',
  'paid_scene',
] satisfies CallRefusal[]);

export function isCallBlock(value: unknown): value is CallBlock {
  return value === 'credits' || value === 'free_call_limit';
}

/** Reads the refusal from a failed call-token response. */
export async function readCallRefusal(
  response: Response,
): Promise<CallRefusal | null> {
  if (response.status === 402) return 'credits';
  if (response.status !== 403) return null;
  try {
    const { code } = await response.json();
    return refusals.has(code) ? code : null;
  } catch {
    return null;
  }
}

/** The call attempt `reason` for a failed call-token response. */
export function callRefusalReason(status: number, refusal: CallRefusal | null) {
  return refusal ? `http_${status}_${refusal}` : `http_${status}`;
}

/** The `call` message that explains a refusal. */
export const CALL_REFUSAL_MESSAGE = {
  credits: 'notEnoughCredits',
  free_call_limit: 'freeUserCallLimitExceeded',
  paid_character: 'customCharacterUpgradeRequired',
  paid_scene: 'sceneUpgradeRequired',
} as const satisfies Record<CallRefusal, string>;
