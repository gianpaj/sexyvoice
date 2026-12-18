import { afterEach, describe, expect, it, vi } from 'vitest';

import { microphoneHelpKey } from '@/lib/call-microphone';
import { isIosDevice } from '@/lib/platform';

const iphoneSafari =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const iphoneChrome =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1';
const macSafari =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const android =
  'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('isIosDevice', () => {
  it.each([
    ['iPhone Safari', iphoneSafari, 5, true],
    ['iPhone Chrome', iphoneChrome, 5, true],
    ['iPadOS with a desktop user agent', macSafari, 5, true],
    ['a Mac', macSafari, 0, false],
    ['Android Chrome', android, 5, false],
  ])('detects %s', (_, userAgent, maxTouchPoints, expected) => {
    expect(isIosDevice({ maxTouchPoints, userAgent })).toBe(expected);
  });

  it('returns false without a browser navigator', () => {
    expect(isIosDevice(undefined)).toBe(false);
  });
});

describe('microphoneHelpKey', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives iOS its own denial steps', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 5, userAgent: iphoneChrome });
    expect(microphoneHelpKey('denied')).toBe('deniedIos');
    expect(microphoneHelpKey('dismissed')).toBe('dismissed');
  });

  it('keeps the browser site-settings steps elsewhere', () => {
    vi.stubGlobal('navigator', { maxTouchPoints: 0, userAgent: macSafari });
    expect(microphoneHelpKey('denied')).toBe('denied');
  });
});
