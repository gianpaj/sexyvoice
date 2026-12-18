import { describe, expect, it } from 'vitest';

import {
  CALL_REFUSAL_MESSAGE,
  callRefusalReason,
  readCallRefusal,
} from '@/lib/call-refusal';

describe('readCallRefusal', () => {
  it('reads a 402 as credits without a body', async () => {
    await expect(
      readCallRefusal(new Response(null, { status: 402 })),
    ).resolves.toBe('credits');
  });

  it.each(Object.keys(CALL_REFUSAL_MESSAGE))(
    'reads the %s code from a 403',
    async (code) => {
      await expect(
        readCallRefusal(Response.json({ code }, { status: 403 })),
      ).resolves.toBe(code);
    },
  );

  it.each([
    ['an unknown code', Response.json({ code: 'other' }, { status: 403 })],
    ['a 403 without a body', new Response(null, { status: 403 })],
    ['another status', Response.json({ code: 'credits' }, { status: 500 })],
  ])('returns null for %s', async (_, response) => {
    await expect(readCallRefusal(response)).resolves.toBeNull();
  });
});

describe('callRefusalReason', () => {
  it('adds the code to the status when there is one', () => {
    expect(callRefusalReason(403, 'paid_scene')).toBe('http_403_paid_scene');
    expect(callRefusalReason(500, null)).toBe('http_500');
  });
});
