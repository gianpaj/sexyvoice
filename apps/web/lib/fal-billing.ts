import { logger } from '@sentry/nextjs';

import { fetchWithRetry } from '@/lib/fetch-with-retry';
import {
  getProviderErrorName,
  getProviderStatusCode,
} from '@/lib/provider-errors';

class BillingDataError extends Error {
  readonly failureCategory: 'invalid_json' | 'missing_event' | 'invalid_cost';
  readonly statusCode: number;

  constructor(
    category: BillingDataError['failureCategory'],
    statusCode: number,
  ) {
    super(category);
    this.failureCategory = category;
    this.statusCode = statusCode;
  }
}

function billingFailure(error: unknown) {
  if (error instanceof BillingDataError) {
    return {
      failureCategory: error.failureCategory,
      statusCode: error.statusCode,
    };
  }
  const statusCode = getProviderStatusCode(error);
  if (statusCode !== null) return { failureCategory: 'http_error', statusCode };
  if (getProviderErrorName(error) === 'TimeoutError') {
    return { failureCategory: 'timeout' };
  }
  // Node fetch wraps transport failures in a TypeError with a cause.
  if (error instanceof TypeError && Error.isError(error.cause)) {
    return { failureCategory: 'network' };
  }
  return { failureCategory: 'unknown' };
}

export async function getFalBillingEventCost(
  requestId: string,
): Promise<number | null> {
  const adminKey = process.env.FAL_ADMIN_KEY;
  if (!adminKey) {
    return null;
  }

  try {
    return await fetchWithRetry(
      `https://api.fal.ai/v1/models/billing-events?request_id=${encodeURIComponent(requestId)}`,
      {
        parseResponse: async (response) => {
          const data = (await response.json().catch((error: unknown) => {
            if (error instanceof SyntaxError) {
              throw new BillingDataError('invalid_json', response.status);
            }
            throw error;
          })) as {
            billing_events?: { cost_estimate_nano_usd?: number }[];
          } | null;
          if (
            Array.isArray(data?.billing_events) &&
            data.billing_events.length === 0
          ) {
            throw new BillingDataError('missing_event', response.status);
          }
          // Assumes one billing event per request_id; Fal may return multiple for retries.
          const nanoUsd = data?.billing_events?.[0]?.cost_estimate_nano_usd;

          if (
            typeof nanoUsd !== 'number' ||
            !Number.isFinite(nanoUsd) ||
            nanoUsd < 0
          ) {
            throw new BillingDataError('invalid_cost', response.status);
          }

          return nanoUsd / 1_000_000_000;
        },
        requestInit: {
          cache: 'no-store',
          headers: { Authorization: `Key ${adminKey}` },
        },
      },
    );
  } catch (err) {
    logger.warn('Failed to fetch Fal billing event cost', billingFailure(err));
    return null;
  }
}
