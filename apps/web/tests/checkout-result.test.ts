import { beforeEach, describe, expect, it, vi } from 'vitest';

import { getCheckoutResult } from '@/app/[lang]/(dashboard)/dashboard/credits/checkout-result';

const retrieve = vi.hoisted(() => vi.fn());
vi.mock('@/lib/stripe/stripe-admin', () => ({
  stripe: { checkout: { sessions: { retrieve } } },
}));
vi.mock('@/lib/e2e-mode', () => ({ isE2E: () => false }));

describe('Checkout return', () => {
  const session = {
    metadata: { credits: '500', userId: 'owner' },
    payment_status: 'paid',
    status: 'complete',
  };
  beforeEach(() => {
    retrieve.mockReset().mockResolvedValue(session);
  });

  it('only shows credits from a completed session owned by the viewer', async () => {
    expect(await getCheckoutResult('cs_test_123', 'owner')).toEqual({
      status: 'success',
      creditsAmount: '500',
    });
    expect(await getCheckoutResult('cs_test_123', 'other')).toBeNull();
    retrieve.mockResolvedValue({ ...session, status: 'open' });
    expect(await getCheckoutResult('cs_test_123', 'owner')).toBeNull();
  });

  it.each([
    ['processing', 'pending'],
    ['requires_payment_method', 'error'],
    ['canceled', 'error'],
  ])('reports %s payments as %s', async (status, expected) => {
    retrieve.mockResolvedValue({
      ...session,
      payment_status: 'unpaid',
      payment_intent: { status },
    });
    expect(await getCheckoutResult('cs_test_123', 'owner')).toEqual({
      status: expected,
    });
  });

  it('keeps unpaid subscriptions pending without a payment intent', async () => {
    retrieve.mockResolvedValue({
      ...session,
      payment_status: 'unpaid',
      payment_intent: null,
    });
    expect(await getCheckoutResult('cs_test_123', 'owner')).toEqual({
      status: 'pending',
    });
  });

  it('ignores malformed and unavailable sessions', async () => {
    expect(await getCheckoutResult(undefined, 'owner')).toBeNull();
    expect(await getCheckoutResult('invalid', 'owner')).toBeNull();
    expect(retrieve).not.toHaveBeenCalled();
    retrieve.mockRejectedValue(new Error('Unavailable'));
    expect(await getCheckoutResult('cs_test_123', 'owner')).toBeNull();
  });
});
