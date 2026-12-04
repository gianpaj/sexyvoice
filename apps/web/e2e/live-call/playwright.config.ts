import path from 'node:path';
import { defineConfig } from '@playwright/test';

import fixture from './fixture';

const baseURL = 'http://127.0.0.1:3166';
// biome-ignore lint/correctness/noGlobalDirnameFilename: Playwright loads this config as CommonJS.
const configDir = __dirname;

export default defineConfig({
  outputDir: '../../test-results/live-call/playwright',
  testMatch: 'call.smoke.ts',
  timeout: 100_000,
  use: {
    baseURL,
    browserName: 'chromium',
    channel: 'chrome',
    // The app's CSP allows LiveKit Cloud. This server runs on loopback.
    bypassCSP: true,
    launchOptions: {
      args: [
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${path.join(configDir, 'pineapple.wav')}%noloop`,
      ],
    },
    permissions: ['microphone'],
    screenshot: 'only-on-failure',
  },
  webServer: {
    command: 'pnpm exec next dev --hostname 127.0.0.1 --port 3166',
    cwd: path.join(configDir, '../..'),
    env: {
      E2E_TEST_MODE: 'false',
      LIVEKIT_AGENT_NAME: 'sexycall-smoke',
      LIVEKIT_API_KEY: 'devkey',
      LIVEKIT_API_SECRET: 'secret',
      LIVEKIT_URL: 'ws://127.0.0.1:7880',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: fixture.publishableKey,
      NEXT_PUBLIC_SUPABASE_URL: fixture.dbUrl,
      SUPABASE_SECRET_KEY: fixture.secretKey,
    },
    timeout: 60_000,
    url: baseURL,
  },
  workers: 1,
});
