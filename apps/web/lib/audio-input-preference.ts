const AUDIO_DEVICE_STORAGE_KEY = 'sv_audio_device_id';

export function getPreferredAudioInput(): string | null {
  try {
    return localStorage.getItem(AUDIO_DEVICE_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function savePreferredAudioInput(deviceId: string): void {
  try {
    localStorage.setItem(AUDIO_DEVICE_STORAGE_KEY, deviceId);
  } catch {
    // The device selection still applies to the current session.
  }
}
