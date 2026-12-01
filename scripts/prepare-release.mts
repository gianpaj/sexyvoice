import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readChangesets } from '@changesets/read';

import {
  parseChangelogDate,
  parseChangelogEntryFragments,
} from '../apps/web/lib/changelog/parser.ts';
import { generateChangelogData } from './lib/changelog-generation.mts';
import {
  bumpVersion,
  highestBump,
  insertReleaseSection,
  renderReleaseSection,
  validateWebChangesets,
} from './lib/changelog-release.mts';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const webPackageJsonPath = join(rootDir, 'apps/web/package.json');
const changelogPath = join(rootDir, 'Changelog.md');

function parseArgs(argv: string[]): { date: string; dryRun: boolean } {
  let date = new Date().toISOString().slice(0, 10);
  let dryRun = false;
  for (let index = 0; index < argv.length; index++) {
    const arg = argv[index];
    if (arg === '--') {
      continue;
    }
    if (arg === '--dry-run') {
      dryRun = true;
    } else if (arg === '--date') {
      date = argv[index + 1] ?? '';
      index++;
    } else if (arg.startsWith('--date=')) {
      date = arg.slice('--date='.length);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  if (!parseChangelogDate(date)) {
    throw new Error(`Expected a valid ISO release date, got "${date}".`);
  }
  return { date, dryRun };
}

function readWebVersion(): string {
  const packageJson = JSON.parse(readFileSync(webPackageJsonPath, 'utf8')) as {
    version?: string;
  };
  if (!packageJson.version) {
    throw new Error('apps/web/package.json does not have a version.');
  }
  return packageJson.version;
}

function runChangesetVersion(): void {
  const result = spawnSync('pnpm', ['exec', 'changeset', 'version'], {
    cwd: rootDir,
    shell: process.platform === 'win32',
    stdio: 'inherit',
  });
  if (result.error) {
    throw result.error;
  }
  if (result.status !== 0) {
    throw new Error(`changeset version exited with status ${result.status}.`);
  }
}

const { date, dryRun } = parseArgs(process.argv.slice(2));
const allChangesets = (await readChangesets(rootDir)).sort((a, b) =>
  a.id.localeCompare(b.id),
);
const changesets = allChangesets.filter(
  (changeset) => changeset.releases.length > 0,
);
validateWebChangesets(changesets);

const entries = changesets.flatMap((changeset) =>
  parseChangelogEntryFragments(changeset.summary),
);
const nextVersion = bumpVersion(readWebVersion(), highestBump(changesets));
const releaseSection = renderReleaseSection(nextVersion, date, entries);
const changelogMarkdown = readFileSync(changelogPath, 'utf8');
const updatedChangelog = insertReleaseSection(
  changelogMarkdown,
  releaseSection,
);

if (dryRun) {
  console.log(releaseSection);
} else {
  runChangesetVersion();
  const actualVersion = readWebVersion();
  if (actualVersion !== nextVersion) {
    throw new Error(
      `changeset version produced ${actualVersion}, expected ${nextVersion}.`,
    );
  }
  writeFileSync(changelogPath, updatedChangelog);
  const { outputPath } = generateChangelogData(rootDir);
  console.log(
    `Prepared release ${nextVersion} for ${date}; updated Changelog.md and ${outputPath}.`,
  );
}
