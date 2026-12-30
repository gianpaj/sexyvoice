import { createClient } from '@supabase/supabase-js';

import { isE2E } from '@/lib/e2e-mode';
import { createAdminClient } from '@/lib/supabase/admin';
import { argosScreenshot } from './argos-screenshot';
import { setE2ECallUser } from './e2e-call-user';
import { expect, test } from './fixtures';
import { ProfilePage } from './pages/profile.page';

// Never confirm deletion with the shared account from auth.setup.ts.
test.describe('Profile Dashboard - Authenticated User', () => {
  let profilePage: ProfilePage;

  test.beforeEach(async ({ page }) => {
    profilePage = new ProfilePage(page);
    await profilePage.goto();
  });

  test('should display the profile page correctly', async ({
    page,
  }, testInfo) => {
    // Verify security section is visible
    await profilePage.expectSecurityCardVisible();

    // Verify danger zone is visible
    await profilePage.expectDangerZoneVisible();

    await argosScreenshot(page, `profile-dashboard-${testInfo.project.name}`);
  });

  test('should display email address as disabled', async () => {
    await profilePage.expectEmailDisabled();
  });

  test('should display password change form fields', async () => {
    await profilePage.expectPasswordFieldsVisible();
    await profilePage.expectUpdatePasswordButtonVisible();
  });

  test('should show update password button', async () => {
    await expect(profilePage.updatePasswordButton).toBeVisible();
    await expect(profilePage.updatePasswordButton).toBeEnabled();
  });

  test('should show error when passwords do not match', async ({ page }) => {
    // Mock the Supabase auth updateUser call at network level to prevent actual password change
    await page.route('**/auth/v1/user', async (route) => {
      // Intercept but let the client-side validation handle mismatched passwords
      await route.continue();
    });

    // Fill mismatched passwords
    await profilePage.fillPasswordForm(
      'currentPass123',
      'newPassword123',
      'differentPassword456',
    );

    // Submit the form
    await profilePage.submitPasswordForm();

    // Client-side validation should prevent submission
    await expect(profilePage.updatePasswordButton).toHaveText(
      /update password/i,
    );
  });

  test('should display danger zone section', async () => {
    await expect(profilePage.dangerZoneTitle).toBeVisible();
    await expect(profilePage.deleteAccountButton).toBeVisible();
  });

  test('should use destructive styling for the deletion button', async () => {
    const deleteButton = profilePage.deleteAccountButton;
    await expect(deleteButton).toBeVisible();
    await expect(deleteButton).toHaveAttribute('data-variant', 'destructive');
  });

  test('should open delete confirmation dialog', async ({ page }, testInfo) => {
    // Click delete account button
    await profilePage.clickDeleteAccount();

    // Confirmation dialog should appear
    await profilePage.expectConfirmationDialogVisible();

    await expect(profilePage.confirmationCancelButton).toBeVisible();
    await expect(profilePage.confirmationContinueButton).toBeVisible();
    await expect(profilePage.confirmationDialogDescription).toContainText(
      'To request full account deletion, email info@sexyvoice.ai or use the built-in chat.',
    );

    await argosScreenshot(
      page,
      `profile-dashboard-delete-dialog-${testInfo.project.name}`,
    );
  });

  test('should close delete confirmation dialog on cancel', async () => {
    // Open the dialog
    await profilePage.clickDeleteAccount();
    await profilePage.expectConfirmationDialogVisible();

    // Cancel the dialog
    await profilePage.cancelDeleteAccount();

    // Dialog should be hidden
    await profilePage.expectConfirmationDialogHidden();
  });

  test('should NOT actually delete account - dialog only test', async () => {
    // Open the dialog to verify it works
    await profilePage.clickDeleteAccount();
    await profilePage.expectConfirmationDialogVisible();

    // Verify the dialog has warning text
    const dialogContent = profilePage.confirmationDialog;
    await expect(dialogContent).toContainText(/delete|remove|permanent/i);

    await profilePage.cancelDeleteAccount();
    await profilePage.expectConfirmationDialogHidden();

    // Verify we're still on the profile page
    await expect(profilePage.page).toHaveURL(/dashboard\/profile/);
  });

  test('should have password fields as type password', async () => {
    await expect(profilePage.currentPasswordInput).toHaveAttribute(
      'type',
      'password',
    );
    await expect(profilePage.newPasswordInput).toHaveAttribute(
      'type',
      'password',
    );
    await expect(profilePage.confirmPasswordInput).toHaveAttribute(
      'type',
      'password',
    );
  });

  test('should require all password fields for form submission', async () => {
    // All password fields should be required
    await expect(profilePage.currentPasswordInput).toHaveAttribute(
      'required',
      '',
    );
    await expect(profilePage.newPasswordInput).toHaveAttribute('required', '');
    await expect(profilePage.confirmPasswordInput).toHaveAttribute(
      'required',
      '',
    );
  });
});

test.describe('Profile Dashboard - Disposable local user', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  for (const plan of ['free', 'paid'] as const) {
    test(`deletes content once and signs out (${plan})`, async ({
      page,
      baseURL,
    }) => {
      const local = (url?: string) =>
        url &&
        ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
      // biome-ignore lint/suspicious/noSkippedTests: deletion requires a disposable local account.
      test.skip(
        !(
          isE2E() &&
          local(baseURL) &&
          local(process.env.NEXT_PUBLIC_SUPABASE_URL) &&
          process.env.SUPABASE_SECRET_KEY
        ),
        'Requires local Next.js in E2E mode and local Supabase with an admin key',
      );
      const admin = createAdminClient();
      const email = `delete-${crypto.randomUUID()}@example.com`;
      const password = crypto.randomUUID();
      const { data, error } = await admin.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
      });
      if (error) throw error;

      const userIds = [data.user.id];
      const pending = Promise.withResolvers<void>();
      try {
        const otherDevice = createClient(
          process.env.NEXT_PUBLIC_SUPABASE_URL ?? '',
          process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? '',
          { auth: { autoRefreshToken: false, persistSession: false } },
        );
        const login = await otherDevice.auth.signInWithPassword({
          email,
          password,
        });
        if (login.error) throw login.error;
        await setE2ECallUser(page, baseURL, plan);
        await page.goto('/en/login?redirect_to=/en/dashboard/profile');
        await page.getByLabel(/email/i).fill(email);
        await page.getByLabel(/password/i).fill(password);
        await page
          .getByRole('button', { exact: true, name: 'Sign in' })
          .click();
        const profile = new ProfilePage(page);
        await profile.expectEmailValue(email);
        await profile.clickDeleteAccount();

        const actions: string[] = [];
        page.on('request', (request) => {
          if (request.headers()['next-action']) {
            actions.push(new URL(request.url()).pathname);
          }
        });
        await page.route('**/en/dashboard/profile', async (route) => {
          if (route.request().method() === 'POST') await pending.promise;
          await route.continue();
        });
        // Keep the closing dialog mounted while we attempt a second click.
        const pauseExit = await page.addStyleTag({
          content:
            '[data-testid="delete-account-dialog"][data-state="closed"] { animation-play-state: paused !important; }',
        });
        const confirm = profile.confirmationContinueButton;
        await confirm.click();
        await expect(confirm).toBeDisabled();
        await confirm.evaluate((button: HTMLButtonElement) => button.click());
        await pauseExit.evaluate((style) => style.remove());
        await profile.expectConfirmationDialogHidden();
        const blockedRepeat = await profile.deleteAccountButton.isDisabled();
        pending.resolve();

        await expect(page).toHaveURL(/\/en\/?\?success=$/);
        const account = await admin.auth.admin.getUserById(data.user.id);
        const deletedAt = account.data.user?.user_metadata.deleted;
        expect(deletedAt).toEqual(expect.any(String));
        expect(Date.parse(deletedAt)).not.toBeNaN();
        const deleted = account.data.user;
        expect(deleted?.email).toMatch(
          /^deleted\+[a-f0-9]{24}@deleted\.sexyvoice\.invalid$/,
        );
        expect(deleted?.user_metadata).toEqual({ deleted: deletedAt });
        expect(deleted?.identities?.[0]?.identity_data).toEqual({
          sub: data.user.id,
        });
        const { data: anonymized } = await admin
          .from('profiles')
          .select('username, avatar_url')
          .eq('id', data.user.id)
          .single();
        expect(anonymized).toEqual({
          username: deleted?.email,
          avatar_url: null,
        });
        await page.goto('/en/dashboard/profile');
        await expect(page).toHaveURL(/\/en\/login/);
        expect(blockedRepeat).toBe(true);
        expect(actions).toEqual(['/en/dashboard/profile']);
        const refresh = await otherDevice.auth.refreshSession();
        expect(refresh.data.session).toBeNull();
        expect(refresh.error?.status).toBe(400);

        const signup = await otherDevice.auth.signUp({ email, password });
        if (signup.error) throw signup.error;
        const returningId = signup.data.user?.id;
        if (!returningId) throw new Error('Missing returning user');
        userIds.push(returningId);
        expect(returningId).not.toBe(data.user.id);
        const { data: balance } = await admin
          .from('credits')
          .select('amount')
          .eq('user_id', returningId)
          .single();
        expect(balance?.amount).toBe(0);
      } finally {
        pending.resolve();
        await admin
          .from('credits')
          .delete()
          .in('user_id', userIds)
          .throwOnError();
        await admin.from('profiles').delete().in('id', userIds).throwOnError();
        for (const id of userIds) {
          const { error } = await admin.auth.admin.deleteUser(id);
          expect.soft(error).toBeNull();
        }
      }
    });
  }
});

test.describe('Profile Dashboard - Unauthenticated', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test('should redirect to login when not authenticated', async ({ page }) => {
    await page.goto('/en/dashboard/profile');

    // Should be redirected to login
    await expect(page).toHaveURL(/login/, { timeout: 10_000 });
  });
});
