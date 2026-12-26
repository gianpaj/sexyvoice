'use client';

import { captureException } from '@sentry/nextjs';
import { AlertCircle, OctagonAlert } from 'lucide-react';
import { unstable_rethrow } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import { useTransition } from 'react';
import { toast } from 'sonner';

import { handleDeleteAccountAction } from '@/app/actions';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button, buttonVariants } from '@/components/ui/button';
import { useRouter } from '@/lib/i18n/navigation';
import { resetAnalytics } from '@/lib/posthog-browser';
import { STRIPE_BILLING_PORTAL_URL } from '@/lib/stripe/billing-portal';

export function DeleteAccountForm() {
  const t = useTranslations('profile.dangerZone.deleteAccount');
  const locale = useLocale();
  const router = useRouter();
  const [isDeleting, startTransition] = useTransition();

  const handleDeleteAccount = async () => {
    const result = await handleDeleteAccountAction({ lang: locale }).catch(
      (error) => {
        unstable_rethrow(error);
        captureException(error);
        return { error: 'deletionUnconfirmed' as const };
      },
    );
    if ('deleted' in result) {
      // Server-side sign-out does not emit a browser SIGNED_OUT event.
      await resetAnalytics();
      router.replace('/?success=', { locale: result.locale });
      return;
    }
    if (result?.error === 'subscriptionExists') {
      toast.error(t('errors.subscriptionExists'), {
        action: (
          <a
            className="font-medium underline underline-offset-4"
            href={STRIPE_BILLING_PORTAL_URL}
          >
            {t('errors.manageBilling')}
          </a>
        ),
        closeButton: true,
        duration: Number.POSITIVE_INFINITY,
      });
    } else if (result?.error === 'accountBillingBlocked') {
      toast.error(t('errors.accountBillingBlocked'), {
        closeButton: true,
        duration: Number.POSITIVE_INFINITY,
      });
    } else if (result?.error) {
      toast.error(t(`errors.${result.error}`));
    }
  };

  return (
    <div className="space-y-6">
      <Alert className="flex items-center gap-3" variant="destructive">
        <AlertCircle className="size-4" />
        <AlertDescription>{t('alertTitle')}</AlertDescription>
      </Alert>

      <AlertDialog>
        <div className="flex justify-end">
          <AlertDialogTrigger asChild>
            <Button disabled={isDeleting} variant="destructive">
              {t('button')}
            </Button>
          </AlertDialogTrigger>
        </div>
        <AlertDialogContent data-testid="delete-account-dialog">
          <AlertDialogHeader className="items-center">
            <AlertDialogTitle>
              <div className="bg-destructive/10 mx-auto mb-2 flex h-14 w-14 items-center justify-center rounded-full">
                <OctagonAlert className="text-destructive h-7 w-7" />
              </div>
              {t('confirmTitle')}
            </AlertDialogTitle>
            <AlertDialogDescription className="text-left text-[15px] whitespace-break-spaces">
              {t('confirmDescription')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter className="mt-2 sm:justify-center">
            <AlertDialogCancel>{t('cancel')}</AlertDialogCancel>
            <AlertDialogAction
              className={buttonVariants({ variant: 'destructive' })}
              disabled={isDeleting}
              onClick={() => startTransition(handleDeleteAccount)}
            >
              {t('continue')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
