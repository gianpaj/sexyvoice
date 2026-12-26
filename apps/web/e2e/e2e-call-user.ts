import type { Page } from '@playwright/test';

import { E2E_CALL_USER_COOKIE } from '@/lib/e2e-mocks-shared';

/**
 * Picks the fixtures that lib/e2e-call-user.ts serves: a free user, a paid
 * user, or a free user who has used the free call minutes.
 */
export async function setE2ECallUser(
  page: Page,
  baseURL: string | undefined,
  user: 'free' | 'paid' | 'free-limit',
) {
  if (!baseURL) {
    throw new Error('E2E call user cookie requires a Playwright baseURL');
  }
  await page.context().addCookies([
    {
      name: E2E_CALL_USER_COOKIE,
      url: new URL('/', baseURL).href,
      value: user,
    },
  ]);
}
