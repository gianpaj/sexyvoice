'use client';

import { useEffect, useState } from 'react';

/** `unknown` means the browser will ask when the call starts. */
export type MicrophoneStatus = 'unknown' | 'ready' | 'blocked';

const toStatus = (state: PermissionState): MicrophoneStatus => {
  if (state === 'granted') return 'ready';
  if (state === 'denied') return 'blocked';
  return 'unknown';
};

export function useMicrophonePermission() {
  const [status, setStatus] = useState<MicrophoneStatus>('unknown');

  useEffect(() => {
    let permission: PermissionStatus | undefined;
    let cancelled = false;
    // Firefox and older Safari reject the `microphone` name; status then
    // stays `unknown` until `request()` runs.
    navigator.permissions
      ?.query({ name: 'microphone' as PermissionName })
      .then((result) => {
        if (cancelled) return;
        permission = result;
        setStatus(toStatus(result.state));
        result.onchange = () => setStatus(toStatus(result.state));
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (permission) permission.onchange = null;
    };
  }, []);

  return status;
}
