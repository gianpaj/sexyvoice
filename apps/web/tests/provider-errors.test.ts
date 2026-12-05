import { describe, expect, it } from 'vitest';

import {
  getProviderUnavailableMessage,
  PROVIDER_UNAVAILABLE_TEMPLATE,
} from '@/lib/errors/provider-unavailable-message';
import { resolveErrorMessage } from '@/lib/errors/resolve-error-message';
import {
  formatProviderDisplayName,
  getProviderUnavailableDetails,
  isProviderDisplayName,
  isProviderId,
  isTransientProviderFailure,
} from '@/lib/provider-errors';
import messages from '@/messages/en.json';

const providers = [
  ['gemini', 'Gemini'],
  ['grok', 'Grok'],
  ['mistral', 'Mistral'],
  ['replicate', 'Replicate'],
] as const;

function createTranslator(hasKey = true) {
  return Object.assign(
    (_key: 'PROVIDER_UNAVAILABLE', details: Record<string, string>) =>
      `${details.provider} is unavailable in this locale.`,
    {
      has: (_key: 'PROVIDER_UNAVAILABLE') => hasKey,
    },
  );
}

describe('provider metadata', () => {
  it.each(providers)('validates and formats %s', (providerId, displayName) => {
    expect(isProviderId(providerId)).toBe(true);
    expect(formatProviderDisplayName(providerId)).toBe(displayName);
    expect(isProviderDisplayName(displayName)).toBe(true);
    expect(getProviderUnavailableDetails(providerId)).toEqual({
      provider: displayName,
    });
  });

  it.each(['google', 'xai', '', null, undefined])(
    'rejects unsupported provider %s',
    (provider) => {
      expect(isProviderId(provider)).toBe(false);
      expect(formatProviderDisplayName(provider)).toBeNull();
      expect(isProviderDisplayName(provider)).toBe(false);
    },
  );
});

function namedError(name: string, message: string, cause?: unknown) {
  return Object.assign(new Error(message, { cause }), { name });
}

function codedError(code: string) {
  return Object.assign(new Error(code), { code });
}

describe('isTransientProviderFailure', () => {
  it.each([
    [
      'a Mistral headers timeout',
      namedError(
        'ConnectionError',
        'Unable to make request: TypeError: fetch failed',
        new TypeError('fetch failed', {
          cause: Object.assign(new Error('Headers Timeout Error'), {
            code: 'UND_ERR_HEADERS_TIMEOUT',
            name: 'HeadersTimeoutError',
          }),
        }),
      ),
    ],
    [
      'a Mistral request timeout',
      namedError('RequestTimeoutError', 'Request timed out'),
    ],
    [
      'an AbortSignal timeout',
      new DOMException(
        'The operation was aborted due to timeout',
        'TimeoutError',
      ),
    ],
    [
      'a connection reset',
      new TypeError('fetch failed', { cause: codedError('ECONNRESET') }),
    ],
    [
      'a temporary DNS failure',
      new TypeError('fetch failed', { cause: codedError('EAI_AGAIN') }),
    ],
    [
      'a 5xx status',
      Object.assign(new Error('Service unavailable'), { statusCode: 500 }),
    ],
  ])('treats %s as transient', (_label, error) => {
    expect(isTransientProviderFailure(error)).toBe(true);
  });

  it.each([
    [
      'a client abort',
      new DOMException('This operation was aborted', 'AbortError'),
    ],
    [
      'a Mistral client abort',
      namedError('RequestAbortedError', 'Request aborted'),
    ],
    [
      'a 4xx status',
      Object.assign(new Error('Bad request'), { statusCode: 400 }),
    ],
    [
      'an unrelated fetch failure',
      new TypeError('fetch failed', { cause: codedError('ENOTFOUND') }),
    ],
    ['a plain error', new Error('Mistral response did not include audio data')],
  ])('does not treat %s as transient', (_label, error) => {
    expect(isTransientProviderFailure(error)).toBe(false);
  });
});

describe('getProviderUnavailableMessage', () => {
  it('matches the English locale catalog', () => {
    expect(messages.errorCodes.PROVIDER_UNAVAILABLE).toBe(
      PROVIDER_UNAVAILABLE_TEMPLATE,
    );
  });

  it.each(providers)(
    'formats the English fallback for %s',
    (providerId, displayName) => {
      expect(getProviderUnavailableMessage(providerId)).toBe(
        `${displayName} is temporarily unavailable. Please retry.`,
      );
    },
  );
});

describe('resolveErrorMessage', () => {
  const serverFallback = 'Gemini is temporarily unavailable. Please retry.';

  it('returns a translated provider error', () => {
    expect(
      resolveErrorMessage(
        createTranslator(),
        'PROVIDER_UNAVAILABLE',
        { provider: 'Gemini' },
        serverFallback,
      ),
    ).toBe('Gemini is unavailable in this locale.');
  });

  it('returns the server fallback for an unknown code', () => {
    expect(
      resolveErrorMessage(
        createTranslator(),
        'UNKNOWN_ERROR',
        { provider: 'Gemini' },
        serverFallback,
      ),
    ).toBe(serverFallback);
  });

  it('returns the server fallback when provider details are missing', () => {
    expect(
      resolveErrorMessage(
        createTranslator(),
        'PROVIDER_UNAVAILABLE',
        {},
        serverFallback,
      ),
    ).toBe(serverFallback);
  });

  it('returns the server fallback when the translation is unavailable', () => {
    expect(
      resolveErrorMessage(
        createTranslator(false),
        'PROVIDER_UNAVAILABLE',
        { provider: 'Gemini' },
        serverFallback,
      ),
    ).toBe(serverFallback);
  });
});
