import { expect, type Page, test } from '@playwright/test';
import { createClient } from '@supabase/supabase-js';

import en from '../../messages/en.json';
import fixture from './fixture';

declare global {
  interface Window {
    callSmokePeerConnections: RTCPeerConnection[];
  }
}

function readAudioStats(page: Page) {
  return page.evaluate(async () => {
    let micEnergy = 0;
    let replyEnergy = 0;
    for (const connection of window.callSmokePeerConnections) {
      const stats = await connection.getStats();
      for (const stat of stats.values()) {
        if (stat.kind !== 'audio') continue;
        if (stat.type === 'media-source')
          micEnergy += stat.totalAudioEnergy ?? 0;
        if (stat.type === 'inbound-rtp')
          replyEnergy += stat.totalAudioEnergy ?? 0;
      }
    }
    const playing = Array.from(document.querySelectorAll('audio')).some(
      (element) =>
        element.srcObject instanceof MediaStream &&
        element.srcObject.getAudioTracks().length > 0 &&
        !element.paused,
    );
    return { micEnergy, replyEnergy, playing };
  });
}

test('sends a WAV through the microphone, plays the reply, and ends the call', async ({
  page,
}) => {
  const supabase = createClient(fixture.dbUrl, fixture.secretKey, {
    auth: { persistSession: false },
  });
  await page.addInitScript(() => {
    window.callSmokePeerConnections = [];
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(Target, args, newTarget) {
        const connection = Reflect.construct(Target, args, newTarget);
        window.callSmokePeerConnections.push(connection);
        return connection;
      },
    });
  });

  const room = await test.step('Sign in and start the call', async () => {
    await page.goto('/en/login');
    await page.getByLabel(/email/i).fill(fixture.email);
    await page.getByLabel(/password/i).fill(fixture.password);
    await page.getByRole('button', { exact: true, name: 'Sign in' }).click();
    await page.waitForURL('**/dashboard/**', { timeout: 30_000 });
    await page.goto('/en/dashboard/call');
    await page
      .getByRole('button', { exact: true, name: 'Open Call Smoke Test' })
      .click();
    const tokenResponse = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === '/api/call-token' &&
        response.request().method() === 'POST',
    );
    await page
      .getByRole('button', { exact: true, name: en.call.startCall })
      .click();
    const response = await tokenResponse;
    expect(response.status(), '/api/call-token').toBe(200);
    const { accessToken, url } = await response.json();
    expect(url).toBe('ws://127.0.0.1:7880');
    return JSON.parse(
      Buffer.from(accessToken.split('.')[1], 'base64url').toString(),
    ).video.room;
  });

  async function readSession() {
    const { data, error } = await supabase
      .from('call_sessions')
      .select('status,transcript')
      .eq('user_id', fixture.userId)
      .eq('transcript->>room_name', room)
      .maybeSingle();
    if (error)
      throw new Error('Could not read the call session', { cause: error });
    return data;
  }

  const inCall = page.getByTestId('in-call-view');
  await test.step('Send the microphone audio and receive the reply', async () => {
    await expect(inCall.getByText(/^00:(0[1-9]|[1-5][0-9])$/)).toBeVisible({
      timeout: 25_000,
    });
    await expect
      .poll(async () => (await readAudioStats(page)).micEnergy, {
        message: 'Chromium captured the WAV as microphone input',
        timeout: 25_000,
      })
      .toBeGreaterThan(0.001);
    const { replyEnergy: baseline } = await readAudioStats(page);

    await expect
      .poll(
        async () => {
          const session = await readSession();
          const messages: { content: string; role: string }[] =
            session?.transcript?.messages ?? [];
          const callerIndex = messages.findIndex(
            (message) =>
              message.role === 'user' && /\bpineapple\b/i.test(message.content),
          );
          return (
            callerIndex >= 0 &&
            messages
              .slice(callerIndex + 1)
              .some(
                (message) =>
                  message.role === 'assistant' &&
                  /\bpineapple\b/i.test(message.content),
              )
          );
        },
        {
          message: 'The agent answered the caller’s pineapple prompt',
          timeout: 30_000,
        },
      )
      .toBe(true);

    await expect
      .poll(
        async () => {
          const { replyEnergy, playing } = await readAudioStats(page);
          return playing ? replyEnergy : 0;
        },
        {
          message: 'The browser played non-silent remote audio',
          timeout: 5000,
        },
      )
      .toBeGreaterThan(baseline + 0.001);
  });

  await test.step('Hang up and verify the call is complete', async () => {
    await inCall
      .getByRole('button', { exact: true, name: en.call.inCall.end })
      .click();
    await expect(
      page
        .getByTestId('call-ended-view')
        .getByRole('button', { name: en.call.ended.callAgain }),
    ).toBeVisible();
    await expect
      .poll(async () => (await readSession())?.status, { timeout: 20_000 })
      .toBe('completed');
  });
});
