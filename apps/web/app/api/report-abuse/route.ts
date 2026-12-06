import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { z } from 'zod';

import {
  ABUSE_REPORT_CATEGORIES,
  ABUSE_REPORT_EMAIL,
  ABUSE_REPORT_LIMITS,
} from '@/lib/report-abuse';
import { routing } from '@/src/i18n/routing';

const MAX_REPORT_BODY_BYTES = 32 * 1024;

let limiter: Ratelimit | undefined;

const resendErrorCode = z.object({
  name: z.enum([
    'concurrent_idempotent_requests',
    'daily_quota_exceeded',
    'invalid_idempotent_request',
    'invalid_permission',
    'monthly_quota_exceeded',
    'rate_limit_exceeded',
    'restricted_api_key',
    'validation_error',
  ]),
});

const reportSchema = z.object({
  category: z.enum(ABUSE_REPORT_CATEGORIES),
  description: z
    .string()
    .trim()
    .min(ABUSE_REPORT_LIMITS.descriptionMin)
    .max(ABUSE_REPORT_LIMITS.descriptionMax),
  email: z.string().trim().max(ABUSE_REPORT_LIMITS.email).pipe(z.email()),
  evidence: z.string().trim().max(ABUSE_REPORT_LIMITS.evidence),
  locale: z.enum(routing.locales),
  reference: z.uuidv4(),
});

async function readReport(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) {
    return Response.json({ error: 'invalid' }, { status: 400 });
  }

  const decoder = new TextDecoder();
  let bytes = 0;
  let json = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      bytes += value.byteLength;
      if (bytes > MAX_REPORT_BODY_BYTES) {
        reader.cancel().catch(() => undefined);
        return Response.json({ error: 'invalid' }, { status: 413 });
      }
      json += decoder.decode(value, { stream: true });
    }

    const parsed = reportSchema.safeParse(JSON.parse(json + decoder.decode()));
    if (parsed.success) return parsed.data;
  } catch {
    // A malformed or interrupted request is invalid.
  } finally {
    reader.releaseLock();
  }

  return Response.json({ error: 'invalid' }, { status: 400 });
}

export async function POST(request: Request) {
  if (
    request.headers.get('content-type')?.split(';')[0]?.trim() !==
    'application/json'
  ) {
    return Response.json({ error: 'invalid' }, { status: 415 });
  }

  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.RESEND_FROM_EMAIL;
  if (!(apiKey && from)) {
    console.error('Report email sender is missing Resend configuration');
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }

  let dependency = 'Upstash';
  try {
    limiter ??= new Ratelimit({
      limiter: Ratelimit.fixedWindow(5, '10 m'),
      prefix: 'report-abuse:ratelimit',
      redis: Redis.fromEnv(),
    });
    const ip = request.headers.get('x-vercel-forwarded-for') ?? 'unknown';
    const limit = await limiter.limit(ip);
    if (limit.reason === 'timeout') {
      throw new DOMException('Rate limit check timed out', 'TimeoutError');
    }
    if (!limit.success) {
      return Response.json({ error: 'rateLimited' }, { status: 429 });
    }

    const report = await readReport(request);
    if (report instanceof Response) return report;

    const { category, description, email, evidence, locale, reference } =
      report;
    dependency = 'Resend';
    const providerResponse = await fetch('https://api.resend.com/emails', {
      body: JSON.stringify({
        from,
        reply_to: email,
        subject: `Voice misuse report ${reference}`,
        text: [
          `Reference: ${reference}`,
          `Report type: ${category}`,
          `Reporter email: ${email}`,
          `Form language: ${locale}`,
          `Voice or audio: ${evidence || 'Not provided'}`,
          '',
          description,
        ].join('\n'),
        to: [ABUSE_REPORT_EMAIL],
      }),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': `report-abuse/${reference}`,
      },
      method: 'POST',
      signal: AbortSignal.timeout(10_000),
    });

    if (!providerResponse.ok) {
      const code = resendErrorCode.safeParse(
        await providerResponse.json().catch(() => null),
      );
      console.error('Resend rejected a voice misuse report', {
        code: code.data?.name,
        status: providerResponse.status,
      });
      return Response.json({ error: 'unavailable' }, { status: 502 });
    }

    return Response.json({ reference });
  } catch (error) {
    console.error('A voice misuse report dependency failed', {
      dependency,
      reason:
        error instanceof Error && error.name === 'TimeoutError'
          ? 'timeout'
          : 'requestFailed',
    });
    return Response.json({ error: 'unavailable' }, { status: 503 });
  }
}
