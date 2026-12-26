type DeviceInfo = Pick<Navigator, 'maxTouchPoints' | 'userAgent'>;

/**
 * True on iPhone, iPod, and iPad. iPadOS requests desktop sites with a Mac
 * user agent, so a touch screen tells it apart from a Mac.
 */
export function isIosDevice(
  nav: DeviceInfo | undefined = globalThis.navigator,
) {
  if (!nav?.userAgent) return false;
  if (/iPhone|iPad|iPod/.test(nav.userAgent)) return true;
  return /Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1;
}
