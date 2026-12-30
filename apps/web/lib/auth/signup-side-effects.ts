import { captureMessage } from '@sentry/nextjs';
import type { User } from '@supabase/supabase-js';

import { captureConversion } from '@/lib/conversion-events';
import { INTERNAL_USER_EMAILS } from '@/lib/internal-users';
import { readAttribution } from '@/lib/signup-attribution';
import { createOrRetrieveCustomer } from '@/lib/stripe/stripe-admin';

export type SignupLoginType = 'email' | 'social';

export async function recordSignupSideEffects(
  user: User,
  loginType: SignupLoginType,
  request: Request,
  locale: string,
) {
  const email = user.email;

  if (!email) {
    captureMessage(
      'Signup side effects skipped because user email is missing.',
      {
        level: 'error',
        tags: {
          area: 'auth',
          flow: 'signup-side-effects',
        },
        extra: {
          userId: user.id,
          loginType,
        },
      },
    );
    return;
  }

  const stripeId = await createOrRetrieveCustomer(user.id, email);
  if (!stripeId) {
    console.error('Failed to create Stripe customer.');
    captureMessage('Failed to create Stripe customer.', {
      level: 'error',
      user: { id: user.id, email },
    });
  }

  // OAuth callbacks also run on returning logins.
  const confirmed = user.email_confirmed_at ?? user.created_at;
  if (
    user.last_sign_in_at &&
    Date.parse(user.last_sign_in_at) - Date.parse(confirmed) > 60_000
  )
    return;
  const acquisition = {
    ...readAttribution(request),
    locale,
    signup_method: user.app_metadata.provider ?? loginType,
  };
  captureConversion(
    'sign-up',
    user.id,
    user.id,
    new Date(user.created_at),
    {
      ...acquisition,
      login_type: loginType,
      $set_once: acquisition,
    },
    {
      enrollSignup:
        process.env.VERCEL_ENV === 'production' &&
        !INTERNAL_USER_EMAILS.some(
          (address) => address === email.toLowerCase(),
        ),
    },
  );
}
