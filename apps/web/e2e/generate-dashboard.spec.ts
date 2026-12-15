import { argosScreenshot } from './argos-screenshot';
import { expect, test } from './fixtures';
import {
  handleGenerateVoiceError,
  handleInsufficientCreditsError,
  mockEnhancedText,
  setupDefaultMocks,
} from './mocks/google-ai.mock';
import { GeneratePage } from './pages/generate.page';

/**
 * Generate Dashboard E2E Tests
 *
 * These tests verify the main user flow for generating audio:
 * 1. User logs in (handled by auth.setup.ts)
 * 2. User navigates to generate dashboard
 * 3. User selects a voice and enters text
 * 4. User generates audio (API calls are mocked)
 * 5. User sees the generated audio player
 *
 * All Google AI API calls are mocked at the HTTP level using Playwright's route() method.
 * This approach mirrors the vitest test setup but at the E2E level.
 */

test.describe('Generate Dashboard - Authenticated User', () => {
  let generatePage: GeneratePage;

  test.beforeEach(async ({ page }) => {
    // Setup all API mocks
    await setupDefaultMocks(page);

    // Create page object and navigate
    generatePage = new GeneratePage(page);
    await generatePage.goto();
  });

  test.afterEach(async ({ page }) => {
    // Clear any route handlers to avoid interference between tests
    await page.unroute('**/*');
  });

  test('should display the generate page correctly', async ({
    page,
  }, testInfo) => {
    // Verify page loaded with correct heading
    await generatePage.expectHeadingContains(/generate/i);

    // Verify voice selector is visible
    await expect(generatePage.voiceSelector).toBeVisible();

    // Verify text input is visible
    await expect(generatePage.textInput).toBeVisible();

    // Verify generate button exists
    await expect(generatePage.generateButton).toBeVisible();

    await argosScreenshot(page, `generate-dashboard-${testInfo.project.name}`);
  });

  test.describe('mobile voice selection', () => {
    test.use({
      hasTouch: true,
      isMobile: true,
      viewport: { width: 360, height: 800 },
    });

    test('keeps voice search visible without auto-focusing it', async ({
      page,
    }) => {
      await generatePage.voiceSelector.tap();

      const picker = page.getByRole('dialog');
      const search = picker.getByRole('combobox');
      const firstVoice = picker.getByRole('option').first();
      await expect(picker).toBeFocused();
      await expect(picker).toBeInViewport({ ratio: 0.99 });
      await expect(search).toBeInViewport({ ratio: 1 });
      await expect(firstVoice).toBeInViewport({ ratio: 1 });
      await argosScreenshot(page, 'generate-dashboard-mobile-voice-picker', {
        fullPage: false,
      });

      await page.keyboard.press('Escape');
      await expect(picker).toBeHidden();
      await page.setViewportSize({ width: 360, height: 420 });
      await generatePage.voiceSelector.tap();
      await expect(picker).toBeFocused();
      await expect(picker).toBeInViewport({ ratio: 0.99 });
      await expect(search).toBeInViewport({ ratio: 1 });
      await expect(firstVoice).toBeInViewport({ ratio: 1 });

      await search.tap();
      await expect(search).toBeFocused();
      await search.fill('Grok');
      await picker
        .getByRole('button', { name: /^(Eve|Rex|Sal)\b/i })
        .first()
        .tap();

      await expect(picker).toBeHidden();
      await expect(generatePage.voiceSelector).toContainText('Grok');
      await generatePage.enterText('Hello from mobile.');
    });
  });

  test('should successfully generate audio with mocked API', async ({
    page,
  }, testInfo) => {
    // Fill in text input
    await generatePage.enterText(
      'Hello, this is a test message for voice generation.',
    );

    // Click generate button
    await generatePage.clickGenerate();

    // Wait for generation to complete
    await generatePage.waitForGenerationComplete();

    // Verify audio player appears
    await generatePage.expectAudioPlayerVisible();

    // Verify success toast appears
    await generatePage.expectSuccessToast();

    await argosScreenshot(
      page,
      `generate-dashboard-result-${testInfo.project.name}`,
    );
  });

  test('should omit retired Gemini models from the voice picker', async ({
    page,
  }) => {
    await expect(generatePage.voiceSelector).toContainText('Gemini 3.8');
    await generatePage.voiceSelector.click();

    await expect(
      page.getByRole('button', { name: 'Gemini 3.8', exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole('button', { name: /Gemini (2\.5|3\.1)/ }),
    ).toHaveCount(0);
    await expect(
      page.getByRole('option', { name: /Gemini (2\.5|3\.1)/ }),
    ).toHaveCount(0);

    await page.keyboard.press('Escape');
  });

  test('should support the Grok TTS flow', async () => {
    await generatePage.selectVoice('Eve|Rex|Sal');
    await expect(generatePage.styleInput).toHaveCount(0);
    await expect(
      generatePage.audioGeneratorCard.getByRole('button', {
        name: /insert tags/i,
      }),
    ).toBeVisible();

    await generatePage.enterText('Hello [breath] from the featured Grok voice');
    await generatePage.clickEstimateCredits();
    await generatePage.expectEstimatedCreditsVisible();

    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();
    await generatePage.expectAudioPlayerVisible();
    await generatePage.expectSuccessToast();
  });

  test('rates saved audio and hides ratings for a cache hit without an owned row', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const audioFileId = '16161616-1616-4161-8161-161616161616';
    await page.route(
      '**/api/generate-voice',
      (route) =>
        route.fulfill({
          json: {
            audioFileId,
            creditsUsed: 12,
            url: 'https://files.sexyvoice.ai/test-audio-e2e.wav',
          },
        }),
      { times: 1 },
    );
    await page.route('**/api/feedback', (route) =>
      route.fulfill({ json: { rating: 'up' } }),
    );
    await generatePage.enterText('Rate this saved result.');
    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();

    const goodAudio = page.getByRole('button', { name: 'Good audio' });
    const [submission] = await Promise.all([
      page.waitForRequest('**/api/feedback'),
      goodAudio.press('Enter'),
    ]);
    expect(submission.postDataJSON()).toEqual({
      rating: 'up',
      target: { kind: 'audio', audioFileId },
    });
    await expect(goodAudio).toHaveAttribute('aria-pressed', 'true');

    await page.route('**/api/generate-voice', (route) =>
      route.fulfill({
        json: {
          cached: true,
          creditsUsed: 0,
          url: 'https://files.sexyvoice.ai/test-audio-e2e.wav',
        },
      }),
    );
    await generatePage.enterText('Play this cached result.');
    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();
    await generatePage.expectAudioPlayerVisible();
    await expect(goodAudio).toHaveCount(0);
  });

  test('should disable generate button when text is empty', async () => {
    // Zephyr is already selected by default
    // Don't enter any text

    // Button should be disabled
    await generatePage.expectGenerateButtonDisabled();
  });

  test('should show character count and limit', async () => {
    // Zephyr is already selected by default (1000 char limit)

    // Fill some text
    const testText = 'Hello world';
    await generatePage.enterText(testText);

    // Check character count is displayed (11 characters)
    await generatePage.expectCharacterCountMatches(/11/);
  });

  test('should handle API error gracefully', async ({ page }) => {
    // Remove existing mock and set up error mock
    await page.unroute('**/api/generate-voice');
    await page.route('**/api/generate-voice', (route) =>
      handleGenerateVoiceError(route),
    );

    // Zephyr is already selected by default, just fill text
    await generatePage.enterText('Test message');

    // Click generate
    await generatePage.clickGenerate();

    // Verify error toast appears
    await generatePage.expectErrorToast();

    // Button should return to normal state
    await expect(generatePage.generateButton).toContainText(/generate/i);
  });

  test('should estimate credits for a Gemini voice', async () => {
    await generatePage.selectVoice('Poe|Zephyr');

    // Fill in text
    await generatePage.enterText('Hello world test message');

    // Click estimate credits button
    await generatePage.clickEstimateCredits();

    // Verify estimated credits are displayed (mock returns 15)
    await generatePage.expectEstimatedCredits(15);
  });

  test('should cancel ongoing generation', async ({ page }) => {
    // Create a slow mock to allow cancellation
    await page.route('**/api/generate-voice', async (route) => {
      // Delay for 5 seconds to give time to cancel
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.fulfill({
        body: JSON.stringify({
          creditsUsed: 12,
          url: 'https://files.sexyvoice.ai/test.wav',
        }),
        contentType: 'application/json',
        status: 200,
      });
    });

    // Zephyr is already selected by default, just enter text
    await generatePage.enterText('Test message');

    // Start generation
    await generatePage.clickGenerate();

    // Wait for generating state
    await expect(generatePage.generateButton).toContainText(/generating/i);

    // Click cancel button
    await generatePage.clickCancel();

    // Verify generation was cancelled (button returns to normal state)
    await expect(generatePage.generateButton).toContainText(/generate/i, {
      timeout: 2000,
    });
  });

  test.skip('should show warning when text exceeds character limit', async () => {
    // SKIPPED: This test is slow due to typing 1000+ characters
    // TODO: Find a faster way to test character limit validation
    // Zephyr is already selected by default (1000 char limit)

    // Enter text exceeding the 1000 character limit
    const longText = 'a'.repeat(1050);
    await generatePage.enterText(longText);

    // Character count should show the count exceeding the limit
    await generatePage.expectCharacterCountMatches(/1050/);

    // Generate button should be disabled when over limit
    await generatePage.expectGenerateButtonDisabled();
  });

  test('should allow style input for Gemini voices', async () => {
    await generatePage.selectVoice('Poe|Zephyr');

    // Style input should be visible for Gemini voices
    await expect(generatePage.styleInput).toBeVisible();

    // Enter a style
    await generatePage.enterStyle('excited and energetic');

    // Enter text
    await generatePage.enterText('This is a test message');

    // Generate should work with style
    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();
    await generatePage.expectAudioPlayerVisible();
  });

  test('should handle multiple generations in sequence', async () => {
    // First generation (Zephyr is already selected by default)
    await generatePage.enterText('First message');
    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();
    await generatePage.expectAudioPlayerVisible();

    // Second generation
    await generatePage.enterText('Second message');
    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();
    await generatePage.expectAudioPlayerVisible();
  });

  test('should restore the original text when undoing an enhancement', async ({
    page,
  }) => {
    const originalText = 'Hello, this is my original prompt.';
    await generatePage.enterText(originalText);

    await generatePage.clickEnhanceText();
    await expect(generatePage.textInput).toHaveValue(mockEnhancedText);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(generatePage.textInput).toHaveValue(originalText);
  });
});

test.describe('Generate Dashboard - Split Mode', () => {
  let generatePage: GeneratePage;

  // Two 300-char segments separated by a sentence boundary so the splitter
  // produces exactly 2 segments of ≤500 chars each.
  const LONG_TEXT = `${'A'.repeat(300)}. ${'B'.repeat(300)}.`;

  test.beforeEach(async ({ page }) => {
    await setupDefaultMocks(page);
    generatePage = new GeneratePage(page);
    await generatePage.goto();
  });

  test.afterEach(async ({ page }) => {
    await page.unroute('**/*');
  });

  test('should generate Gemini split segments for long text', async ({
    page,
  }) => {
    const generatedUrls: string[] = [];
    const audioFileIds = [
      '11111111-1717-4171-8171-171717171717',
      '22222222-1717-4171-8171-171717171717',
    ];
    await page.unroute('**/api/generate-voice');
    await page.route('**/api/generate-voice', async (route) => {
      generatedUrls.push(route.request().postDataJSON()?.text ?? '');
      await route.fulfill({
        body: JSON.stringify({
          audioFileId: audioFileIds[generatedUrls.length - 1],
          creditsUsed: 5,
          url: `https://files.sexyvoice.ai/segment-${generatedUrls.length}.wav`,
        }),
        contentType: 'application/json',
        status: 200,
      });
    });

    await generatePage.selectVoice('Poe|Zephyr');
    await generatePage.enableSplitMode();
    await generatePage.enterText(LONG_TEXT);
    await generatePage.expectSegmentCount(2);

    await expect(generatePage.generateButton).toContainText(/generate audios/i);

    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();

    expect(generatedUrls).toHaveLength(2);
    await generatePage.expectSuccessToast();
    await page.route('**/api/feedback', (route) =>
      route.fulfill({ json: { rating: 'down' } }),
    );
    const badAudio = page.getByRole('button', { name: 'Bad audio' });
    await expect(badAudio).toHaveCount(2);
    const [submission] = await Promise.all([
      page.waitForRequest('**/api/feedback'),
      badAudio.nth(1).click(),
    ]);
    expect(submission.postDataJSON()).toEqual({
      rating: 'down',
      target: { kind: 'audio', audioFileId: audioFileIds[1] },
    });
    await expect(badAudio.nth(1)).toHaveAttribute('aria-pressed', 'true');
    await expect(badAudio.first()).toHaveAttribute('aria-pressed', 'false');
  });

  test('should generate Grok split segments for long text', async ({
    page,
  }) => {
    const generatedRequests: Array<{ text: string; language: string }> = [];
    await page.unroute('**/api/generate-voice');
    await page.route('**/api/generate-voice', async (route) => {
      const body = route.request().postDataJSON();
      generatedRequests.push({
        language: body?.language ?? '',
        text: body?.text ?? '',
      });
      await route.fulfill({
        body: JSON.stringify({
          creditsUsed: 5,
          url: `https://files.sexyvoice.ai/grok-segment-${generatedRequests.length}.mp3`,
        }),
        contentType: 'application/json',
        status: 200,
      });
    });

    await generatePage.selectVoice('Eve|Rex|Sal');
    await generatePage.enableSplitMode();
    await generatePage.enterText(LONG_TEXT);
    await generatePage.expectSegmentCount(2);

    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();

    expect(generatedRequests).toHaveLength(2);
    for (const req of generatedRequests) {
      expect(req.language).toBe('auto');
    }
    await generatePage.expectSuccessToast();
  });

  test('should generate Grok split segments with a specific language', async ({
    page,
  }) => {
    const capturedLanguages: string[] = [];
    await page.unroute('**/api/generate-voice');
    await page.route('**/api/generate-voice', async (route) => {
      const body = route.request().postDataJSON();
      capturedLanguages.push(body?.language ?? '');
      await route.fulfill({
        body: JSON.stringify({
          creditsUsed: 5,
          url: `https://files.sexyvoice.ai/grok-fr-${capturedLanguages.length}.mp3`,
        }),
        contentType: 'application/json',
        status: 200,
      });
    });

    await generatePage.selectVoice('Eve|Rex|Sal');
    await generatePage.selectGrokLanguage('en');
    await generatePage.enableSplitMode();
    await generatePage.enterText(LONG_TEXT);
    await generatePage.expectSegmentCount(2);

    await generatePage.clickGenerate();
    await generatePage.waitForGenerationComplete();

    expect(capturedLanguages).toHaveLength(2);
    for (const lang of capturedLanguages) {
      expect(lang).toBe('en');
    }
    await generatePage.expectSuccessToast();
  });
});

test.describe('Generate Dashboard - Unauthenticated', () => {
  // Override storage state to simulate unauthenticated user
  test.use({ storageState: { cookies: [], origins: [] } });

  test('should redirect to login when not authenticated', async ({ page }) => {
    // Try to access generate page without auth
    await page.goto('/en/dashboard/generate');

    // Should be redirected to login
    await expect(page).toHaveURL(/login/, { timeout: 10_000 });
  });
});

test.describe('Generate Dashboard - Error Scenarios', () => {
  let generatePage: GeneratePage;

  test.beforeEach(({ page }) => {
    generatePage = new GeneratePage(page);
  });

  test('should handle insufficient credits error', async ({ page }) => {
    // Mock insufficient credits error
    await page.route('**/api/generate-voice', handleInsufficientCreditsError);
    await page.route('**/api/estimate-credits', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ estimatedCredits: 15, tokens: 150 }),
        contentType: 'application/json',
        status: 200,
      });
    });

    await generatePage.goto();

    // Try to generate (Zephyr is already selected by default)
    await generatePage.enterText('Test message');
    await generatePage.clickGenerate();

    // Should show error message
    await generatePage.expectErrorToast();
  });

  test('should handle network timeout gracefully', async ({ page }) => {
    // Mock a timeout by aborting after a short delay.
    // Never calling route.fulfill/abort/continue would leave the request
    // pending forever and the 60 s timer would stall the suite after the
    // test completes (even though the page closes, the Promise keeps the
    // event loop busy). Aborting explicitly is clean and fast.
    await page.route('**/api/generate-voice', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5000));
      await route.abort('timedout');
    });
    await page.route('**/api/estimate-credits', async (route) => {
      await route.fulfill({
        body: JSON.stringify({ estimatedCredits: 15, tokens: 150 }),
        contentType: 'application/json',
        status: 200,
      });
    });

    await generatePage.goto();

    // Try to generate (Zephyr is already selected by default)
    await generatePage.enterText('Test message');
    await generatePage.clickGenerate();

    // Should show loading state
    await expect(generatePage.generateButton).toContainText(/generating/i, {
      timeout: 2000,
    });

    // User can cancel
    await generatePage.clickCancel();
    await expect(generatePage.generateButton).toContainText(/generate/i);
  });
});
