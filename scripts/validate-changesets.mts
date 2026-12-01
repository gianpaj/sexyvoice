import { fileURLToPath } from 'node:url';
import { readChangesets } from '@changesets/read';

import { parseChangelogEntryFragments } from '../apps/web/lib/changelog/parser.ts';
import {
  highestBump,
  validateWebChangesets,
} from './lib/changelog-release.mts';

const rootDir = fileURLToPath(new URL('..', import.meta.url));

try {
  const allChangesets = await readChangesets(rootDir);
  const changesets = allChangesets.filter(
    (changeset) => changeset.releases.length > 0,
  );

  if (changesets.length > 0) {
    validateWebChangesets(changesets);
    highestBump(changesets);
    for (const changeset of changesets) {
      const entries = parseChangelogEntryFragments(changeset.summary);
      if (entries.length === 0) {
        throw new Error(
          `Changeset ${changeset.id} does not contain any Added, Changed, or Fixed entries.`,
        );
      }
    }
  }

  console.log(
    changesets.length > 0
      ? `Validated ${changesets.length} changelog changeset(s).`
      : 'No release changelog changesets to validate.',
  );
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
