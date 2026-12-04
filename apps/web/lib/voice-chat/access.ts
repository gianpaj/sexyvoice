export function isLocalVoiceChatEnvironment() {
  return (
    process.env.NODE_ENV === 'development' &&
    (process.env.VERCEL_ENV ?? 'development') === 'development'
  );
}

function previewAllowlist() {
  if (process.env.VERCEL_ENV === 'preview')
    return process.env.VOICE_CHAT_PREVIEW_USER_IDS?.trim();
}

export function isCallChatEnabled() {
  return isLocalVoiceChatEnvironment() || Boolean(previewAllowlist());
}

export function canUseCallChat(userId: string) {
  return (
    isLocalVoiceChatEnvironment() ||
    Boolean(
      previewAllowlist()
        ?.split(',')
        .some((id) => id.trim() === userId),
    )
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
