// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import { CliLoginClient } from '@/app/[lang]/cli/login/cli-login-client';
import messages from '@/messages/en.json';

const callbackUrl = 'http://127.0.0.1:1234/callback';
const existingKey = {
  created_at: '2026-01-01T00:00:00Z',
  expires_at: null,
  id: 'existing-key',
  key_prefix: 'sv_example',
  last_used_at: null,
  name: 'Existing integration',
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderLogin(keyCreationBlockedBy: 'paidOnly' | 'keyLimit' | null) {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValue(
      Response.json({ error: 'Test response' }, { status: 400 }),
    );
  vi.stubGlobal('fetch', fetchMock);

  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CliLoginClient
        callbackUrl={callbackUrl}
        keyCreationBlockedBy={keyCreationBlockedBy}
        keys={[existingKey]}
        state="test-state"
      />
    </NextIntlClientProvider>,
  );

  return {
    continueButton: screen.getByRole('button', {
      name: messages.cliLogin.actions.continue,
    }),
    createKey: screen.getByRole('checkbox', {
      name: messages.cliLogin.createNew.label,
    }),
    fetchMock,
    rotateKey: screen.getByRole('radio'),
    user: userEvent.setup(),
  };
}

it('submits a dedicated CLI key by default', async () => {
  const { continueButton, createKey, fetchMock, rotateKey, user } =
    renderLogin(null);

  expect(createKey).toBeChecked();
  expect(rotateKey).not.toBeChecked();
  await user.click(continueButton);
  await screen.findByText('Test response');

  expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
    '/api/cli-login-sessions',
    expect.objectContaining({
      body: JSON.stringify({
        callback_url: callbackUrl,
        name: 'CLI',
        state: 'test-state',
      }),
      method: 'POST',
    }),
  );
});

it.each([null, 'paidOnly', 'keyLimit'] as const)(
  'requires an explicit selection to rotate a key (%s)',
  async (keyCreationBlockedBy) => {
    const { continueButton, createKey, fetchMock, rotateKey, user } =
      renderLogin(keyCreationBlockedBy);

    if (keyCreationBlockedBy === null) {
      await user.click(createKey);
    } else {
      expect(createKey).toBeDisabled();
      expect(
        screen.getByText(messages.cliLogin.createNew[keyCreationBlockedBy]),
      ).toBeInTheDocument();
    }

    expect(rotateKey).not.toBeChecked();
    expect(continueButton).toBeDisabled();

    await user.click(rotateKey);
    await user.click(continueButton);
    await screen.findByText('Test response');

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      '/api/cli-login-sessions',
      expect.objectContaining({
        body: JSON.stringify({
          api_key_id: existingKey.id,
          callback_url: callbackUrl,
          state: 'test-state',
        }),
        method: 'POST',
      }),
    );
  },
);
