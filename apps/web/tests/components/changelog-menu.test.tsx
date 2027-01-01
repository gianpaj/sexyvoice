// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import { ChangelogMenu, ChangelogSheet } from '@/components/changelog-menu';
import { SidebarProvider } from '@/components/ui/sidebar';
import messages from '@/messages/en.json';

vi.mock('@/data/changelog', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/data/changelog')>();

  return {
    ...actual,
    changelogReleases: [
      {
        date: '2099-01-02',
        entries: [
          {
            area: 'Synthetic',
            prs: [9999],
            text: 'Rendered synthetic release note.',
            type: 'added',
          },
        ],
        version: '2099.1.0',
      },
    ],
  };
});

function renderChangelog() {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <SidebarProvider>
        <ChangelogSheet>
          <ChangelogMenu />
        </ChangelogSheet>
      </SidebarProvider>
    </NextIntlClientProvider>,
  );
}

describe('ChangelogMenu', () => {
  it('opens the release panel with generated changelog entries', async () => {
    const user = userEvent.setup();
    renderChangelog();

    await user.click(screen.getByRole('button', { name: 'Changelog' }));

    const dialog = await screen.findByRole('dialog');
    expect(
      within(dialog).getByText('Recent updates, new features, and fixes'),
    ).toBeVisible();
    expect(within(dialog).getByText('2099.1.0')).toBeVisible();
    expect(within(dialog).getByText('Added')).toBeVisible();
    expect(within(dialog).getByText('Synthetic')).toBeVisible();
    expect(
      within(dialog).getByText('Rendered synthetic release note.'),
    ).toBeVisible();
    expect(within(dialog).getByRole('link', { name: '#9999' })).toHaveAttribute(
      'href',
      'https://github.com/gianpaj/sexyvoice/pull/9999',
    );
    expect(within(dialog).getByText('Jan 2, 2099')).toHaveAttribute(
      'datetime',
      '2099-01-02',
    );
  });
});
