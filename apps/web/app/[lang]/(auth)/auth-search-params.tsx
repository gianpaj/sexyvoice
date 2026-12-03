'use client';

import { useSearchParams } from 'next/navigation';

import { HeaderStatic } from '@/components/header-static';
import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';
import type { Locale } from '@/lib/i18n/i18n-config';
import { LoginForm } from './login/login-form';
import { SignUpForm } from './signup/signup-form';

// Login and signup are prerendered, so the query string is only known in the
// browser. Render each of these inside <Suspense> with the same component,
// minus the query values, as the fallback.

export function AuthHeader() {
  const searchParams = useSearchParams();
  return (
    <HeaderStatic
      authRedirectTo={getCloneDemoRedirect(searchParams.get('redirect_to'))}
    />
  );
}

export function LoginFormWithSearchParams({ lang }: { lang: Locale }) {
  const searchParams = useSearchParams();
  return (
    <LoginForm
      initialEmail={searchParams.get('email')}
      lang={lang}
      redirectTo={searchParams.get('redirect_to')}
    />
  );
}

export function SignUpFormWithSearchParams({ lang }: { lang: Locale }) {
  const searchParams = useSearchParams();
  return (
    <SignUpForm
      lang={lang}
      redirectTo={getCloneDemoRedirect(searchParams.get('redirect_to'))}
    />
  );
}
