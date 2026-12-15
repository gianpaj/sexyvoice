import { Ratelimit } from '@upstash/ratelimit';
import { Redis } from '@upstash/redis';
import { geolocation } from '@vercel/functions';
import { userAgent } from 'next/server';

import { AXIOM_DATASET, axiom } from '@/lib/axiom';
import { callAttemptSchema } from '@/lib/call-attempt-schema';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { createClient } from '@/lib/supabase/server';

let limiter: Ratelimit | undefined;

/**
 * Stores one browser call attempt in Axiom with the caller's coarse location
 * and browser. Its `room` matches the call agent's records in Axiom.
 */
export async function POST(request: Request) {
  // Local and e2e runs have no Axiom token, so there is nowhere to store it.
  if (!process.env.AXIOM_TOKEN) return new Response(null, { status: 204 });

  const claims = await getVerifiedClaims(await createClient());
  if (!claims?.sub) return new Response(null, { status: 401 });

  const attempt = callAttemptSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!attempt.success) return new Response(null, { status: 400 });

  limiter ??= new Ratelimit({
    limiter: Ratelimit.fixedWindow(60, '10 m'),
    prefix: 'call-attempt:ratelimit',
    redis: Redis.fromEnv(),
  });
  // A Redis outage must not drop the records that would show it.
  const success = await limiter.limit(claims.sub).then(
    (result) => result.success,
    (error) => {
      console.error('[call-attempt] rate limit check failed:', error);
      return true;
    },
  );
  if (!success) return new Response(null, { status: 429 });

  const { city, country, countryRegion } = geolocation(request);
  const { browser, device, os } = userAgent(request);
  axiom.ingest(AXIOM_DATASET, {
    event: 'call_attempt',
    ...attempt.data,
    client: {
      browser: browser.name,
      browserVersion: browser.major,
      // The parser leaves desktop browsers without a device type.
      device: device.type ?? 'desktop',
      os: os.name,
      osVersion: os.version,
    },
    geo: { city, country, region: countryRegion },
    userId: claims.sub,
  });
  await axiom.flush().catch((error) => {
    console.error('[call-attempt] axiom flush failed:', error);
  });
  return new Response(null, { status: 204 });
}
