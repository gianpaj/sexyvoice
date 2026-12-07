// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it } from 'vitest';

import { CliLoginClient } from '@/app/[lang]/cli/login/cli-login-client';
import messages from '@/messages/en.json';

afterEach(cleanup);

it('defaults to creating a CLI key and requires an explicit rotation choice', async () => {
  const user = userEvent.setup();
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CliLoginClient
        callbackUrl="http://127.0.0.1:1234/callback"
        hasCreateAccess
        keys={[
          {
            created_at: '2026-01-01T00:00:00Z',
            expires_at: null,
            id: 'existing-key',
            key_prefix: 'sv_example',
            last_used_at: null,
            name: 'Existing integration',
          },
        ]}
        state="test-state"
      />
    </NextIntlClientProvider>,
  );

  const createKey = screen.getByRole('checkbox', {
    name: messages.cliLogin.createNew.label,
  });
  const rotateKey = screen.getByRole('radio');
  const continueButton = screen.getByRole('button', {
    name: messages.cliLogin.actions.continue,
  });
  expect(createKey).toBeChecked();
  expect(rotateKey).not.toBeChecked();
  expect(continueButton).toBeEnabled();

  await user.click(createKey);
  expect(rotateKey).not.toBeChecked();
  expect(continueButton).toBeDisabled();

  await user.click(rotateKey);
  expect(rotateKey).toBeChecked();
  expect(continueButton).toBeEnabled();
});
