import { captureException } from '@sentry/nextjs';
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
    vi.clearAllMocks();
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

  it('ignores malformed and missing sessions without alerting', async () => {
    expect(await getCheckoutResult(undefined, 'owner')).toBeNull();
    expect(await getCheckoutResult('invalid', 'owner')).toBeNull();
    expect(retrieve).not.toHaveBeenCalled();
    retrieve.mockRejectedValue(
      Object.assign(new Error('Unknown session'), { code: 'resource_missing' }),
    );
    expect(await getCheckoutResult('cs_test_123', 'owner')).toBeNull();
    expect(captureException).not.toHaveBeenCalled();
  });

  it('reports Stripe outages without blocking the credits page', async () => {
    const error = new Error('Unavailable');
    retrieve.mockRejectedValue(error);
    expect(await getCheckoutResult('cs_test_123', 'owner')).toBeNull();
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error, {
      tags: { section: 'stripe_checkout_return' },
    });
  });
});
