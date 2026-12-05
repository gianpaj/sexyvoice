import { captureMessage } from '@sentry/nextjs';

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
  view: 'call' | 'chat';
  waitedMs: number;
}) {
  captureMessage('Call agent did not join', {
    extra: { waitedMs },
    level: 'warning',
    tags: { area: 'call', call_view: view, room: roomName },
  });
}
