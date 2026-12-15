export function isLocalVoiceChatEnvironment() {
  return (
    process.env.NODE_ENV === 'development' &&
    (process.env.VERCEL_ENV ?? 'development') === 'development'
  );
}

export function isVoiceChatRequestOrigin(request: Request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  if (origin === new URL(request.url).origin) return true;
  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL;
  return Boolean(
    process.env.NODE_ENV === 'development' &&
      siteUrl &&
      origin === URL.parse(siteUrl)?.origin,
  );
}
