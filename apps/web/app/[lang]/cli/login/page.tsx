import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';

import Footer from '@/components/footer';
import { HeaderStatic } from '@/components/header-static';
import { MAX_ACTIVE_API_KEYS } from '@/lib/api/auth';
import { isAllowedCliCallbackUrl } from '@/lib/api/cli-login';
import type { Locale } from '@/lib/i18n/i18n-config';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { hasUserPaid } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import { CliLoginClient } from './cli-login-client';

export default async function CliLoginPage(props: {
  params: Promise<{ lang: Locale }>;
  searchParams: Promise<{ callback_url?: string; state?: string }>;
}) {
  const { lang } = await props.params;
  const { callback_url, state } = await props.searchParams;
  const t = await getTranslations({ locale: lang, namespace: 'cliLogin' });

  if (!(callback_url && state && isAllowedCliCallbackUrl(callback_url))) {
    return (
      <>
        <HeaderStatic />
        <main className="mx-auto flex min-h-[calc(100vh-65px)] w-full max-w-3xl items-center px-4 py-12">
          <div className="rounded-2xl border bg-background p-8 shadow-sm">
            <h1 className="font-bold text-2xl">{t('invalidRequest.title')}</h1>
            <p className="mt-3 text-muted-foreground">
              {t('invalidRequest.description')}
            </p>
          </div>
        </main>
        <Footer lang={lang} />
      </>
    );
  }

  const supabase = await createClient();
  const claims = await getVerifiedClaims(supabase);

  const redirectTo = `/${lang}/cli/login?callback_url=${encodeURIComponent(callback_url)}&state=${encodeURIComponent(state)}`;
  if (!claims?.sub) {
    redirect(`/${lang}/login?redirect_to=${encodeURIComponent(redirectTo)}`);
  }

  const [{ data: keys }, isPaidUser] = await Promise.all([
    supabase
      .from('api_keys')
      .select(
        'id, name, key_prefix, created_at, last_used_at, expires_at, is_active',
      )
      .eq('user_id', claims.sub)
      .eq('is_active', true)
      .order('created_at', { ascending: false }),
    hasUserPaid(claims.sub),
  ]);

  const isAtKeyLimit = (keys?.length ?? 0) >= MAX_ACTIVE_API_KEYS;
  const keyCreationBlockedBy =
    (isPaidUser ? null : 'paidOnly') ?? (isAtKeyLimit ? 'keyLimit' : null);

  const visibleKeys =
    keys?.filter(
      (key) =>
        key.is_active &&
        !(key.expires_at && new Date(key.expires_at) <= new Date()),
    ) ?? [];

  return (
    <>
      <HeaderStatic />
      <main className="mx-auto flex min-h-[calc(100vh-65px)] w-full max-w-3xl items-center px-4 py-12">
        <CliLoginClient
          callbackUrl={callback_url}
          keyCreationBlockedBy={keyCreationBlockedBy}
          keys={visibleKeys}
          state={state}
        />
      </main>
      <Footer lang={lang} />
    </>
  );
}
