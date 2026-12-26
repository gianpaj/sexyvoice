import { expect, test } from '@playwright/test';

const mockApiKeys = [
  {
    created_at: '2026-03-01T12:00:00.000Z',
    expires_at: null,
    id: 'key-1',
    is_active: true,
    key_prefix: 'sk_live_abc123',
    last_used_at: '2026-03-10T09:30:00.000Z',
    name: 'Production backend',
  },
];

test.describe('API Keys Dashboard - Authenticated User', () => {
  test.beforeEach(async ({ page }) => {
    await page.route('**/api/api-keys', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ data: mockApiKeys }),
        contentType: 'application/json',
        status: 200,
      });
    });
  });

  test.afterEach(async ({ page }) => {
    await page.unroute('**/api/api-keys');
  });

  test('should display existing API keys', async ({ page }) => {
    await page.goto('/en/dashboard/api-keys', {
      waitUntil: 'domcontentloaded',
    });

    await expect(
      page.locator('#main-content').getByText('API Keys', { exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('cell', { name: 'Production backend' }),
    ).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('cell', { name: /active/i })).toBeVisible();
    await expect(page.getByRole('button', { name: /new key/i })).toBeVisible();
  });

  test('should show how to create an API key', async ({ page }) => {
    await page.goto('/en/dashboard/api-keys', {
      waitUntil: 'domcontentloaded',
    });

    // The mocked row renders from a client effect, so it appears only after
    // hydration. Clicking the SSR button before that does nothing.
    await expect(
      page.getByRole('cell', { name: 'Production backend' }),
    ).toBeVisible({ timeout: 10_000 });

    const newKeyButton = page.getByRole('button', { name: /new key/i });
    await expect(newKeyButton).toBeEnabled();
    await newKeyButton.click();

    const dialog = page.getByRole('dialog', { name: /create api key/i });
    await expect(dialog).toBeVisible();
    if (await dialog.getByRole('link', { name: 'Add credits' }).isVisible()) {
      await expect(dialog).toContainText(
        'Subscribe or add credits to create API keys.',
      );
      await expect(
        dialog.getByRole('link', { name: 'Add credits' }),
      ).toHaveAttribute('href', '/en/dashboard/credits');
      await expect(dialog.getByRole('textbox')).toHaveCount(0);
      return;
    }

    await expect(dialog.getByLabel('Name', { exact: true })).toBeVisible();
    await expect(
      dialog.getByRole('button', { name: /^create$/i }),
    ).toBeVisible();
  });
});
