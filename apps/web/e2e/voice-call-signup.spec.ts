import { expect, test } from '@playwright/test';

test.use({ storageState: { cookies: [], origins: [] } });

test('voice call signup links return new users to the call page', async ({
  page,
}) => {
  await page.goto('/de/voice-call');

  const signupLinks = page.locator('main a[href*="/signup"]');
  await expect(signupLinks).toHaveCount(2);
  for (const link of await signupLinks.all()) {
    const href = new URL(
      (await link.getAttribute('href')) ?? '',
      'https://example.com',
    );
    expect(href.pathname).toBe('/de/signup');
    expect(href.searchParams.get('redirect_to')).toBe('/de/dashboard/call');
  }

  await signupLinks.last().click();
  await expect(page).toHaveURL(/\/de\/signup\?redirect_to=/);
  await expect(
    page.getByRole('navigation').locator('a[href*="/login"]').first(),
  ).toHaveAttribute('href', /redirect_to=%2Fde%2Fdashboard%2Fcall/);
});
