import type {
  ChangelogChangeType,
  ChangelogEntryFragment,
} from '../../apps/web/lib/changelog/parser.ts';

type VersionBump = 'major' | 'minor' | 'patch';

interface ChangesetLike {
  id: string;
  releases: Array<{ name: string; type: string }>;
}

const TYPE_HEADING: Record<ChangelogChangeType, string> = {
  added: 'Added',
  changed: 'Changed',
  fixed: 'Fixed',
};
const TYPE_ORDER: ChangelogChangeType[] = ['added', 'changed', 'fixed'];
const BUMP_ORDER: VersionBump[] = ['patch', 'minor', 'major'];

/** Returns the highest semver bump requested by a set of Changesets. */
export function highestBump(changesets: ChangesetLike[]): VersionBump {
  let highest: VersionBump = 'patch';
  for (const changeset of changesets) {
    for (const release of changeset.releases) {
      if (
        release.type !== 'major' &&
        release.type !== 'minor' &&
        release.type !== 'patch'
      ) {
        throw new Error(
          `Changeset ${changeset.id} uses unsupported bump type "${release.type}".`,
        );
      }
      if (BUMP_ORDER.indexOf(release.type) > BUMP_ORDER.indexOf(highest)) {
        highest = release.type;
      }
    }
  }
  return highest;
}

/** Validates that Changesets only release the web app package. */
export function validateWebChangesets(changesets: ChangesetLike[]): void {
  if (changesets.length === 0) {
    throw new Error('No pending Changesets found.');
  }
  for (const changeset of changesets) {
    for (const release of changeset.releases) {
      if (release.name !== '@sexyvoice/web') {
        throw new Error(
          `Changeset ${changeset.id} targets ${release.name}. Product changelog entries must target @sexyvoice/web.`,
        );
      }
    }
  }
}

/** Applies a semver bump to the simple numeric versions used by this repo. */
export function bumpVersion(version: string, bump: VersionBump): string {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  if (!match) {
    throw new Error(
      `Expected apps/web/package.json version to be numeric semver, got "${version}".`,
    );
  }
  const [, major, minor, patch] = match;
  if (bump === 'major') {
    return `${Number(major) + 1}.0.0`;
  }
  if (bump === 'minor') {
    return `${major}.${Number(minor) + 1}.0`;
  }
  return `${major}.${minor}.${Number(patch) + 1}`;
}

function wrapBullet(markdown: string, width = 78): string {
  const words = markdown.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '- ';
  for (const word of words) {
    const separator = line === '- ' ? '' : ' ';
    if (line !== '- ' && `${line}${separator}${word}`.length > width) {
      lines.push(line);
      line = `  ${word}`;
    } else {
      line = `${line}${separator}${word}`;
    }
  }
  lines.push(line);
  return lines.join('\n');
}

/**
 * Renders entries in the canonical product changelog shape, merging duplicate
 * change-type and area headings across separate Changeset files.
 */
export function renderReleaseSection(
  version: string,
  date: string,
  entries: ChangelogEntryFragment[],
): string {
  if (entries.length === 0) {
    throw new Error(
      'Pending Changesets did not contain any changelog entries.',
    );
  }
  const typeSections = TYPE_ORDER.flatMap((type) => {
    const typeEntries = entries.filter((entry) => entry.type === type);
    if (typeEntries.length === 0) {
      return [];
    }
    const areas = [...new Set(typeEntries.map((entry) => entry.area))];
    const areaSections = areas.map((area) => {
      const bullets = typeEntries
        .filter((entry) => entry.area === area)
        .map((entry) => wrapBullet(entry.markdown))
        .join('\n\n');
      return `#### ${area}\n\n${bullets}`;
    });
    return [`### ${TYPE_HEADING[type]}\n\n${areaSections.join('\n\n')}`];
  });
  return `## [${version}] - ${date}\n\n${typeSections.join('\n\n')}\n`;
}

/** Inserts a rendered release before the first existing release section. */
export function insertReleaseSection(
  changelogMarkdown: string,
  releaseSection: string,
): string {
  const header = /^## \[([^\]]+)\]/m.exec(releaseSection);
  if (!header) {
    throw new Error('Rendered release section is missing its version header.');
  }
  if (changelogMarkdown.includes(`## [${header[1]}]`)) {
    throw new Error(`Changelog.md already contains release ${header[1]}.`);
  }
  const firstReleaseIndex = changelogMarkdown.search(/^## \[/m);
  if (firstReleaseIndex === -1) {
    return `${changelogMarkdown.trimEnd()}\n\n${releaseSection}`;
  }
  return `${changelogMarkdown.slice(0, firstReleaseIndex)}${releaseSection}\n${changelogMarkdown.slice(firstReleaseIndex)}`;
}
