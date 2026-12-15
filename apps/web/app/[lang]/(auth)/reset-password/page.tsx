import { getTranslations } from 'next-intl/server';

import { HeaderStatic } from '@/components/header-static';
import type { Locale } from '@/lib/i18n/i18n-config';
import { type Message, ResetPasswordForm } from './reset-password-form';

export default async function ResetPasswordPage(props: {
  params: Promise<{ lang: Locale }>;
  searchParams: Promise<Message>;
}) {
  const [{ lang }, searchParams] = await Promise.all([
    props.params,
    props.searchParams,
  ]);
  const t = await getTranslations({
    locale: lang,
    namespace: 'auth.resetPassword',
  });

  return (
    <>
      <HeaderStatic />
      <div className="flex min-h-[calc(100vh-65px)] flex-col justify-center bg-linear-to-br from-gray-900 to-gray-800 p-4 pt-11 sm:min-h-screen sm:items-center sm:pt-0">
        <div className="w-full max-w-md">
          <div className="bg-background rounded-2xl p-8 shadow-xl">
            <h1 className="mb-2 text-center text-3xl font-bold">
              {t('title')}
            </h1>
            <p className="text-muted-foreground mb-8 text-sm">
              {t('subtitle')}
            </p>
            <ResetPasswordForm lang={lang} message={searchParams} />
          </div>
        </div>
      </div>
    </>
  );
}
