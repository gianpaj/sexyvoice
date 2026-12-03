import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Suspense } from 'react';

import Footer from '@/components/footer';
import { HeaderStatic } from '@/components/header-static';
import type { Locale } from '@/lib/i18n/i18n-config';
import { AuthHeader, LoginFormWithSearchParams } from '../auth-search-params';
import { LoginForm } from './login-form';

export default async function LoginPage(props: {
  params: Promise<{ lang: Locale }>;
}) {
  const { lang } = await props.params;
  setRequestLocale(lang);
  const t = await getTranslations({ locale: lang, namespace: 'auth' });

  return (
    <>
      <Suspense fallback={<HeaderStatic />}>
        <AuthHeader />
      </Suspense>
      <main
        className="flex min-h-[calc(100vh-65px)] flex-col justify-center bg-linear-to-br from-gray-900 to-gray-800 p-4 pt-11 sm:min-h-screen sm:items-center sm:pt-0"
        id="main-content"
      >
        <div className="w-full max-w-md">
          <div className="rounded-2xl bg-background p-8 shadow-xl">
            <h1 className="mb-2 text-center font-bold text-3xl">
              {t('login.title')}
            </h1>
            <p className="mb-8 text-center text-muted-foreground">
              {t('login.subtitle')}
            </p>
            <Suspense fallback={<LoginForm lang={lang} />}>
              <LoginFormWithSearchParams lang={lang} />
            </Suspense>
          </div>
        </div>
      </main>
      <Footer lang={lang} />
    </>
  );
}
