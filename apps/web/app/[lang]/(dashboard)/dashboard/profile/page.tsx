import { isCallMemoryEnabled } from '@sexyvoice/voice-chat/memory';
import { getTranslations } from 'next-intl/server';

import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card';
import { createDashboardMetadata } from '@/lib/dashboard-metadata';
import type { Locale } from '@/lib/i18n/i18n-config';
import { createClient } from '@/lib/supabase/server';
import { DeleteAccountForm } from './delete-account-form';
import { DeleteMemoryForm } from './delete-memory-form';
import { MemorySettingForm } from './memory-setting-form';
import { SecurityForm } from './security-form';

export const generateMetadata = createDashboardMetadata('/dashboard/profile');

export default async function ProfilePage(props: {
  params: Promise<{ lang: Locale }>;
}) {
  const { lang } = await props.params;
  const t = await getTranslations({ locale: lang, namespace: 'profile' });
  const supabase = await createClient();
  // biome-ignore lint/plugin/use-verified-claims: Password verification and the memory setting need current Auth data.
  const { data } = await supabase.auth.getUser();
  const user = data?.user;

  if (!user) {
    return <div>{t('notLoggedIn')}</div>;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <Card>
        <CardHeader>
          <CardTitle>{t('security.title')}</CardTitle>
          <CardDescription>{t('security.description')}</CardDescription>
        </CardHeader>
        <CardContent>
          <SecurityForm email={user.email} />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('memory.title')}</CardTitle>
          <CardDescription>{t('memory.description')}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          <MemorySettingForm
            initialEnabled={isCallMemoryEnabled(user.user_metadata)}
          />
          <DeleteMemoryForm />
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>{t('dangerZone.title')}</CardTitle>
        </CardHeader>
        <CardContent>
          <DeleteAccountForm />
        </CardContent>
      </Card>
    </div>
  );
}
