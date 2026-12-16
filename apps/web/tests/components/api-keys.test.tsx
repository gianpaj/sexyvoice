// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, expect, it, vi } from 'vitest';

import { ApiKeys } from '@/app/[lang]/(dashboard)/dashboard/api-keys/api-keys';
import messages from '@/messages/en.json';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function renderApiKeys(isPaidUser: boolean) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => Response.json({ data: [] })),
  );
  render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <ApiKeys isPaidUser={isPaidUser} />
    </NextIntlClientProvider>,
  );
}

async function openNewKey(isPaidUser: boolean) {
  renderApiKeys(isPaidUser);
  fireEvent.click(screen.getByRole('button', { name: 'New Key' }));
  return within(await screen.findByRole('dialog'));
}

it('directs free users to credits without offering key creation', async () => {
  const dialog = await openNewKey(false);
  expect(
    dialog.getByText('Subscribe or add credits to create API keys.'),
  ).toBeVisible();
  expect(dialog.getByRole('link', { name: 'Add credits' })).toHaveAttribute(
    'href',
    '/en/dashboard/credits',
  );
  expect(dialog.queryByRole('button', { name: 'Create' })).toBeNull();
});

it('lets paid users name a new key', async () => {
  const dialog = await openNewKey(true);
  fireEvent.change(dialog.getByLabelText('Description'), {
    target: { value: 'Backend' },
  });
  expect(dialog.getByRole('button', { name: 'Create' })).toBeEnabled();
});

it.each([false, true])(
  'shows the developer FAQ when paid is %s',
  async (paid) => {
    renderApiKeys(paid);
    expect(
      await screen.findByText(
        /You can create API keys after a one-time credit purchase/,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole('button', { name: 'Can I see my API key again?' }),
    ).toBeVisible();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Do you have an API for developers?',
      }),
    );
    expect(screen.getByRole('link', { name: 'documentation' })).toHaveAttribute(
      'href',
      'https://docs.sexyvoice.ai',
    );
  },
);
