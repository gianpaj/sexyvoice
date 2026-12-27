import { captureException } from '@sentry/nextjs';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
const EVICT_BATCH_SIZE = 100;

export async function getCachedAudioUrl(storageKey: string) {
  // Plain URL strings predate expiration and can point to deleted R2 objects.
  const entry = await redis.get<string | { url: string }>(storageKey);
  return typeof entry === 'string' ? null : (entry?.url ?? null);
}

export async function cacheAudioUrl(storageKey: string, url: string) {
  // Leave one day before the matching R2 lifecycle rule deletes the object.
  const free =
    storageKey.startsWith('generated-audio-free/') ||
    storageKey.startsWith('cloned-audio-free/');
  await redis.set(storageKey, { url }, { ex: (free ? 29 : 89) * 86_400 });
}

/**
 * Evicts dashboard TTS and clone URL cache entries. Each key is the
 * main-bucket R2 key stored in `audio_files.storage_key`.
 *
 * Keys are shared across users, so another user's identical request becomes a
 * cache miss and generates fresh audio. The database stays authoritative: a
 * Redis failure is reported as a warning and never thrown.
 */
export async function evictAudioUrlCache(
  storageKeys: Iterable<string>,
  user: { email?: string; id: string },
) {
  const keys = [...new Set(storageKeys)];

  for (let index = 0; index < keys.length; index += EVICT_BATCH_SIZE) {
    const batch = keys.slice(index, index + EVICT_BATCH_SIZE);
    try {
      await redis.del(...batch);
    } catch (cacheError) {
      captureException(cacheError, {
        extra: { storageKeys: batch },
        level: 'warning',
        user,
      });
    }
  }
}
