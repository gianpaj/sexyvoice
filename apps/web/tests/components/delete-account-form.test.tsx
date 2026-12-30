// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { captureException } from '@sentry/nextjs';
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { isValidElement } from 'react';
import { toast } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DeleteAccountForm } from '@/app/[lang]/(dashboard)/dashboard/profile/delete-account-form';
import { handleDeleteAccountAction } from '@/app/actions';
import { STRIPE_BILLING_PORTAL_URL } from '@/lib/stripe/billing-portal';
import messages from '@/messages/en.json';

const { resetAnalytics, replace } = vi.hoisted(() => ({
  resetAnalytics: vi.fn(),
  replace: vi.fn(),
}));
vi.mock('@/lib/posthog-browser', () => ({ resetAnalytics }));
vi.mock('@/lib/i18n/navigation', () => ({ useRouter: () => ({ replace }) }));

vi.mock('@/app/actions', () => ({
  handleDeleteAccountAction: vi.fn(),
}));

vi.mock('sonner', () => ({
  toast: { error: vi.fn() },
}));

describe('DeleteAccountForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(cleanup);

  it('clears the browser identity before leaving the deleted account', async () => {
    vi.mocked(handleDeleteAccountAction).mockResolvedValueOnce({
      deleted: true,
      locale: 'en',
    });
    const pending = Promise.withResolvers<void>();
    resetAnalytics.mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <DeleteAccountForm />
      </NextIntlClientProvider>,
    );
    await user.click(
      screen.getByRole('button', { name: 'Delete account or content' }),
    );
    await user.click(screen.getByRole('button', { name: 'Delete content' }));
    expect(resetAnalytics).toHaveBeenCalledOnce();
    expect(replace).not.toHaveBeenCalled();
    pending.resolve();
    await waitFor(() =>
      expect(replace).toHaveBeenCalledWith('/?success=', { locale: 'en' }),
    );
  });

  it('keeps the profile usable when the deletion request throws', async () => {
    const error = new Error('Failed to fetch');
    vi.mocked(handleDeleteAccountAction).mockRejectedValueOnce(error);
    const user = userEvent.setup();
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <DeleteAccountForm />
      </NextIntlClientProvider>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Delete account or content',
    });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Delete content' }));

    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        messages.profile.dangerZone.deleteAccount.errors.deletionUnconfirmed,
      ),
    );
    expect(captureException).toHaveBeenCalledWith(error);
    expect(resetAnalytics).not.toHaveBeenCalled();
    await user.click(trigger);
    expect(screen.getByRole('alertdialog')).toBeVisible();
  });

  it('blocks another confirmation until a failed deletion can be retried', async () => {
    const pending = Promise.withResolvers<{ error: 'accountBillingBusy' }>();
    vi.mocked(handleDeleteAccountAction).mockReturnValueOnce(pending.promise);
    const user = userEvent.setup();
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <DeleteAccountForm />
      </NextIntlClientProvider>,
    );

    const trigger = screen.getByRole('button', {
      name: 'Delete account or content',
    });
    await user.click(trigger);
    await user.click(screen.getByRole('button', { name: 'Delete content' }));
    expect(trigger).toBeDisabled();
    await user.click(trigger);
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();

    pending.resolve({ error: 'accountBillingBusy' });
    await waitFor(() => expect(trigger).toBeEnabled());
    await user.click(trigger);
    expect(screen.getByRole('alertdialog')).toBeVisible();
    expect(handleDeleteAccountAction).toHaveBeenCalledOnce();
  });

  it.each([
    'subscriptionExists',
    'subscriptionCheckFailed',
    'accountBillingBlocked',
    'accountBillingBusy',
    'chatSettlementPending',
  ] as const)(
    'displays the %s error returned by the server action',
    async (error) => {
      vi.mocked(handleDeleteAccountAction).mockResolvedValue({ error });
      const user = userEvent.setup();
      render(
        <NextIntlClientProvider locale="en" messages={messages}>
          <DeleteAccountForm />
        </NextIntlClientProvider>,
      );

      await user.click(
        screen.getByRole('button', { name: 'Delete account or content' }),
      );
      const dialog = screen.getByRole('alertdialog', {
        name: 'Delete content',
      });
      expect(dialog).toHaveAccessibleDescription(
        /sign up again with the same email, you’ll start with 0 credits/,
      );
      expect(dialog).toHaveAccessibleDescription(
        /email info@sexyvoice\.ai or use the built-in chat\./,
      );
      expect(handleDeleteAccountAction).not.toHaveBeenCalled();
      await user.click(
        within(dialog).getByRole('button', { name: 'Delete content' }),
      );

      await waitFor(() => expect(toast.error).toHaveBeenCalled());
      expect(vi.mocked(toast.error).mock.calls[0][0]).toBe(
        messages.profile.dangerZone.deleteAccount.errors[error],
      );
      expect(handleDeleteAccountAction).toHaveBeenCalledWith({ lang: 'en' });

      const options = vi.mocked(toast.error).mock.calls[0][1];
      if (error === 'subscriptionExists' || error === 'accountBillingBlocked') {
        expect(options).toMatchObject({
          closeButton: true,
          duration: Number.POSITIVE_INFINITY,
        });
      }
      if (error === 'accountBillingBlocked') {
        expect(vi.mocked(toast.error).mock.calls[0][0]).toContain(
          'dashboard chat',
        );
        expect(vi.mocked(toast.error).mock.calls[0][0]).toContain(
          'info@sexyvoice.ai',
        );
      }
      if (error === 'subscriptionExists') {
        expect(isValidElement(options?.action)).toBe(true);
        if (isValidElement(options?.action)) render(options.action);
        expect(
          screen.getByRole('link', { name: 'Manage billing' }),
        ).toHaveAttribute('href', STRIPE_BILLING_PORTAL_URL);
      } else {
        expect(options?.action).toBeUndefined();
      }
    },
  );
});
