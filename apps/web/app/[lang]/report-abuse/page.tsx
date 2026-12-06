import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import Footer from '@/components/footer';
import { HeaderStatic } from '@/components/header-static';
import type { Locale } from '@/lib/i18n/i18n-config';
import { ABUSE_REPORT_EMAIL } from '@/lib/report-abuse';
import { routing } from '@/src/i18n/routing';
import { ReportAbuseForm } from './report-abuse-form';

interface Props {
  params: Promise<{ lang: Locale }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  const t = await getTranslations({ locale: lang, namespace: 'reportAbuse' });
  return {
    alternates: {
      canonical: `/${lang}/report-abuse`,
      languages: Object.fromEntries(
        routing.locales.map((locale) => [locale, `/${locale}/report-abuse`]),
      ),
    },
    description: t('description'),
    title: t('title'),
  };
}

export default async function ReportAbusePage({ params }: Props) {
  const { lang } = await params;
  setRequestLocale(lang);
  const t = await getTranslations({ locale: lang, namespace: 'reportAbuse' });

  return (
    <>
      <HeaderStatic />
      <main
        className="mx-auto max-w-xl px-4 py-10 sm:px-6 sm:py-16"
        id="main-content"
      >
        <h1 className="text-balance font-bold text-3xl tracking-tight sm:text-4xl">
          {t('title')}
        </h1>
        <p className="mt-4 text-pretty text-muted-foreground leading-relaxed">
          {t('description')}
        </p>
        <p className="mt-3 text-pretty text-muted-foreground text-sm">
          {t.rich('contact', {
            address: ABUSE_REPORT_EMAIL,
            email: (chunks) => (
              <a
                className="text-foreground underline underline-offset-4"
                href={`mailto:${ABUSE_REPORT_EMAIL}`}
              >
                {chunks}
              </a>
            ),
          })}
        </p>
        <ReportAbuseForm lang={lang} />
      </main>
      <Footer lang={lang} />
    </>
  );
}
