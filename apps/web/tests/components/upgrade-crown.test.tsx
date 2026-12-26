// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/lib/i18n/navigation', () => ({
  Link: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

import { trackUpgrade } from '@/lib/posthog-browser';

vi.mock('@/lib/posthog-browser', () => ({ trackUpgrade: vi.fn() }));

import { UpgradeCrown } from '@/components/upgrade-crown';

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('UpgradeCrown', () => {
  it('does not track the muted crown as an upgrade prompt', () => {
    render(<UpgradeCrown paid tooltip="Paid limit" />);
    const link = screen.getByRole('link');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.focus(link);
    fireEvent.click(link);
    expect(trackUpgrade).not.toHaveBeenCalled();
  });
  it('links to the credits page, named by its tooltip', () => {
    render(<UpgradeCrown tooltip="Upgrade for 2× limit" />);

    expect(
      screen.getByRole('link', { name: 'Upgrade for 2× limit' }),
    ).toHaveAttribute('href', '/dashboard/credits');
    const link = screen.getByRole('link');
    link.addEventListener('click', (event) => event.preventDefault());
    fireEvent.click(link);
    expect(trackUpgrade).toHaveBeenCalledExactlyOnceWith('crown', 'clicked');
  });
});
