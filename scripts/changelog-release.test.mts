import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  bumpVersion,
  highestBump,
  insertReleaseSection,
  renderReleaseSection,
} from './lib/changelog-release.mts';

test('computes the highest changeset bump and numeric semver version', () => {
  assert.equal(
    highestBump([
      {
        id: 'one',
        releases: [{ name: '@sexyvoice/web', type: 'patch' }],
      },
      {
        id: 'two',
        releases: [{ name: '@sexyvoice/web', type: 'minor' }],
      },
    ]),
    'minor',
  );
  assert.equal(bumpVersion('2026.9.27', 'minor'), '2026.10.0');
  assert.equal(bumpVersion('2026.9.27', 'patch'), '2026.9.28');
  assert.equal(bumpVersion('2026.9.27', 'major'), '2027.0.0');
});

test('renders merged release sections while preserving entry markdown', () => {
  const entries = [
    {
      area: 'Internal',
      markdown:
        'Added the first user-facing capability. [#1](https://github.com/gianpaj/sexyvoice/pull/1)',
      type: 'added' as const,
    },
    {
      area: 'Internal',
      markdown:
        'Added the second capability with `inline code`. [#2](https://github.com/gianpaj/sexyvoice/pull/2)',
      type: 'added' as const,
    },
    {
      area: 'Cloning',
      markdown: 'Fixed a cloning regression.',
      type: 'fixed' as const,
    },
  ];

  assert.equal(
    renderReleaseSection('2026.10.0', '2026-12-01', entries),
    `## [2026.10.0] - 2026-12-01

### Added

#### Internal

- Added the first user-facing capability.
  [#1](https://github.com/gianpaj/sexyvoice/pull/1)

- Added the second capability with \`inline code\`.
  [#2](https://github.com/gianpaj/sexyvoice/pull/2)

### Fixed

#### Cloning

- Fixed a cloning regression.
`,
  );
});

test('inserts a release section before existing releases', () => {
  const existing = `# Changelog

Completed releases are documented here.

## [2026.9.27] - 2026-09-27
`;
  const section = `## [2026.10.0] - 2026-12-01

### Fixed

#### Internal

- Fixed a regression.
`;
  assert.equal(
    insertReleaseSection(existing, section),
    `# Changelog

Completed releases are documented here.

## [2026.10.0] - 2026-12-01

### Fixed

#### Internal

- Fixed a regression.

## [2026.9.27] - 2026-09-27
`,
  );
});
