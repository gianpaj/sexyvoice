import { resolve } from 'node:path';
import { expect, type Locator, test } from '@playwright/test';

import { observeCallAudio, readCallAudio } from './live-call/call-audio';

// biome-ignore lint/suspicious/noSkippedTests: A silent WAV uses Chromium's fake capture device.
test.skip(
  ({ browserName }) => browserName !== 'chromium',
  'Needs Chromium fake capture',
);
test.use({
  launchOptions: {
    args: [
      '--use-fake-ui-for-media-stream',
      '--use-fake-device-for-media-stream',
      `--use-file-for-fake-audio-capture=${resolve('e2e/live-call/silence.wav')}`,
    ],
  },
});

test('keeps the same spoken reply playing when switching between chat and voice', async ({
  page,
}) => {
  const character = process.env.PLAYWRIGHT_LINKED_CALL_CHARACTER_NAME;
  // biome-ignore lint/suspicious/noSkippedTests: The real Python call requires an explicit fixture.
  test.skip(
    !character,
    'A paid test character with an owned Inworld voice is required.',
  );
  test.setTimeout(150_000);

  await observeCallAudio(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en/dashboard/call');
  await page
    .getByRole('button', { name: `Call ${character}`, exact: true })
    .click();

  const switchToChat = page.getByRole('button', { name: 'Switch to chat' });
  const switchToVoice = page.getByRole('button', { name: 'Switch to voice' });
  const mute = page.getByRole('button', {
    name: 'Mute microphone',
    exact: true,
  });
  const unmute = page.getByRole('button', {
    name: 'Unmute microphone',
    exact: true,
  });
  const end = page.getByRole('button', { name: 'End call', exact: true });
  const composer = page.getByRole('textbox', {
    name: 'Message',
    exact: true,
  });
  const send = page.getByRole('button', { name: 'Send', exact: true });

  async function expectSpeechAfterSwitch(button: Locator) {
    const before = await readCallAudio(page);
    expect(before.playing && before.elementId !== undefined).toBe(true);
    await button.click();
    await expect
      .poll(
        async () => {
          const after = await readCallAudio(page);
          return {
            samePlayer: after.elementId === before.elementId,
            playing: after.playing,
            positionAdvanced: after.playbackTime > before.playbackTime,
            newAudio: after.replyEnergy > before.replyEnergy + 0.001,
            playbackStops: after.playbackStops - before.playbackStops,
          };
        },
        {
          timeout: 1500,
          message:
            'The current reply should keep playing through the mode switch',
        },
      )
      .toEqual({
        samePlayer: true,
        playing: true,
        positionAdvanced: true,
        newAudio: true,
        playbackStops: 0,
      });
  }

  try {
    await expect(switchToChat).toBeEnabled({ timeout: 65_000 });
    await expect(page.getByText('Listening', { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    const threadId = new URL(page.url()).searchParams.get('conversation');
    expect(threadId).toBeTruthy();

    for (const scenario of [
      { manuallyMuted: true, finalWords: 'orchid lighthouse' },
      { manuallyMuted: false, finalWords: 'cobalt lantern' },
    ]) {
      await test.step(
        scenario.manuallyMuted
          ? 'Keep manual mute on through both switches'
          : 'Let switching mute and reopen the microphone',
        async () => {
          if (scenario.manuallyMuted) await mute.click();
          else await unmute.click();
          await switchToChat.click();
          await expect(unmute).toBeEnabled();
          const prompt = `Read out the numbers one to twenty in English, then say "${scenario.finalWords}" as your final words.`;
          await composer.fill(prompt);
          const baseline = (await readCallAudio(page)).replyEnergy;
          await send.click();
          await expect
            .poll(async () => (await readCallAudio(page)).replyEnergy, {
              timeout: 20_000,
              message: 'The spoken reply should start before switching modes',
            })
            .toBeGreaterThan(baseline + 0.04);

          await expectSpeechAfterSwitch(switchToVoice);
          await expect(scenario.manuallyMuted ? unmute : mute).toBeEnabled();
          await expectSpeechAfterSwitch(switchToChat);
          await expect(unmute).toBeEnabled();
          await expectSpeechAfterSwitch(switchToVoice);
          await expect(scenario.manuallyMuted ? unmute : mute).toBeEnabled();

          await expect
            .poll(
              async () => {
                const response = await page.request.get(
                  `/api/voice-chat/chat?threadId=${threadId}`,
                );
                if (!response.ok())
                  throw new Error(
                    `Could not read conversation: ${response.status()}`,
                  );
                const { messages } = (await response.json()) as {
                  messages: { role: string; parts: { content?: string }[] }[];
                };
                const text = (message: (typeof messages)[number]) =>
                  message.parts.map((part) => part.content).join('');
                const turn = messages.findIndex(
                  (message) =>
                    message.role === 'user' && text(message) === prompt,
                );
                return turn < 0
                  ? []
                  : messages.slice(turn + 1).map((message) => ({
                      role: message.role,
                      hasEnding: text(message)
                        .toLowerCase()
                        .includes(scenario.finalWords),
                    }));
              },
              {
                timeout: 40_000,
                message:
                  'The same reply should reach its final words without a new user turn',
              },
            )
            .toEqual([{ role: 'assistant', hasEnding: true }]);
          await expect(
            page.getByText('Listening', { exact: true }),
          ).toBeVisible();
          await switchToChat.click();
          const finalCaption = page
            .getByRole('log')
            .locator('[data-slot="voice-chat-bubble"]')
            .filter({
              hasText: new RegExp(scenario.finalWords, 'i'),
              hasNotText: prompt,
            });
          await expect(finalCaption).toHaveCount(1);
          await expect(finalCaption).toBeVisible();
          await switchToVoice.click();
          await expect(scenario.manuallyMuted ? unmute : mute).toBeEnabled();
        },
      );
    }
  } finally {
    if (await end.isVisible()) await end.click();
  }
});
