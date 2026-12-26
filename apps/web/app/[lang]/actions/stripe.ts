'use server';

import { captureException, captureMessage } from '@sentry/nextjs';
import Stripe from 'stripe';

import { captureConversion } from '@/lib/conversion-events';
import { isE2E } from '@/lib/e2e-mode';
import {
  AccountBillingError,
  type AccountBillingErrorCode,
  acquireAccountBillingOperation,
  releaseAccountBillingOperation,
} from '@/lib/stripe/account-billing';
import {
  getSubscriptionPackages,
  getTopupPackages,
  type PackageType,
} from '@/lib/stripe/pricing';
import {
  hasAnySubscriptionHistory,
  isStripeCouponUsable,
  stripe,
} from '@/lib/stripe/stripe-admin';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getUserById } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';

const CHECKOUT_CONFIGURATION_ERROR = 'CHECKOUT_CONFIGURATION_ERROR';
const CHECKOUT_INVALID_PACKAGE_ID = 'CHECKOUT_INVALID_PACKAGE_ID';

const checkoutRequestAttempts = new Map<string, number>();
stripe.on('request', ({ idempotency_key }) => {
  if (!idempotency_key) return;
  const attempts = checkoutRequestAttempts.get(idempotency_key);
  if (attempts !== undefined) {
    checkoutRequestAttempts.set(idempotency_key, attempts + 1);
  }
});

// Only explicit input-validation codes qualify; a generic 400 can follow execution.
// https://docs.stripe.com/api/idempotent_requests
// https://docs.stripe.com/error-codes
const CHECKOUT_VALIDATION_ERRORS = new Set([
  'parameter_invalid_empty',
  'parameter_invalid_integer',
  'parameter_invalid_string_blank',
  'parameter_invalid_string_empty',
  'parameter_missing',
  'parameter_unknown',
  'parameters_exclusive',
]);

function isDefinitiveCheckoutRejection(error: unknown): boolean {
  if (!(error instanceof Stripe.errors.StripeError)) return false;
  if (error.headers?.['stripe-should-retry'] === 'true') return false;

  return (
    (error instanceof Stripe.errors.StripeAuthenticationError &&
      error.statusCode === 401) ||
    (error instanceof Stripe.errors.StripePermissionError &&
      error.statusCode === 403) ||
    (error instanceof Stripe.errors.StripeInvalidRequestError &&
      error.statusCode === 400 &&
      CHECKOUT_VALIDATION_ERRORS.has(error.code ?? ''))
  );
}

type CheckoutPackageId = Exclude<PackageType, 'free'>;

const CHECKOUT_PACKAGE_IDS = Object.keys(getTopupPackages('en')).filter(
  (packageId): packageId is CheckoutPackageId => packageId !== 'free',
);

const isCheckoutPackageId = (value: unknown): value is CheckoutPackageId =>
  typeof value === 'string' &&
  CHECKOUT_PACKAGE_IDS.includes(value as CheckoutPackageId);

const shouldReportCheckoutConfigurationError = () =>
  process.env.VERCEL_ENV === 'production';

const shouldReportInvalidCheckoutPackageId = () =>
  process.env.VERCEL_ENV === 'production';

const isCheckoutSetupError = (
  error: unknown,
): error is Error & { cause: unknown } =>
  Error.isError(error) &&
  [CHECKOUT_CONFIGURATION_ERROR, CHECKOUT_INVALID_PACKAGE_ID].includes(
    String(error.cause),
  );

function reportCheckoutSetupError(
  error: Error & { cause: unknown },
  packageId: CheckoutPackageId,
) {
  if (
    error.cause === CHECKOUT_INVALID_PACKAGE_ID &&
    shouldReportInvalidCheckoutPackageId()
  ) {
    captureMessage('Invalid checkout package id submitted.', {
      extra: {
        available_packages: CHECKOUT_PACKAGE_IDS,
        packageId,
        vercelEnv: process.env.VERCEL_ENV ?? null,
      },
      level: 'info',
      tags: {
        event_type: 'invalid_package_id',
        section: 'stripe_actions',
      },
    });
  }

  if (
    error.cause === CHECKOUT_CONFIGURATION_ERROR &&
    shouldReportCheckoutConfigurationError()
  ) {
    captureException(error, {
      extra: {
        available_packages: Object.keys(getTopupPackages('en')),
        packageId,
        vercelEnv: process.env.VERCEL_ENV ?? null,
      },
      tags: {
        event_type: 'missing_price_id',
        section: 'stripe_actions',
      },
    });
  }
}

interface CheckoutMetadataBase {
  packageId: CheckoutPackageId;
  userId: string;
}

export interface TopupCheckoutMetadata extends CheckoutMetadataBase {
  credits: string;
  dollarAmount: string;
  promo?: string;
  type: 'topup';
}

interface SubscriptionCheckoutMetadata extends CheckoutMetadataBase {
  credits?: string;
  subscriptionDiscountCouponId?: string;
  type: 'subscription';
}

export type CheckoutMetadata =
  | SubscriptionCheckoutMetadata
  | TopupCheckoutMetadata;

interface CheckoutIdentity {
  email?: string;
  id: string;
}

async function getCheckoutStripeId(
  user: CheckoutIdentity,
  packageId: CheckoutPackageId,
): Promise<string> {
  const userData = await getUserById(user.id);
  // biome-ignore lint/complexity/useOptionalChain: needed
  if (!(userData && userData.stripe_id)) {
    const error = new Error('User not found or Stripe ID missing');
    captureException(error, {
      extra: {
        has_stripe_id: !!userData?.stripe_id,
        has_user_data: !!userData,
        packageId,
      },
      tags: {
        event_type: 'user_validation_error',
        section: 'stripe_actions',
      },
      user: { email: user.email, id: user.id },
    });
    throw error;
  }

  return userData.stripe_id;
}

export async function createCheckoutSession(
  data: FormData,
  packageId: CheckoutPackageId,
): Promise<{
  client_secret: string | null;
  error?: AccountBillingErrorCode;
  url: string | null;
}> {
  let billingOperation:
    | Awaited<ReturnType<typeof acquireAccountBillingOperation>>
    | undefined;
  let checkoutRequestStarted = false;
  let checkoutRequestCompleted = false;
  let checkoutUserId: string | undefined;
  try {
    const ui_mode = data.get(
      'uiMode',
    ) as Stripe.Checkout.SessionCreateParams.UiMode;
    const checkoutType =
      (data.get('type') as CheckoutMetadata['type']) || 'topup';
    const lang = 'en';

    if (!isCheckoutPackageId(packageId)) {
      throw new Error('Invalid checkout package', {
        cause: CHECKOUT_INVALID_PACKAGE_ID,
      });
    }

    if (isE2E()) {
      return {
        client_secret: null,
        url: null,
      };
    }

    const package_ =
      checkoutType === 'subscription'
        ? getSubscriptionPackages('en')[packageId]
        : getTopupPackages('en')[packageId];

    // Verify the price ID exists to avoid runtime errors
    if (!package_?.priceId) {
      throw new Error('Checkout package missing price ID', {
        cause: CHECKOUT_CONFIGURATION_ERROR,
      });
    }

    const supabase = await createClient();
    const claims = await getVerifiedClaims(supabase);

    if (!claims?.sub) {
      const error = new Error('Unauthorized checkout session request');
      captureException(error, {
        extra: {
          checkoutType,
          packageId,
        },
        tags: {
          event_type: 'auth_error',
          section: 'stripe_actions',
        },
      });
      throw error;
    }

    checkoutUserId = claims.sub;
    billingOperation = await acquireAccountBillingOperation(
      claims.sub,
      'checkout',
    );
    const stripeId = await getCheckoutStripeId(
      { email: claims.email, id: claims.sub },
      packageId,
    );

    const subscriptionDiscountCouponId =
      process.env.STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID;
    const shouldApplySubscriptionDiscount =
      checkoutType === 'subscription' &&
      !!subscriptionDiscountCouponId &&
      !(await hasAnySubscriptionHistory(stripeId)) &&
      (await isStripeCouponUsable(subscriptionDiscountCouponId));

    const metadata: CheckoutMetadata =
      checkoutType === 'subscription'
        ? {
            packageId,
            type: 'subscription',
            credits: package_.credits.toString(),
            userId: claims.sub,
            ...(shouldApplySubscriptionDiscount && {
              subscriptionDiscountCouponId,
            }),
          }
        : {
            credits: package_.credits.toString(),
            dollarAmount: package_.dollarAmount.toString(),
            packageId,
            type: 'topup',
            userId: claims.sub,
            ...(process.env.NEXT_PUBLIC_PROMO_ENABLED === 'true' && {
              promo: process.env.NEXT_PUBLIC_PROMO_ID,
            }),
          };

    checkoutRequestAttempts.set(billingOperation.token, 0);
    checkoutRequestStarted = true;
    const checkoutSession: Stripe.Checkout.Session =
      await stripe.checkout.sessions.create(
        {
          customer: stripeId,
          expires_at: billingOperation.checkoutExpiresAt,
          line_items: [
            {
              price: package_.priceId,
              quantity: 1,
            },
          ],
          mode: checkoutType === 'subscription' ? 'subscription' : 'payment',
          ...(shouldApplySubscriptionDiscount && {
            discounts: [
              {
                coupon: subscriptionDiscountCouponId,
              },
            ],
          }),
          ...(ui_mode === 'hosted' && {
            cancel_url: `${process.env.NEXT_PUBLIC_SITE_URL}/${lang}/dashboard/credits?canceled=true`,
            success_url: `${process.env.NEXT_PUBLIC_SITE_URL}/${lang}/dashboard/credits?session_id={CHECKOUT_SESSION_ID}`,
          }),
          metadata: metadata as unknown as Stripe.MetadataParam,
          ui_mode,
        },
        { idempotencyKey: billingOperation.token },
      );
    checkoutRequestCompleted = true;
    captureConversion(
      'checkout-started',
      claims.sub,
      checkoutSession.id,
      new Date(checkoutSession.created * 1000),
      {
        checkout_type:
          checkoutType === 'subscription' ? 'subscription' : 'topup',
        package_id: packageId,
      },
    );

    return {
      client_secret: checkoutSession.client_secret,
      url: checkoutSession.url,
    };
  } catch (error) {
    if (error instanceof AccountBillingError) {
      captureMessage('Checkout blocked by account billing state.', {
        level: 'info',
        tags: {
          event_type:
            error.code === 'accountBillingBlocked'
              ? 'checkout_billing_blocked'
              : 'checkout_billing_busy',
          section: 'stripe_actions',
        },
        user: { id: checkoutUserId },
      });
      return { client_secret: null, error: error.code, url: null };
    }

    if (
      billingOperation &&
      checkoutRequestAttempts.get(billingOperation.token) === 1 &&
      isDefinitiveCheckoutRejection(error)
    ) {
      checkoutRequestCompleted = true;
    }

    console.error('Error creating checkout session:', error);
    if (isCheckoutSetupError(error)) {
      reportCheckoutSetupError(error, packageId);
      throw error;
    }

    captureException(error, {
      extra: {
        checkout_type: data.get('type') || 'topup',
        error_message: error instanceof Error ? error.message : String(error),
        packageId,
        ui_mode: data.get('uiMode'),
      },
      tags: {
        event_type: 'checkout_session_creation_error',
        section: 'stripe_actions',
      },
    });
    throw error;
  } finally {
    if (billingOperation) {
      checkoutRequestAttempts.delete(billingOperation.token);
    }
    // A failed request can still create a session at Stripe. Keep its reservation
    // until that session's fixed expiration has passed.
    if (
      billingOperation &&
      (!checkoutRequestStarted || checkoutRequestCompleted)
    ) {
      await releaseAccountBillingOperation(billingOperation);
    }
  }
}
