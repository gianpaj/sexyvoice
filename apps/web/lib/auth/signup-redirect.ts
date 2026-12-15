import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';
import { i18n } from '@/lib/i18n/i18n-config';

/**
 * The `redirect_to` values that login, signup, and email confirmation carry:
 * a prepared clone demo, or the localized call page.
 */
export function getSignupRedirect(path: unknown): string | null {
  if (typeof path !== 'string') return null;
  const call = path.match(/^\/([^/]+)\/dashboard\/call$/);
  if (call && i18n.locales.some((locale) => locale === call[1])) return path;
  return getCloneDemoRedirect(path);
}
