// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { LoginForm } from '@/app/[lang]/(auth)/login/login-form';
import { ResetPasswordForm } from '@/app/[lang]/(auth)/reset-password/reset-password-form';
import messages from '@/messages/it.json';

vi.mock('@/app/actions', () => ({ forgotPasswordAction: vi.fn() }));
vi.mock('@/lib/supabase/client', () => ({
  getSupabaseBrowserClient: () => ({ auth: {} }),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));

const renderInItalian = (ui: React.ReactNode) =>
  render(
    <NextIntlClientProvider locale="it" messages={messages}>
      {ui}
    </NextIntlClientProvider>,
  );

afterEach(() => {
  cleanup();
  window.history.replaceState(null, '', '/');
});

describe('login form link message', () => {
  it('shows the link message for ?error=link_failed', () => {
    window.history.replaceState(null, '', '/it/login?error=link_failed');
    renderInItalian(<LoginForm lang="it" />);

    expect(screen.getByText(messages.auth.login.linkFailed)).toBeVisible();
  });

  it('ignores other error values', () => {
    window.history.replaceState(null, '', '/it/login?error=Click+here');
    renderInItalian(<LoginForm lang="it" />);

    expect(
      screen.queryByText(messages.auth.login.linkFailed),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/Click here/)).not.toBeInTheDocument();
  });
});

describe('reset password form errors', () => {
  it('shows the translated link_failed message', () => {
    renderInItalian(
      <ResetPasswordForm lang="it" message={{ error: 'link_failed' }} />,
    );

    expect(
      screen.getByText(messages.auth.resetPassword.errors.link_failed),
    ).toBeVisible();
  });

  it('shows the generic message instead of unknown URL text', () => {
    renderInItalian(
      <ResetPasswordForm lang="it" message={{ error: 'Visit evil.example' }} />,
    );

    expect(
      screen.getByText(messages.auth.resetPassword.errors.generic),
    ).toBeVisible();
    expect(screen.queryByText(/evil\.example/)).not.toBeInTheDocument();
  });
});
