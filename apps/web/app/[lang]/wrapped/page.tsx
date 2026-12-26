import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';

import type { Locale } from '@/lib/i18n/i18n-config';
import { PlatformWrappedClient, WRAPPED_YEAR } from './wrapped.client';

interface Props {
  params: Promise<{ lang: Locale }>;
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { lang } = await params;
  const t = await getTranslations({ locale: lang, namespace: 'wrapped' });
  return {
    description: t('description', { year: WRAPPED_YEAR }),
    title: t('title', { year: WRAPPED_YEAR }),
  };
}

export default async function PlatformWrappedPage({ params }: Props) {
  const { lang } = await params;
  setRequestLocale(lang);
  return <PlatformWrappedClient />;
}
