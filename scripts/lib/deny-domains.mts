import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

export const AMIEIRO_REPO =
  'https://github.com/amieiro/disposable-email-domains';

/**
 * The amieiro deny list that the web app's signup route checks. The
 * sync-deny-domains command writes it from a fresh clone.
 */
export const DENY_DOMAINS_FILE = fileURLToPath(
  new URL(
    '../../apps/web/lib/disposable-email/deny-domains.json',
    import.meta.url,
  ),
);

export function readDenyDomains(file = DENY_DOMAINS_FILE): Set<string> {
  const domains: string[] = JSON.parse(readFileSync(file, 'utf8'));
  return new Set(domains.map((domain) => domain.trim().toLowerCase()));
}
