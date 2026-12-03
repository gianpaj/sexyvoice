import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { changelogReleases, parseChangelogDate } from '@/data/changelog';
import { parseChangelogMarkdown } from '@/lib/changelog/parser';

// `Changelog.md` lives at the repository root, two levels above `apps/web`.
const changelogMd = readFileSync(
  fileURLToPath(new URL('../../../Changelog.md', import.meta.url)),
  'utf8',
);

describe('changelog data', () => {
  const documented = parseChangelogMarkdown(changelogMd);

  it('is generated from every release documented in Changelog.md', () => {
    expect(changelogReleases).toEqual(documented);
  });

  it('only uses valid calendar dates and known change types', () => {
    for (const release of changelogReleases) {
      expect(
        parseChangelogDate(release.date),
        `release ${release.version} date ${release.date}`,
      ).not.toBeNull();
      for (const entry of release.entries) {
        expect(['added', 'changed', 'fixed']).toContain(entry.type);
      }
    }
  });

  it('lists releases newest first', () => {
    const timestamps = (releases: { date: string }[]) =>
      releases.map((release) => parseChangelogDate(release.date)?.getTime());
    const descending = (dates: (number | undefined)[]) =>
      dates.every(
        (date, index) => index === 0 || (dates[index - 1] ?? 0) >= (date ?? 0),
      );

    expect(
      descending(timestamps(changelogReleases)),
      'changelogReleases order',
    ).toBe(true);
    expect(descending(timestamps(documented)), 'Changelog.md order').toBe(true);
    expect(changelogReleases[0]?.version).toBe(documented[0]?.version);
  });
});
