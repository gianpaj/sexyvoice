/** Resolve Web Audio support without requiring it for media playback. */
export function getAudioContextConstructor(): typeof AudioContext | undefined {
  if (typeof window === 'undefined') {
    return undefined;
  }
  const browser = window as Window &
    typeof globalThis & {
      webkitAudioContext?: typeof AudioContext;
    };
  return browser.AudioContext ?? browser.webkitAudioContext;
}
