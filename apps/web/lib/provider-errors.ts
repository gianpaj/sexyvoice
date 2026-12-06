const PROVIDER_STATUS_PROPERTIES = [
  'status',
  'statusCode',
  'raw_status_code',
] as const;

const PROVIDER_IDS = [
  'gemini',
  'grok',
  'inworld',
  'mistral',
  'replicate',
] as const;
const PROVIDER_DISPLAY_NAMES = [
  'Gemini',
  'Grok',
  'Inworld',
  'Mistral',
  'Replicate',
] as const;

export type ProviderId = (typeof PROVIDER_IDS)[number];
export type ProviderDisplayName = (typeof PROVIDER_DISPLAY_NAMES)[number];
export interface ProviderUnavailableDetails {
  provider: ProviderDisplayName;
}

export function isProviderId(provider: unknown): provider is ProviderId {
  return (
    typeof provider === 'string' &&
    PROVIDER_IDS.includes(provider as ProviderId)
  );
}

export function isProviderDisplayName(
  provider: unknown,
): provider is ProviderDisplayName {
  return (
    typeof provider === 'string' &&
    PROVIDER_DISPLAY_NAMES.includes(provider as ProviderDisplayName)
  );
}

export function formatProviderDisplayName(
  provider: unknown,
): ProviderDisplayName | null {
  if (!isProviderId(provider)) {
    return null;
  }

  return `${provider.charAt(0).toUpperCase()}${provider.slice(1)}` as ProviderDisplayName;
}

export function getProviderUnavailableDetails(
  provider: ProviderId,
): ProviderUnavailableDetails {
  const displayName = formatProviderDisplayName(provider);
  if (!displayName) {
    throw new TypeError(`Unsupported provider: ${String(provider)}`);
  }

  return { provider: displayName };
}

export function isProviderUnavailableDetails(
  details: unknown,
): details is ProviderUnavailableDetails {
  return (
    !!details &&
    typeof details === 'object' &&
    isProviderDisplayName((details as Record<string, unknown>).provider)
  );
}

export function getProviderErrorMessage(error: unknown): string {
  return Error.isError(error) ? error.message : String(error);
}

export function getProviderErrorName(error: unknown): string {
  return Error.isError(error) ? error.name : typeof error;
}

export function getProviderStatusCode(error: unknown): number | null {
  if (!(error && typeof error === 'object')) {
    return null;
  }

  for (const property of PROVIDER_STATUS_PROPERTIES) {
    if (property in error) {
      const value = (error as Record<string, unknown>)[property];
      if (typeof value === 'number') {
        return value;
      }
    }
  }

  return null;
}

const TRANSIENT_ERROR_NAMES = new Set([
  // Mistral SDK: wraps every fetch failure, DNS and TLS included, so a broken
  // base URL or proxy also shows up as provider-unavailable warnings.
  'ConnectionError',
  'RequestTimeoutError', // Mistral SDK: `timeoutMs` elapsed
  'TimeoutError', // AbortSignal.timeout()
]);

// Node fetch (undici) and socket codes for a provider that did not answer.
const TRANSIENT_ERROR_CODES = new Set([
  'EAI_AGAIN',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_SOCKET',
]);

/**
 * SDKs wrap fetch failures, e.g. Mistral's `ConnectionError` around
 * `TypeError: fetch failed` around undici's `HeadersTimeoutError`, so the
 * whole `cause` chain is checked. Client aborts are not transient.
 */
function isConnectionOrTimeoutFailure(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 5; depth++) {
    if (!(current && typeof current === 'object')) return false;
    const { cause, code, name } = current as Record<string, unknown>;
    if (
      (typeof name === 'string' && TRANSIENT_ERROR_NAMES.has(name)) ||
      (typeof code === 'string' && TRANSIENT_ERROR_CODES.has(code))
    ) {
      return true;
    }
    current = cause;
  }
  return false;
}

/** A provider outage or timeout that the user can retry later. */
export function isTransientProviderFailure(error: unknown): boolean {
  const statusCode = getProviderStatusCode(error);
  const message = getProviderErrorMessage(error).toLowerCase();

  return (
    isConnectionOrTimeoutFailure(error) ||
    (statusCode !== null && statusCode >= 500 && statusCode < 600) ||
    /status 5\d\d|bad gateway|internal server error|service unavailable|gateway timeout/.test(
      message,
    )
  );
}
