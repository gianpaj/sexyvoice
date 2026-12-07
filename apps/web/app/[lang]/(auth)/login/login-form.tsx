'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useLocalStorage } from '@/hooks/use-local-storage';
import { useSearchParam } from '@/hooks/use-search-param';
import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';
import type { Locale } from '@/lib/i18n/i18n-config';
import { LogosGoogleIcon } from '@/lib/icons';
import { getSupabaseBrowserClient } from '@/lib/supabase/client';

export function LoginForm({ lang }: { lang: Locale }) {
  const t = useTranslations('auth.login');
  const redirectTo = useSearchParam('redirect_to');
  const initialEmail = useSearchParam('email');
  const linkFailed = useSearchParam('error') === 'link_failed';
  const [lastUsedAuth, setLastUsedAuth] = useLocalStorage('lastUsedAuth', '');
  const [lastUsedAuthFixed] = useState(lastUsedAuth);

  const [email, setEmail] = useState('');
  // The URL is only readable after hydration; keep anything already typed.
  useEffect(() => {
    if (initialEmail) {
      setEmail((current) => current || initialEmail);
    }
  }, [initialEmail]);
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();
  const supabase = getSupabaseBrowserClient();
  const nextPath =
    redirectTo?.startsWith('/') && !redirectTo.startsWith('//')
      ? redirectTo
      : `/${lang}/dashboard/generate`;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);
    setError(null);

    const { error } = await supabase.auth.signInWithPassword({
      email,
      password,
    });

    if (error) {
      setError(error.message || t('error'));
      setIsLoading(false);
      return;
    }
    setLastUsedAuth('email');

    router.push(nextPath);
    router.refresh();
  };

  const signInWithGoogle = async () => {
    setIsLoading(true);
    setError(null);

    const callbackUrl = `${window.location.origin}/auth/callback?redirect_to=${encodeURIComponent(nextPath)}`;
    const { error } = await supabase.auth.signInWithOAuth({
      options: {
        redirectTo: callbackUrl,
      },
      provider: 'google',
    });

    if (error) {
      setError(error.message || t('error'));
      setIsLoading(false);
      return;
    }
    setLastUsedAuth('google');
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
        <div className="flex items-center">
          <Label htmlFor="password">{t('password')}</Label>
          <Link
            className="ml-auto inline-block text-sm underline-offset-4 hover:underline"
            href={`/${lang}/reset-password`}
          >
            {t('forgotPassword')}
          </Link>
        </div>
        <Input
          autoComplete="current-password"
          id="password"
          onChange={(e) => setPassword(e.target.value)}
          required
          type="password"
          value={password}
        />
      </div>

      {(error || linkFailed) && (
        <p className="text-red-500 text-sm">{error ?? t('linkFailed')}</p>
      )}

      <div className="relative">
        {lastUsedAuthFixed === 'email' && <LastUsedBanner />}
        <Button className="w-full" disabled={isLoading} type="submit">
          {isLoading ? t('loading') : t('submit')}
        </Button>
      </div>

      <div className="relative">
        {lastUsedAuthFixed === 'google' && <LastUsedBanner />}
        <Button
          className="w-full gap-[10px]"
          disabled={isLoading}
          onClick={signInWithGoogle}
          variant="secondary"
        >
          <LogosGoogleIcon className="size-5" />
          {t('signInWithGoogle')}
        </Button>
      </div>

      <p className="text-center text-gray-500 text-sm">
        {t('noAccount')}{' '}
        <Link
          className="text-blue-600 hover:text-blue-500"
          href={{
            pathname: `/${lang}/signup`,
            query: getCloneDemoRedirect(nextPath)
              ? { redirect_to: getCloneDemoRedirect(nextPath) }
              : {},
          }}
          prefetch={false}
        >
          {t('signUp')}
        </Link>
      </p>
    </form>
  );
}

function LastUsedBanner() {
  return (
    <Badge
      className="pointer-events-none absolute -top-2 -right-2 z-10 border-none bg-[#6c2243] px-[0.4rem]"
      variant="outline"
    >
      {/* TODO: translate me */}
      <span className="font-normal text-[11px] text-pink-200">Last used</span>
    </Badge>
  );
}
