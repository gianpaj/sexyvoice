import { captureException } from '@sentry/nextjs';
import { Redis } from '@upstash/redis';

const redis = Redis.fromEnv();
const EVICT_BATCH_SIZE = 100;

export interface CachedAudio {
  expiresAt: number;
  url: string;
}

export async function getCachedAudioUrl(storageKey: string) {
  const entry = await redis.get<string | CachedAudio>(storageKey);
  // Older entries have no deadline we can safely pass to the browser.
  if (
    !entry ||
    typeof entry === 'string' ||
    !entry.url ||
    !Number.isSafeInteger(entry.expiresAt) ||
    entry.expiresAt <= Date.now()
  ) {
    return null;
  }
  return { expiresAt: entry.expiresAt, url: entry.url };
}

export async function cacheAudioUrl(storageKey: string, url: string) {
  // Leave one day before the matching R2 lifecycle rule deletes the object.
  const free =
    storageKey.startsWith('generated-audio-free/') ||
    storageKey.startsWith('cloned-audio-free/');
  const expiresAt = Date.now() + (free ? 29 : 89) * 86_400_000;
  const entry = { expiresAt, url };
  await redis.set(storageKey, entry, { pxat: expiresAt });
  return entry;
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
