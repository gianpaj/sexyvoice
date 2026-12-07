import { NextResponse } from 'next/server';
import z from 'zod';

import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';
import { isDisposableEmail } from '@/lib/disposable-email';
import { i18n } from '@/lib/i18n/i18n-config';
import { createClient } from '@/lib/supabase/server';

interface ParsedError {
  message: string;
  seconds?: number | null;
}

const ERROR_PATTERNS: Array<{
  match: (message: string) => boolean;
  parse: (message: string) => ParsedError;
}> = [
  {
    match: (msg) =>
      msg.startsWith('For security purposes, you can only request this after'),
    parse: (msg) => {
      const secondsMatch = msg.match(/(\d+)\s+seconds/);
      const seconds = secondsMatch
        ? Number.parseInt(secondsMatch[1], 10)
        : null;
      return { message: 'AUTH_PROVIDER_RATELIMIT', seconds };
    },
  },
  {
    match: (msg) => msg.startsWith('Email already exists'),
    parse: () => ({ message: 'VALIDATION_ERROR_EMAIL_EXISTS' }),
  },
];

function parseSignUpError(
  errorMessage: string | undefined,
): ParsedError | null {
  if (!errorMessage) {
    return null;
  }

  // Check against known error patterns
  for (const { match, parse } of ERROR_PATTERNS) {
    if (match(errorMessage)) {
      return parse(errorMessage);
    }
  }

  // Fallback to raw message
  return { message: errorMessage };
}

export async function POST(request: Request) {
  const supabase = await createClient();

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: { message: 'Invalid request body' } },
      { status: 400 },
    );
  }

  const schema = z.object({
    email: z.email(),
    password: z.string().min(6).max(72),
    redirectTo: z.string().max(500).optional(),
    locale: z.enum(i18n.locales).optional().catch(undefined),
  });

  const result = schema.safeParse(body);

  if (!result.success) {
    const firstErrorMessage =
      result.error.issues[0]?.message || 'Validation failed';
    return NextResponse.json(
      { error: { message: firstErrorMessage } },
      { status: 400 },
    );
  }

  const { email, password } = result.data;
  const { locale } = result.data;
  // Without a path, /auth/callback sends the new user to the English dashboard.
  const redirectTo =
    getCloneDemoRedirect(result.data.redirectTo) ??
    (locale ? `/${locale}/dashboard` : null);
  const emailRedirectTo = `${process.env.NEXT_PUBLIC_SITE_URL}/auth/callback${redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : ''}`;

  if (isDisposableEmail(email)) {
    return NextResponse.json(
      { error: { message: 'VALIDATION_ERROR_DISPOSABLE_EMAIL' } },
      { status: 400 },
    );
  }

  const { error: signUpError, data } = await supabase.auth.signUp({
    email,
    options: {
      // Readers of user_metadata.locale fall back to English when it's absent.
      ...(locale ? { data: { locale } } : {}),
      emailRedirectTo,
    },
    password,
  });

  if (signUpError || !data.user) {
    const parsedError = parseSignUpError(signUpError?.message);

    const isRateLimitError = parsedError?.message === 'AUTH_PROVIDER_RATELIMIT';
    const hasRetryAfter =
      isRateLimitError &&
      typeof parsedError?.seconds === 'number' &&
      Number.isFinite(parsedError.seconds);

    return NextResponse.json(
      {
        data,
        error: parsedError,
      },
      {
        headers: hasRetryAfter
          ? { 'Retry-After': String(parsedError?.seconds) }
          : undefined,
        status: isRateLimitError ? 429 : 400,
      },
    );
  }

  return NextResponse.json(
    { data: { message: 'User created' } },
    { status: 201 },
  );
}
