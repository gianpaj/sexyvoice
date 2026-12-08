import { readFileSync } from 'node:fs';
import type { ErrorEvent, Event } from '@sentry/nextjs';
import { describe, expect, it } from 'vitest';

import {
  AUTH_CALLBACK_FLOW,
  CANCELLED_CHARGE_FLOW,
  filterServerLog,
  filterServerTransaction,
  ignoredServerSpans,
  sanitizeServerEvent,
} from '@/lib/sentry/server-filters';

describe('sanitizeServerEvent', () => {
  it('removes SDK-enriched content from retained-cancellation-charge events', () => {
    const event: ErrorEvent = {
      breadcrumbs: [{ message: 'Private transcript' }],
      contexts: { ai: { input: 'Private transcript' } },
      environment: 'production',
      extra: {
        creditsDebited: 25,
        model: 'test-model',
        text: 'Private transcript',
      },
      fingerprint: [CANCELLED_CHARGE_FLOW],
      level: 'warning',
      message: 'Voice generation charge retained after cancellation',
      request: {
        data: { styleVariant: 'Private style', text: 'Private transcript' },
        headers: { authorization: 'private-token' },
        url: 'https://sexyvoice.ai/api/generate-voice',
      },
      tags: {
        flow: CANCELLED_CHARGE_FLOW,
        text: 'Private transcript',
        transport: 'json',
      },
      type: undefined,
      user: {
        email: 'private@example.com',
        id: 'user-1',
        ip_address: '192.0.2.1',
      },
    };

    const result = sanitizeServerEvent(event);
    expect(result).toEqual({
      breadcrumbs: undefined,
      contexts: undefined,
      environment: 'production',
      extra: { creditsDebited: 25, model: 'test-model' },
      fingerprint: [CANCELLED_CHARGE_FLOW],
      level: 'warning',
      message: event.message,
      request: undefined,
      tags: { flow: CANCELLED_CHARGE_FLOW, transport: 'json' },
      user: { id: 'user-1' },
    });
    expect(JSON.stringify(result)).not.toContain('Private');
  });

  it('drops the request URL, which holds the email, from auth callback events', () => {
    const event: ErrorEvent = {
      extra: { redirectPath: '/it/protected/update-password' },
      level: 'warning',
      message: 'OAuth callback missing PKCE code verifier.',
      request: {
        query_string: 'code=abc&email=private%40example.com',
        url: 'https://sexyvoice.ai/auth/callback?code=abc&email=private%40example.com',
      },
      tags: { area: 'auth', flow: AUTH_CALLBACK_FLOW },
      type: undefined,
    };

    const result = sanitizeServerEvent(event);
    expect(result.request).toBeUndefined();
    expect(result.extra).toEqual(event.extra);
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('leaves unrelated events unchanged', () => {
    const event: ErrorEvent = {
      message: 'Other error',
      request: { data: { operation: 'test' } },
      type: undefined,
    };
    expect(sanitizeServerEvent(event)).toBe(event);
  });
});

describe('filterServerTransaction', () => {
  const transaction = (
    name: string,
    url = 'https://sexyvoice.ai/x',
  ): Event => ({
    request: { url },
    transaction: name,
    type: 'transaction',
  });

  it('drops auth callback transactions, whose URL holds the email', () => {
    expect(
      filterServerTransaction(
        transaction(
          'GET /auth/callback',
          'https://sexyvoice.ai/auth/callback?code=abc&email=private%40example.com',
        ),
      ),
    ).toBeNull();
    expect(
      filterServerTransaction(
        transaction(
          'GET /[lang]/x',
          'https://sexyvoice.ai/auth/callback?email=private%40example.com',
        ),
      ),
    ).toBeNull();
    expect(
      filterServerTransaction(
        transaction(
          'GET /auth/callback/',
          'https://sexyvoice.ai/auth/callback/?code=abc&email=private%40example.com',
        ),
      ),
    ).toBeNull();
  });

  it('keeps other transactions', () => {
    const event = transaction(
      'GET /auth/callback-other',
      'https://sexyvoice.ai/auth/callback-other',
    );
    expect(filterServerTransaction(event)).toBe(event);
    const dashboard = transaction('GET /[lang]/dashboard');
    expect(filterServerTransaction(dashboard)).toBe(dashboard);
  });
});

describe('ignoredServerSpans', () => {
  const [{ name, op }] = ignoredServerSpans;

  it('matches the SDK upload to Sentry ingest', () => {
    expect(op).toBe('http.client');
    expect(
      name.test(
        'POST https://o4509116858695680.ingest.de.sentry.io/api/4509116876193872/envelope/',
      ),
    ).toBe(true);
  });

  it('keeps other outgoing requests and the browser tunnel', () => {
    expect(
      name.test('POST https://generativelanguage.googleapis.com/v1beta'),
    ).toBe(false);
    expect(name.test('POST /monitoring')).toBe(false);
    expect(
      name.test('POST https://example.com/x.sentry.io/api/1/envelope/'),
    ).toBe(false);
  });

  it('relies on a single @opentelemetry/api copy (pnpm-workspace.yaml override)', () => {
    const lockfile = readFileSync(
      new URL('../../../pnpm-lock.yaml', import.meta.url),
      'utf8',
    );
    const versions = new Set(
      [...lockfile.matchAll(/^ {2}'@opentelemetry\/api@([^']+)':/gm)].map(
        (match) => match[1],
      ),
    );
    expect([...versions]).toHaveLength(1);
  });
});

describe('filterServerLog', () => {
  it("drops the vm warning Vercel's runtime logs on each cold start", () => {
    for (const pid of [16, 17, 18]) {
      expect(
        filterServerLog({
          level: 'error',
          message: `(node:${pid}) ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time\n(Use \`node --trace-warnings ...\` to show where the warning was created)`,
        }),
      ).toBeNull();
    }
  });

  it('keeps other Node warnings and app logs', () => {
    for (const message of [
      '(node:16) ExperimentalWarning: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time\nVoice generation failed',
      '(node:16) ExperimentalWarning: WASI is an experimental feature and might change at any time',
      '(node:16) [DEP0040] DeprecationWarning: The `punycode` module is deprecated.',
      'Voice generation failed: vm.USE_MAIN_CONTEXT_DEFAULT_LOADER',
    ]) {
      const log = { level: 'error' as const, message };
      expect(filterServerLog(log)).toBe(log);
    }
  });
});
