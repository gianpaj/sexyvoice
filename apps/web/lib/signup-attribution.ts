import { getCookie, setCookie } from './cookies';

export const ATTRIBUTION_COOKIE = 'sv_acquisition';
const campaignKeys = [
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_content',
  'utm_term',
];

export async function rememberLanding() {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) return;
  try {
    const url = new URL(location.href);
    if (await getCookie(ATTRIBUTION_COOKIE)) return;
    const values = new URLSearchParams({
      landing_page: url.pathname.slice(0, 200),
    });
    if (document.referrer)
      values.set('referrer', new URL(document.referrer).hostname);
    for (const key of campaignKeys) {
      const value = url.searchParams.get(key);
      if (value) values.set(key, value.slice(0, 100));
    }
    await setCookie(ATTRIBUTION_COOKIE, values.toString(), {
      expires: new Date(Date.now() + 30 * 86_400_000),
    });
  } catch {
    /* Storage can be disabled. */
  }
}

export function readAttribution(request: Request) {
  const cookie = request.headers
    .get('cookie')
    ?.split(/;\s*/)
    .find((pair) => pair.startsWith(`${ATTRIBUTION_COOKIE}=`));
  if (!cookie) return {};
  try {
    // The document.cookie fallback encodes the whole cookie value.
    const raw = cookie.slice(ATTRIBUTION_COOKIE.length + 1);
    const params = new URLSearchParams(
      raw.includes('=') ? raw : decodeURIComponent(raw),
    );
    const values: Record<string, string> = {};
    const path = params.get('landing_page');
    if (path?.startsWith('/'))
      values.landing_page = path.split(/[?#]/)[0]!.slice(0, 200);
    const host = params.get('referrer');
    if (host && /^[a-z0-9.-]+$/i.test(host))
      values.referrer = host.slice(0, 253);
    for (const key of campaignKeys) {
      const value = params.get(key);
      if (value) values[key] = value.slice(0, 100);
    }
    return values;
  } catch {
    return {};
  }
}
