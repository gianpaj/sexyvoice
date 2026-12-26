// biome-ignore lint/performance/noNamespaceImport: tests assert across the mocked Sentry module
import * as Sentry from '@sentry/nextjs';
import { headers } from 'next/headers';
import type Stripe from 'stripe';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import type { CheckoutMetadata } from '@/app/[lang]/actions/stripe';
import { POST } from '@/app/api/stripe/webhook/route';
import { captureConversion } from '@/lib/conversion-events';
import { getCustomerData, setTestRedisClient } from '@/lib/redis/queries';
import { stripe } from '@/lib/stripe/stripe-admin';
import {
  getUserIdByStripeCustomerId,
  insertSubscriptionCreditTransaction,
  insertTopupCreditTransaction,
} from '@/lib/supabase/queries';
import {
  clearRedis,
  setupRedis,
  teardownRedis,
} from './utils/redis-test-utils';
import {
  createMockCheckoutSession,
  createMockEvent,
  createMockInvoice,
  createMockRequest,
  createMockSubscription,
  createWebhookRequest,
} from './utils/stripe-test-utils';

// Mock next/headers
vi.mock('@/lib/conversion-events', () => ({ captureConversion: vi.fn() }));

vi.mock('next/headers', () => ({
  headers: vi.fn(),
}));

// Mock Stripe admin
vi.mock('@/lib/stripe/stripe-admin', () => ({
  stripe: {
    subscriptions: {
      list: vi.fn(),
      retrieve: vi.fn(),
    },
    webhooks: {
      constructEvent: vi.fn(),
    },
  },
}));

// Mock Supabase queries
vi.mock('@/lib/supabase/queries', () => ({
  getUserIdByStripeCustomerId: vi.fn(),
  insertSubscriptionCreditTransaction: vi.fn(),
  insertTopupCreditTransaction: vi.fn(),
}));

describe('Stripe Webhook Route', () => {
  // Setup in-memory Redis before all tests
  beforeAll(async () => {
    const redisClient = await setupRedis();
    setTestRedisClient(redisClient);
  }, 180_000); // 3 minutes timeout for Redis binary download

  // Teardown Redis after all tests
  afterAll(async () => {
    setTestRedisClient(null);
    await teardownRedis();
  }, 60_000); // 60 seconds timeout for cleanup

  beforeEach(async () => {
    vi.clearAllMocks();
    // Clear Redis data before each test
    await clearRedis();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  describe('Signature Verification', () => {
    it('should return 400 when stripe-signature header is missing', async () => {
      // Mock headers to return null for Stripe-Signature
      vi.mocked(headers).mockResolvedValue({
        get: () => null,
      } as any);

      const request = {
        text: async () => JSON.stringify({}),
      } as unknown as Request;

      const response = await POST(request);

      expect(response.status).toBe(400);
    });

    it('should return 400 when constructEvent rejects the signature', async () => {
      const event = createMockEvent(
        'checkout.session.completed',
        createMockCheckoutSession('payment'),
      );

      // Mock headers to return a signature
      vi.mocked(headers).mockResolvedValue({
        get: (name: string) => {
          if (name === 'Stripe-Signature') return 'invalid_signature';
          return null;
        },
      } as any);

      // Mock constructEvent to throw error
      vi.mocked(stripe.webhooks.constructEvent).mockImplementation(() => {
        throw new Error('Invalid signature');
      });

      const request = {
        text: async () => JSON.stringify(event),
      } as unknown as Request;

      const response = await POST(request);

      expect(response.status).toBe(400);
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ message: 'Invalid signature' }),
        expect.objectContaining({
          tags: { event_type: 'invalid_signature', section: 'stripe_webhook' },
        }),
      );
      expect(insertTopupCreditTransaction).not.toHaveBeenCalled();
    });

    it('should process webhook with valid signature', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '5000',
        dollarAmount: '5.00',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });

      const request = createMockRequest('checkout.session.completed', session);
      const response = await POST(request);

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json).toEqual({ received: true });
      expect(insertTopupCreditTransaction).toHaveBeenCalledWith(
        'user_123',
        'pi_test123',
        5000,
        5,
        'starter',
        undefined,
      );
      expect(Sentry.captureException).not.toHaveBeenCalled();
    });
  });

  describe('Checkout Session - Topup', () => {
    // NOTE to self
    // for Top-ups we create a Stripe checkout session (`createCheckoutSession()`)
    // where we send the num of credits as metadata
    // later, the webhook uses that number to insert into the Database
    it('should process topup checkout and add credits', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '5000',
        dollarAmount: '5.00',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });

      session.amount_total = 500;
      session.currency = 'usd';
      const event = createMockEvent('checkout.session.completed', session);
      event.created = 1_800_000_000;
      const request = createWebhookRequest(event);
      const response = await POST(request);

      expect(captureConversion).toHaveBeenCalledExactlyOnceWith(
        'payment-succeeded',
        'user_123',
        'pi_test123',
        new Date(1_800_000_000_000),
        { checkout_type: 'topup', amount: 5, currency: 'usd' },
      );
      expect(response.status).toBe(200);
      expect(insertTopupCreditTransaction).toHaveBeenCalledWith(
        'user_123',
        'pi_test123',
        5000,
        5.0,
        'starter',
        undefined,
      );
    });

    it('waits for payment confirmation on delayed top-ups', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '5000',
        dollarAmount: '5.00',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });
      session.amount_total = 500;
      session.payment_status = 'unpaid';
      const response = await POST(
        createMockRequest('checkout.session.completed', session),
      );
      expect(response.status).toBe(200);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(captureConversion).not.toHaveBeenCalled();
      expect(insertTopupCreditTransaction).not.toHaveBeenCalled();
      session.payment_status = 'paid';
      await POST(
        createMockRequest('checkout.session.async_payment_succeeded', session),
      );
      expect(captureConversion).toHaveBeenCalledTimes(1);
      expect(insertTopupCreditTransaction).toHaveBeenCalledTimes(1);
    });

    it('acknowledges delayed failures without granting or tracking', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '5000',
        dollarAmount: '5.00',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });
      session.payment_status = 'unpaid';
      const response = await POST(
        createMockRequest('checkout.session.async_payment_failed', session),
      );
      expect(response.status).toBe(200);
      expect(insertTopupCreditTransaction).not.toHaveBeenCalled();
      expect(captureConversion).not.toHaveBeenCalled();
    });

    it('uses the same payment intent on retries and ignores a late unpaid checkout', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '5000',
        dollarAmount: '5.00',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });
      session.amount_total = 500;
      session.payment_intent = { id: 'pi_delayed' } as Stripe.PaymentIntent;
      const event = createMockEvent(
        'checkout.session.async_payment_succeeded',
        session,
      );
      await POST(createWebhookRequest(event));
      await POST(createWebhookRequest(event));
      session.payment_status = 'unpaid';
      const response = await POST(
        createMockRequest('checkout.session.completed', session),
      );
      expect(response.status).toBe(200);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(
        vi
          .mocked(insertTopupCreditTransaction)
          .mock.calls.map((call) => call[1]),
      ).toEqual(['pi_delayed', 'pi_delayed']);
      expect(
        vi.mocked(captureConversion).mock.calls.map((call) => call[2]),
      ).toEqual(['pi_delayed', 'pi_delayed']);
    });

    it('should handle promo in topup metadata', async () => {
      // process.env.NEXT_PUBLIC_PROMO_ID
      const PROMO_ID = 'halloween_2025';

      const session = createMockCheckoutSession('payment', {
        credits: '15000',
        dollarAmount: '12.00',
        packageId: 'standard',
        promo: PROMO_ID,
        type: 'topup',
        userId: 'user_456',
      });

      const request = createMockRequest('checkout.session.completed', session);
      await POST(request);

      expect(insertTopupCreditTransaction).toHaveBeenCalledWith(
        'user_456',
        'pi_test123',
        15_000,
        12.0,
        'standard',
        PROMO_ID,
      );
    });

    it.each([
      'checkout.session.completed',
      'checkout.session.async_payment_succeeded',
    ] as const)('reports missing topup metadata for %s', async (eventType) => {
      const session = createMockCheckoutSession('payment', {
        type: 'topup',
        // Missing userId, credits, dollarAmount
      } as CheckoutMetadata);

      const request = createMockRequest(eventType, session);
      const response = await POST(request);

      // A retry cannot repair the session's metadata.
      expect(response.status).toBe(200);
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({ event_type: eventType }),
        }),
      );
      expect(insertTopupCreditTransaction).not.toHaveBeenCalled();
    });
  });

  describe('Checkout Session - Subscription', () => {
    it('should sync subscription data to Redis and award initial credits on checkout', async () => {
      const customerId = 'cus_test123';
      const subscriptionId = 'sub_test123';
      const paymentIntentId = 'pi_initial_test123';

      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

      const session = createMockCheckoutSession('subscription');
      // Add payment_intent to session for initial subscription payment
      session.payment_intent = paymentIntentId;

      const request = createMockRequest('checkout.session.completed', session);

      await POST(request);

      expect(captureConversion).not.toHaveBeenCalled();
      // Verify Redis sync was called
      expect(stripe.subscriptions.list).toHaveBeenCalledWith({
        customer: customerId,
        expand: ['data.default_payment_method'],
        limit: 1,
        status: 'all',
      });

      // Verify Redis has the correct data
      const customerData = await getCustomerData(customerId);
      expect(customerData).toMatchObject({
        priceId: process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID,
        status: 'active',
        subscriptionId: 'sub_test123',
      });

      // Verify credits were inserted with payment_intent as reference_id
      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
        'user_789',
        paymentIntentId, // payment_intent, not subscription_id
        subscriptionId,
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );
    });

    it('syncs unpaid subscriptions and leaves delayed grants to the invoice', async () => {
      const session = createMockCheckoutSession('subscription');
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
      );
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      session.payment_status = 'unpaid';
      const response = await POST(
        createMockRequest('checkout.session.completed', session),
      );
      expect(response.status).toBe(200);
      expect(Sentry.captureException).not.toHaveBeenCalled();
      expect(stripe.subscriptions.list).toHaveBeenCalledTimes(1);
      session.payment_status = 'paid';
      await POST(
        createMockRequest('checkout.session.async_payment_succeeded', session),
      );
      expect(getUserIdByStripeCustomerId).not.toHaveBeenCalled();
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
      expect(captureConversion).not.toHaveBeenCalled();
    });

    it('should handle subscription checkout without payment_intent gracefully', async () => {
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

      const session = createMockCheckoutSession('subscription');
      session.payment_intent = null; // No payment intent

      const request = createMockRequest('checkout.session.completed', session);

      const response = await POST(request);

      // Should still return 200 but not insert credits
      expect(response.status).toBe(200);
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should fall back to the latest invoice payment intent when the session has none', async () => {
      const paymentIntentId = 'pi_from_latest_invoice';

      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
      );
      // Stripe leaves payment_intent null on subscription-mode sessions; the
      // initial payment lives on the subscription's first invoice
      (subscription as any).latest_invoice = {
        id: 'in_initial_test',
        object: 'invoice',
        payment_intent: paymentIntentId,
      };

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

      const session = createMockCheckoutSession('subscription');
      session.payment_intent = null;

      const request = createMockRequest('checkout.session.completed', session);
      await POST(request);

      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
        'user_789',
        paymentIntentId,
        'sub_test123',
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );
    });

    it('should fail the event when the subscription price is unknown', async () => {
      const subscription = createMockSubscription('price_unknown');

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

      const session = createMockCheckoutSession('subscription');
      session.payment_intent = 'pi_unknown_price';

      const request = createMockRequest('checkout.session.completed', session);
      const response = await POST(request);

      // Credits were not granted, so Stripe must retry once the price is known.
      expect(response.status).toBe(500);
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: 'Unknown subscription price ID: "price_unknown"',
        }),
        expect.objectContaining({
          tags: {
            event_type: 'checkout.session.completed',
            section: 'stripe_webhook',
          },
        }),
      );
    });
  });

  describe('Invoice Payment Succeeded - Recurring Subscription Payments', () => {
    it('should award credits on recurring subscription payment', async () => {
      const customerId = 'cus_test123';
      const subscriptionId = 'sub_test123';
      const paymentIntentId = 'pi_recurring_test456';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const subscription = createMockSubscription(priceId);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(
        'user_recurring',
      );

      const invoice = createMockInvoice(
        subscriptionId,
        customerId,
        paymentIntentId,
        priceId,
        'subscription_cycle', // recurring payment
      );

      const request = createMockRequest('invoice.payment_succeeded', invoice);
      await POST(request);

      // Verify credits were awarded with payment_intent as reference_id
      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
        'user_recurring',
        paymentIntentId, // Unique payment_intent for this billing cycle
        subscriptionId,
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );

      expect(captureConversion).toHaveBeenCalledExactlyOnceWith(
        'payment-succeeded',
        'user_recurring',
        paymentIntentId,
        expect.any(Date),
        expect.objectContaining({
          amount: 10,
          checkout_type: 'subscription',
          renewal: true,
        }),
      );
      // Verify Redis was also updated
      expect(stripe.subscriptions.list).toHaveBeenCalled();
      const customerData = await getCustomerData(customerId);
      expect(customerData?.status).toBe('active');
    });

    it('should skip manual invoices', async () => {
      const customerId = 'cus_test123';
      const subscriptionId = 'sub_test123';
      const paymentIntentId = 'pi_manual_test789';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const invoice = createMockInvoice(
        subscriptionId,
        customerId,
        paymentIntentId,
        priceId,
        'manual', // manual invoice
      );

      const request = createMockRequest('invoice.payment_succeeded', invoice);
      await POST(request);

      // Should not award credits for manual invoices
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should skip invoices without subscription', async () => {
      const customerId = 'cus_test123';
      const paymentIntentId = 'pi_no_sub_test';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const invoice = createMockInvoice(
        '', // No subscription
        customerId,
        paymentIntentId,
        priceId,
        'subscription_cycle',
      );
      invoice.subscription = null;

      const request = createMockRequest('invoice.payment_succeeded', invoice);
      await POST(request);

      // Should not award credits for non-subscription invoices
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should handle invoice without payment_intent gracefully', async () => {
      const customerId = 'cus_test123';
      const subscriptionId = 'sub_test123';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_test');

      const invoice = createMockInvoice(
        subscriptionId,
        customerId,
        '', // No payment intent
        priceId,
        'subscription_cycle',
      );
      invoice.payment_intent = null;

      const request = createMockRequest('invoice.payment_succeeded', invoice);
      const response = await POST(request);

      // Should return 200 but not insert credits
      expect(response.status).toBe(200);
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should record the discounted first-month amount on the initial subscription invoice', async () => {
      const originalCouponId =
        process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID;
      const originalDiscountPercent =
        process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_DISCOUNT_PERCENT;
      process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID = 'coupon_25_off';
      process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_DISCOUNT_PERCENT = '25';

      try {
        const customerId = 'cus_test123';
        const subscriptionId = 'sub_test123';
        const paymentIntentId = 'pi_initial_discounted';
        const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

        const subscription = createMockSubscription(priceId);
        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(
          subscription,
        );
        vi.mocked(stripe.subscriptions.list).mockResolvedValue({
          data: [subscription],
        } as any);
        vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

        const invoice = createMockInvoice(
          subscriptionId,
          customerId,
          paymentIntentId,
          priceId,
          'subscription_create', // initial subscription invoice
        );
        (invoice as any).discount = {
          coupon: { id: 'coupon_25_off' },
          id: 'di_test',
        };

        const event = createMockEvent('invoice.payment_succeeded', invoice);
        event.created = 1_800_000_000;
        await POST(createWebhookRequest(event));
        expect(captureConversion).toHaveBeenCalledExactlyOnceWith(
          'payment-succeeded',
          'user_789',
          paymentIntentId,
          new Date(1_800_000_000_000),
          expect.objectContaining({
            checkout_type: 'subscription',
            renewal: false,
          }),
        );

        expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
          'user_789',
          paymentIntentId,
          subscriptionId,
          28_750, // 25,000 * 1.15 (subscription bonus)
          7.5, // $10 standard with 25% first-month discount
        );
      } finally {
        if (originalCouponId === undefined) {
          delete process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID;
        } else {
          process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID =
            originalCouponId;
        }
        if (originalDiscountPercent === undefined) {
          delete process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_DISCOUNT_PERCENT;
        } else {
          process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_DISCOUNT_PERCENT =
            originalDiscountPercent;
        }
      }
    });

    it('should fail the event when the subscription price is unknown', async () => {
      const subscription = createMockSubscription('price_unknown');
      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_789');

      const invoice = createMockInvoice(
        'sub_test123',
        'cus_test123',
        'pi_unknown_price',
        'price_unknown',
        'subscription_cycle',
      );

      const request = createMockRequest('invoice.payment_succeeded', invoice);
      const response = await POST(request);

      expect(response.status).toBe(500);
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: 'Unknown subscription price ID: "price_unknown"',
        }),
        expect.objectContaining({
          tags: {
            event_type: 'invoice.payment_succeeded',
            section: 'stripe_webhook',
          },
        }),
      );
    });
  });

  describe('Complete Subscription Payment Flow', () => {
    it('should process multiple events from a real subscription payment without duplicating credits', async () => {
      const customerId = 'cus_real_test';
      const subscriptionId = 'sub_real_test';
      const paymentIntentId = 'pi_unique_payment_123';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const subscription = createMockSubscription(priceId);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_real');

      // Simulate the sequence of events from a real Stripe subscription payment
      // Based on the user's actual webhook log:

      // 1. customer.subscription.updated
      const subUpdatedEvent = createMockEvent(
        'customer.subscription.updated',
        subscription,
      );
      const subUpdatedRequest = createWebhookRequest(subUpdatedEvent);
      await POST(subUpdatedRequest);

      // 2. invoice.payment_succeeded - THIS should award credits
      const invoice = createMockInvoice(
        subscriptionId,
        customerId,
        paymentIntentId,
        priceId,
        'subscription_cycle',
      );
      const invoiceRequest = createMockRequest(
        'invoice.payment_succeeded',
        invoice,
      );
      await POST(invoiceRequest);

      // 3. invoice.paid - just updates Redis, no credits
      const invoicePaidRequest = createMockRequest('invoice.paid', invoice);
      await POST(invoicePaidRequest);

      // 4. customer.subscription.updated again
      const subUpdated2Request = createWebhookRequest(subUpdatedEvent);
      await POST(subUpdated2Request);

      // Verify insertSubscriptionCreditTransaction was called exactly ONCE
      // even though multiple events fired
      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledTimes(1);
      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
        'user_real',
        paymentIntentId, // Uses payment_intent as reference_id
        subscriptionId,
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );

      // Verify Redis sync was called multiple times (for each subscription event)
      expect(stripe.subscriptions.list).toHaveBeenCalled();
    });

    it('should handle different payment_intents for recurring payments separately', async () => {
      const customerId = 'cus_recurring_test';
      const subscriptionId = 'sub_recurring_test';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const subscription = createMockSubscription(priceId);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(
        'user_recurring',
      );

      // First month payment
      const invoice1 = createMockInvoice(
        subscriptionId,
        customerId,
        'pi_month1_payment',
        priceId,
        'subscription_cycle',
      );
      const request1 = createMockRequest('invoice.payment_succeeded', invoice1);
      await POST(request1);

      // Second month payment (different payment_intent)
      const invoice2 = createMockInvoice(
        subscriptionId,
        customerId,
        'pi_month2_payment', // Different payment_intent
        priceId,
        'subscription_cycle',
      );
      const request2 = createMockRequest('invoice.payment_succeeded', invoice2);
      await POST(request2);

      // Should insert credits twice, once for each unique payment_intent
      expect(insertSubscriptionCreditTransaction).toHaveBeenCalledTimes(2);
      expect(insertSubscriptionCreditTransaction).toHaveBeenNthCalledWith(
        1,
        'user_recurring',
        'pi_month1_payment',
        subscriptionId,
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );
      expect(insertSubscriptionCreditTransaction).toHaveBeenNthCalledWith(
        2,
        'user_recurring',
        'pi_month2_payment',
        subscriptionId,
        28_750, // 25,000 * 1.15 (subscription bonus)
        10,
      );
    });
  });

  describe('Subscription Lifecycle Events', () => {
    it('should handle customer.subscription.created and only sync to Redis', async () => {
      const customerId = 'cus_test123';
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user-id-123');

      const request = createMockRequest('customer.subscription.created', {
        ...subscription,
        customer: customerId,
      });

      const response = await POST(request);

      expect(response.status).toBe(200);

      // Verify Redis has the subscription data
      const customerData = await getCustomerData(customerId);
      expect(customerData).toBeDefined();
      expect(customerData?.status).toBe('active');

      // Should NOT insert credits - only sync to Redis
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should handle customer.subscription.updated and only sync to Redis', async () => {
      const customerId = 'cus_test123';
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
        'active',
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(
        'user_sub_updated',
      );

      const request = createMockRequest('customer.subscription.updated', {
        ...subscription,
        customer: customerId,
      });

      await POST(request);

      // Verify Redis has the updated subscription data
      const customerData = await getCustomerData(customerId);
      expect(customerData).toBeDefined();
      expect(customerData?.status).toBe('active');

      // Should NOT insert credits - only sync to Redis
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should handle customer.subscription.deleted and update Redis with canceled status', async () => {
      const customerId = 'cus_test123';
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
        'canceled',
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(
        'user_sub_deleted',
      );

      const request = createMockRequest('customer.subscription.deleted', {
        ...subscription,
        customer: customerId,
      });

      await POST(request);

      // Verify that setCustomerData was called (via syncStripeDataToKV)
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();

      // Verify Redis has the canceled status
      const customerData = await getCustomerData(customerId);
      expect(customerData).toBeDefined();
      expect(customerData?.status).toBe('canceled');
      expect(customerData).toMatchObject({
        priceId: process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID,
        status: 'canceled',
        subscriptionId: 'sub_test123',
      });
    });

    it('should handle customer.subscription.paused and only sync to Redis', async () => {
      const customerId = 'cus_test123';
      const subscription = createMockSubscription(
        process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!,
        'paused',
      );

      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue('user_paused');

      const request = createMockRequest('customer.subscription.paused', {
        ...subscription,
        customer: customerId,
      });

      await POST(request);

      // Verify Redis has the paused status
      const customerData = await getCustomerData(customerId);
      expect(customerData).toBeDefined();
      expect(customerData?.status).toBe('paused');

      // Should NOT insert credits for paused subscriptions
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });
  });

  describe('Credit Awards by Subscription Plan - Via Invoice Payment', () => {
    // Subscription credits include 15% bonus (SUBSCRIPTION_BONUS_MULTIPLIER = 1.15)
    const testPlans = [
      {
        expectedAmount: 5,
        expectedCredits: 11_500, // 10,000 * 1.15
        name: 'Starter',
        priceId: process.env.STRIPE_SUBSCRIPTION_STARTER_PRICE_ID,
      },
      {
        expectedAmount: 10,
        expectedCredits: 28_750, // 25,000 * 1.15
        name: 'Standard',
        priceId: process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID,
      },
      {
        expectedAmount: 75,
        expectedCredits: 345_000, // 300,000 * 1.15
        name: 'Pro',
        priceId: process.env.STRIPE_SUBSCRIPTION_PRO_PRICE_ID,
      },
    ];

    testPlans.forEach(({ name, priceId, expectedCredits, expectedAmount }) => {
      it(`should award ${expectedCredits.toLocaleString()} credits for ${name} plan via invoice payment`, async () => {
        const customerId = 'cus_test123';
        const subscriptionId = 'sub_test123';
        const paymentIntentId = `pi_${name.toLowerCase()}_test`;
        const subscription = createMockSubscription(priceId!, 'active');

        vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(
          subscription,
        );
        vi.mocked(stripe.subscriptions.list).mockResolvedValue({
          data: [subscription],
        } as any);

        vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(
          'user_credit_test',
        );

        const invoice = createMockInvoice(
          subscriptionId,
          customerId,
          paymentIntentId,
          priceId!,
          'subscription_cycle',
        );

        const request = createMockRequest('invoice.payment_succeeded', invoice);

        await POST(request);

        expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
          'user_credit_test',
          paymentIntentId, // payment_intent as reference_id
          subscriptionId,
          expectedCredits,
          expectedAmount,
        );
      });
    });
  });

  describe('Promo Enabled - Topup Transactions', () => {
    const originalPromoEnabled = process.env.NEXT_PUBLIC_PROMO_ENABLED;
    const originalStarterBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER;
    const originalStandardBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD;
    const originalProBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_PRO;

    beforeEach(() => {
      // Enable promo for these tests
      process.env.NEXT_PUBLIC_PROMO_ENABLED = 'true';
      process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER = '2000';
      process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD = '7500';
      process.env.NEXT_PUBLIC_PROMO_BONUS_PRO = '105000';
    });

    afterEach(() => {
      // Restore original values
      process.env.NEXT_PUBLIC_PROMO_ENABLED = originalPromoEnabled;
      process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER = originalStarterBonus;
      process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD = originalStandardBonus;
      process.env.NEXT_PUBLIC_PROMO_BONUS_PRO = originalProBonus;
    });

    const userId = 'user_sub_promo_test';
    const testTopupPlans = [
      {
        credits: 12_000,
        dollarAmount: 5.0,
        name: 'Starter',
        packageId: 'starter',
      },
      {
        credits: 32_500,
        dollarAmount: 10.0,
        name: 'Standard',
        packageId: 'standard',
      },
      {
        credits: 405_000,
        dollarAmount: 75.0,
        name: 'Pro',
        packageId: 'pro',
      },
    ];

    testTopupPlans.forEach(({ name, packageId, credits, dollarAmount }) => {
      it(`should process ${name.toLowerCase()} topup with promo bonus (${credits.toLocaleString()} credits)`, async () => {
        const session = createMockCheckoutSession('payment', {
          credits: credits.toString(),
          dollarAmount: dollarAmount.toFixed(2),
          packageId: packageId as 'starter' | 'standard' | 'pro',
          type: 'topup',
          userId,
        });

        const request = createMockRequest(
          'checkout.session.completed',
          session,
        );

        const response = await POST(request);

        expect(response.status).toBe(200);
        expect(insertTopupCreditTransaction).toHaveBeenCalledWith(
          userId,
          'pi_test123',
          credits,
          dollarAmount,
          packageId,
          undefined,
        );
      });
    });

    it('should handle topup with promo code in metadata', async () => {
      const session = createMockCheckoutSession('payment', {
        credits: '32500',
        dollarAmount: '10.00',
        packageId: 'standard',
        promo: 'LAUNCH2024',
        type: 'topup',
        userId: 'user_promo_with_code',
      });

      const request = createMockRequest('checkout.session.completed', session);
      const response = await POST(request);

      expect(response.status).toBe(200);
      expect(insertTopupCreditTransaction).toHaveBeenCalledWith(
        'user_promo_with_code',
        'pi_test123',
        32_500,
        10.0,
        'standard',
        'LAUNCH2024', // Promo code should be included
      );
    });
  });

  describe('Promo Enabled - Subscription Transactions', () => {
    const originalPromoEnabled = process.env.NEXT_PUBLIC_PROMO_ENABLED;
    const originalStarterBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER;
    const originalStandardBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD;
    const originalProBonus = process.env.NEXT_PUBLIC_PROMO_BONUS_PRO;

    beforeEach(() => {
      // Enable promo for these tests
      process.env.NEXT_PUBLIC_PROMO_ENABLED = 'true';
      process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER = '2000';
      process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD = '7500';
      process.env.NEXT_PUBLIC_PROMO_BONUS_PRO = '105000';
    });

    afterEach(() => {
      // Restore original values
      process.env.NEXT_PUBLIC_PROMO_ENABLED = originalPromoEnabled;
      process.env.NEXT_PUBLIC_PROMO_BONUS_STARTER = originalStarterBonus;
      process.env.NEXT_PUBLIC_PROMO_BONUS_STANDARD = originalStandardBonus;
      process.env.NEXT_PUBLIC_PROMO_BONUS_PRO = originalProBonus;
    });

    const userId = 'user_sub_promo_test';

    // Subscription credits include 15% bonus on top of (base + promo)
    // e.g. Starter: (10,000 + 2,000) * 1.15 = 13,800
    const testSubscriptionPlans = [
      {
        expectedAmount: 5,
        expectedCredits: 13_800, // (10,000 + 2,000) * 1.15
        name: 'Starter',
        priceId: process.env.STRIPE_SUBSCRIPTION_STARTER_PRICE_ID,
      },
      {
        expectedAmount: 10,
        expectedCredits: 37_375, // (25,000 + 7,500) * 1.15
        name: 'Standard',
        priceId: process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID,
      },
      {
        expectedAmount: 75,
        expectedCredits: 465_750, // (300,000 + 105,000) * 1.15
        name: 'Pro',
        priceId: process.env.STRIPE_SUBSCRIPTION_PRO_PRICE_ID,
      },
    ];

    testSubscriptionPlans.forEach(
      ({ name, priceId, expectedCredits, expectedAmount }) => {
        it(`should award bonus subscription credits for ${name.toLowerCase()} plan`, async () => {
          const customerId = 'cus_test123';
          const subscriptionId = 'sub_test123';
          const paymentIntentId = `pi_promo_${name.toLowerCase()}_test`;
          const subscription = createMockSubscription(priceId!, 'active');

          vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(
            subscription,
          );
          vi.mocked(stripe.subscriptions.list).mockResolvedValue({
            data: [subscription],
          } as any);

          vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(userId);

          const invoice = createMockInvoice(
            subscriptionId,
            customerId,
            paymentIntentId,
            priceId!,
            'subscription_cycle',
          );

          const request = createMockRequest(
            'invoice.payment_succeeded',
            invoice,
          );

          await POST(request);

          // Subscription credits are awarded via invoice.payment_succeeded with promo bonus
          expect(insertSubscriptionCreditTransaction).toHaveBeenCalledWith(
            userId,
            paymentIntentId,
            subscriptionId,
            expectedCredits,
            expectedAmount,
          );
        });
      },
    );
  });

  describe('Edge Cases', () => {
    it('should handle customer with no subscriptions', async () => {
      const customerId = 'cus_no_subs';
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [],
      } as any);

      const request = createMockRequest('customer.subscription.updated', {
        customer: customerId,
      });

      await POST(request);

      // Verify Redis has status 'none' for customer with no subscriptions
      const customerData = await getCustomerData(customerId);
      expect(customerData).toEqual({
        status: 'none',
      });
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should fail the event when the customer has no user during invoice payment', async () => {
      const customerId = 'cus_unknown';
      const subscriptionId = 'sub_test123';
      const paymentIntentId = 'pi_test_no_user';
      const priceId = process.env.STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID!;

      const subscription = createMockSubscription(priceId);

      vi.mocked(stripe.subscriptions.retrieve).mockResolvedValue(subscription);
      vi.mocked(stripe.subscriptions.list).mockResolvedValue({
        data: [subscription],
      } as any);

      // User not found in database
      // @ts-expect-error
      vi.mocked(getUserIdByStripeCustomerId).mockResolvedValue(null);

      const invoice = createMockInvoice(
        subscriptionId,
        customerId,
        paymentIntentId,
        priceId,
        'subscription_cycle',
      );

      const request = createMockRequest('invoice.payment_succeeded', invoice);

      const response = await POST(request);

      // Credits were not granted, so Stripe must retry.
      expect(response.status).toBe(500);

      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: `User not found with stripe_id: "${customerId}"`,
        }),
        {
          extra: {
            event_id: expect.stringMatching(/^evt_test_/),
            object_id: 'in_test123',
          },
          tags: {
            event_type: 'invoice.payment_succeeded',
            section: 'stripe_webhook',
          },
        },
      );
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });

    it('should handle unrecognized event types gracefully', async () => {
      const request = createMockRequest('customer.created' as any, {
        id: 'cus_new',
      });

      const response = await POST(request);

      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json).toEqual({ received: true });
      expect(insertSubscriptionCreditTransaction).not.toHaveBeenCalled();
    });
  });

  describe('Error Handling', () => {
    it('should return 500 and report a failed grant once', async () => {
      vi.mocked(insertTopupCreditTransaction).mockRejectedValueOnce(
        new Error('Database connection failed'),
      );

      const session = createMockCheckoutSession('payment', {
        credits: '1000',
        dollarAmount: '10',
        packageId: 'starter',
        type: 'topup',
        userId: 'user_123',
      });

      const request = createMockRequest('checkout.session.completed', session);
      const response = await POST(request);

      // A 500 makes Stripe retry; the grant dedupes by payment intent.
      expect(response.status).toBe(500);
      expect(Sentry.captureException).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          message: 'Database connection failed',
        }),
        expect.objectContaining({
          tags: {
            event_type: 'checkout.session.completed',
            section: 'stripe_webhook',
          },
        }),
      );
    });

    it('should return 500 and report a Stripe API error once', async () => {
      vi.mocked(stripe.subscriptions.list).mockRejectedValueOnce(
        new Error('Stripe API error'),
      );

      const request = createMockRequest('customer.subscription.updated', {
        customer: 'cus_error',
      });

      const response = await POST(request);

      expect(response.status).toBe(500);
      expect(Sentry.captureException).toHaveBeenCalledOnce();
    });
  });
});
