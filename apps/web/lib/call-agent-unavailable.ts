import { captureMessage } from '@sentry/nextjs';

export const CALL_AGENT_UNAVAILABLE_FINGERPRINT = ['call-agent-did-not-join'];

/**
 * Reports a call where the agent never joined the room. The browser is the
 * only place that sees this failure: the agent has no job to log from.
 *
 * `roomName` matches the `room` field on the call agent's Axiom records.
 */
export function reportAgentUnavailable({
  roomName,
  view,
  waitedMs,
}: {
  roomName: string | undefined;
  view: 'call' | 'chat' | 'voice-spike';
  waitedMs: number;
}) {
  // Sentry's Dedupe integration drops an event whose message matches the
  // previous one, so the room keeps a caller's retries apart. The fingerprint
  // still groups every room into one issue.
  captureMessage(`Call agent did not join: ${roomName ?? 'unknown room'}`, {
    extra: { waitedMs },
    fingerprint: CALL_AGENT_UNAVAILABLE_FINGERPRINT,
    level: 'warning',
    tags: { area: 'call', call_view: view, room: roomName },
  });
}
