import { captureException } from '@sentry/nextjs';

import { isE2E } from '@/lib/e2e-mode';
import { stripe } from '@/lib/stripe/stripe-admin';

export type CheckoutResult =
  | { status: 'success'; creditsAmount?: string }
  | { status: 'pending' | 'error' }
  | null;

export async function getCheckoutResult(
  id: string | string[] | undefined,
  userId: string,
): Promise<CheckoutResult> {
  if (typeof id !== 'string' || !/^cs_(test|live)_[a-zA-Z0-9]{1,200}$/.test(id))
    return null;
  if (isE2E()) {
    if (id === 'cs_test_pending') return { status: 'pending' };
    if (id === 'cs_test_paid') return { status: 'success' };
    if (id === 'cs_test_paid500')
      return { status: 'success', creditsAmount: '500' };
    return null;
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(id, {
      expand: ['payment_intent'],
    });
    if (session.status !== 'complete' || session.metadata?.userId !== userId)
      return null;
    if (session.payment_status === 'paid') {
      return { status: 'success', creditsAmount: session.metadata.credits };
    }
    const intent = session.payment_intent;
    if (
      intent &&
      typeof intent !== 'string' &&
      (intent.status === 'requires_payment_method' ||
        intent.status === 'canceled')
    )
      return { status: 'error' };
    return session.payment_status === 'unpaid' ? { status: 'pending' } : null;
  } catch (error) {
    // The session ID comes from the URL, so unknown IDs are expected.
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 'resource_missing'
    )
      return null;
    captureException(error, { tags: { section: 'stripe_checkout_return' } });
    return null;
  }
}
