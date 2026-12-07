import { expect, test } from '@playwright/test';

import { waitForHydration } from './wait-for-hydration';

test.use({ storageState: { cookies: [], origins: [] } });

test('reuses the report reference after a lost response and reload', async ({
  page,
}) => {
  const submitted: string[] = [];
  const main = page.getByRole('main');
  await page.route('**/api/report-abuse', async (route) => {
    const { reference } = route.request().postDataJSON();
    submitted.push(reference);
    if (submitted.length === 1) {
      await route.abort();
      return;
    }
    await route.fulfill({ json: { reference } });
  });

  async function submitReport() {
    await waitForHydration(page, '#report-email');
    await page.getByLabel('Your email').fill('reporter@example.com');
    await page.getByLabel('What kind of misuse?').selectOption('impersonation');
    await page
      .getByLabel('What happened?')
      .fill('This recording uses my voice without permission.');
    await page.getByRole('button', { name: 'Send report' }).click();
  }

  await page.goto('/en/report-abuse');
  await submitReport();
  await expect(main.getByRole('alert')).toContainText(
    "We couldn't send your report",
  );

  await page.reload();
  await submitReport();
  await expect(main.getByRole('status')).toContainText(
    `Report reference ${submitted[0]}`,
  );

  expect(submitted).toEqual([expect.any(String), submitted[0]]);
  await expect(page.getByLabel('Your email')).toBeEmpty();
});
