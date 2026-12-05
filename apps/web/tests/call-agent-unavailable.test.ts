import type { Event, EventHint } from '@sentry/nextjs';
import * as Sentry from '@sentry/nextjs';
import { describe, expect, it, vi } from 'vitest';

import {
  CALL_AGENT_UNAVAILABLE_FINGERPRINT,
  reportAgentUnavailable,
} from '@/lib/call-agent-unavailable';

// The events Sentry builds from each captureMessage call.
function reportedEvents(): Event[] {
  return vi
    .mocked(Sentry.captureMessage)
    .mock.calls.map(([message, context]) => ({
      ...(context as Event),
      message,
    }));
}

describe('reportAgentUnavailable', () => {
  it('reports each failed attempt as its own event in one issue', async () => {
    vi.mocked(Sentry.captureMessage).mockClear();

    reportAgentUnavailable({
      roomName: 'ro-1',
      view: 'call',
      waitedMs: 10_000,
    });
    reportAgentUnavailable({
      roomName: 'ro-2',
      view: 'call',
      waitedMs: 10_000,
    });

    const [first, second] = reportedEvents();
    expect(first.fingerprint).toEqual(CALL_AGENT_UNAVAILABLE_FINGERPRINT);
    expect(second.fingerprint).toEqual(CALL_AGENT_UNAVAILABLE_FINGERPRINT);
    expect(first.tags).toEqual({
      area: 'call',
      call_view: 'call',
      room: 'ro-1',
    });

    // Sentry's default Dedupe integration must keep the retry.
    const { dedupeIntegration } =
      await vi.importActual<typeof import('@sentry/nextjs')>('@sentry/nextjs');
    const dedupe = dedupeIntegration();
    const process = (event: Event) =>
      dedupe.processEvent?.(event, {} as EventHint, {} as never);
    expect(process(first)).toBe(first);
    expect(process(second)).toBe(second);
  });
});
