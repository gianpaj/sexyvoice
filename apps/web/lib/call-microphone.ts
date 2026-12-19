import { getPreferredAudioInput } from '@/lib/audio-input-preference';
import { isIosDevice } from '@/lib/platform';

const PERMISSION_TIMEOUT_MS = 30_000;

export type MicrophoneError =
  | 'denied'
  | 'dismissed'
  | 'missing'
  | 'busy'
  | 'unsupported'
  | 'unavailable';

/**
 * The help for a capture error, or for a microphone the browser reports as
 * `blocked` before any call. iOS never asks again after a denial and has no
 * site settings next to the address bar, so it gets its own steps.
 */
export function microphoneHelpKey<T extends MicrophoneError | 'blocked'>(
  error: T,
): T | 'deniedIos' {
  const denied = error === 'denied' || error === 'blocked';
  return denied && isIosDevice() ? 'deniedIos' : error;
}

export function isUsableMicrophone(track: MediaStreamTrack) {
  return track.readyState === 'live' && track.enabled && !track.muted;
}

/** Whether this page can ask for a microphone at all. */
export function canCaptureMicrophone() {
  return (
    window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia)
  );
}

export async function acquireCallMicrophone(
  signal: AbortSignal,
  audioOptions?: MediaTrackConstraints,
): Promise<MediaStreamTrack | MicrophoneError> {
  signal.throwIfAborted();
  if (!canCaptureMicrophone()) {
    return 'unsupported';
  }

  let expired = false;
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let onAbort: () => void = () => undefined;
  try {
    const deviceId = getPreferredAudioInput();
    const request = navigator.mediaDevices.getUserMedia({
      audio: deviceId
        ? { ...audioOptions, deviceId: { ideal: deviceId } }
        : (audioOptions ?? true),
    });
    const cancelled = new Promise<MicrophoneError>((resolve, reject) => {
      onAbort = () => reject(signal.reason);
      signal.addEventListener('abort', onAbort, { once: true });
      timeout = setTimeout(() => {
        expired = true;
        resolve('dismissed');
      }, PERMISSION_TIMEOUT_MS);
    });
    return await Promise.race([
      cancelled,
      request.then((stream) => {
        const [track] = stream.getAudioTracks();
        const usable =
          !(expired || signal.aborted) && track && isUsableMicrophone(track);
        for (const captured of stream.getTracks()) {
          if (!usable || captured !== track) captured.stop();
        }
        return usable ? track : 'unavailable';
      }),
    ]);
  } catch (error) {
    signal.throwIfAborted();
    const name =
      typeof error === 'object' && error && 'name' in error
        ? error.name
        : undefined;
    switch (name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return 'denied';
      case 'NotFoundError':
        return 'missing';
      case 'NotReadableError':
        return 'busy';
      case 'SecurityError':
        return 'unsupported';
      default:
        return 'unavailable';
    }
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', onAbort);
  }
}
