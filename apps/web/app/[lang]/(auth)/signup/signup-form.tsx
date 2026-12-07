'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useSearchParam } from '@/hooks/use-search-param';
import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';
import type { Locale } from '@/lib/i18n/i18n-config';
import { LogosGoogleIcon } from '@/lib/icons';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

export function SignUpForm({ lang }: { lang: Locale }) {
  const redirectTo = getCloneDemoRedirect(useSearchParam('redirect_to'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const supabase = getSupabaseBrowserClient();
  const router = useRouter();

  const err = useTranslations('errorCodes');
  const t = useTranslations('auth.signup');

  const resolveSignUpErrorMessage = (signUpError: {
    message?: string;
    seconds?: number;
  }): string => {
    const errorCode = signUpError?.message;

    if (errorCode === 'AUTH_PROVIDER_RATELIMIT' && signUpError.seconds) {
      return err('AUTH_PROVIDER_RATELIMIT', {
        time: String(signUpError.seconds),
      });
    }

    const messageKey = errorCode as Parameters<typeof err>[0];
    if (errorCode && err.has(messageKey)) {
      return err(messageKey);
    }

    return t('error');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    try {
      // Check if email is Gmail with + sign and block it.
      // Disposable domains are blocked server-side in /auth/signup.
      if (email.includes('+') && email.toLowerCase().includes('@gmail.com')) {
        setTimeout(() => {
          setError('Error creating account');
          setIsLoading(false);
        }, 5000);
        return;
      }

      const res = await fetch('/auth/signup', {
        body: JSON.stringify({
          email,
          locale: lang,
          password,
          ...(redirectTo ? { redirectTo } : {}),
        }),
        headers: {
          'Content-Type': 'application/json',
        },
        method: 'POST',
      });

      if (res.ok) {
        toast.success(t('signupSuccess'), {
          cancel: (
            <Button onClick={() => toast.dismiss()} size="sm" variant="outline">
              Ok
            </Button>
          ),
          duration: 60_000,
        });
        return;
      }

      const { error: signUpError, data } = await res.json();

      if (signUpError || !data.user) {
        console.error(signUpError, data);
        // TODO: handle if user already exists. Supabase returns a fake user if the email is already registered. (https://github.com/supabase/auth/issues/1517)
        if (signUpError?.message === 'VALIDATION_ERROR_EMAIL_EXISTS') {
          const query = new URLSearchParams({ email });
          if (redirectTo) query.set('redirect_to', redirectTo);
          router.push(`/${lang}/login?${query}`);
        } else {
          setError(resolveSignUpErrorMessage(signUpError ?? {}));
        }
      }
    } catch (_error) {
      console.error(_error);

      setError(t('error') || 'Error creating account');
    } finally {
      setIsLoading(false);
    }
  };

  const loginWithGoogle = async () => {
    setIsLoading(true);
    setError(null);

    const nextPath = encodeURIComponent(redirectTo ?? `/${lang}/dashboard`);

    const { error } = await supabase.auth.signInWithOAuth({
      options: {
        redirectTo: `${window.location.origin}/auth/callback?redirect_to=${nextPath}`,
      },
      provider: 'google',
    });

    if (error) {
      setError(error.message || t('error'));
      setIsLoading(false);
    }
  };

  return (
    <form className="space-y-4" onSubmit={handleSubmit}>
      <div className="grid gap-2">
        <Label htmlFor="email">{t('email')}</Label>
        <Input
          autoComplete="email"
          id="email"
          onChange={(e) => setEmail(e.target.value)}
          required
          type="email"
          value={email}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="password">{t('password')}</Label>
        <Input
          autoComplete="new-password"
          id="password"
          maxLength={72}
          minLength={6}
          onChange={(e) => setPassword(e.target.value)}
          required
          type="password"
          value={password}
        />
      </div>

      {error && <p className="text-red-500 text-sm">{error}</p>}

      <Button className="w-full" disabled={isLoading} type="submit">
        {isLoading ? t('loading') : t('submit')}
      </Button>

      <Button
        className="w-full"
        disabled={isLoading}
        onClick={loginWithGoogle}
        variant="secondary"
      >
        <LogosGoogleIcon />
        Sign up with Google
      </Button>

      <p className="text-center text-gray-500 text-sm">
        {t('hasAccount')}{' '}
        <Link
          className="text-blue-600 hover:text-blue-500"
          href={{
            pathname: `/${lang}/login`,
            query: redirectTo ? { redirect_to: redirectTo } : {},
          }}
          prefetch={false}
        >
          {t('signIn')}
        </Link>
      </p>
    </form>
  );
}
