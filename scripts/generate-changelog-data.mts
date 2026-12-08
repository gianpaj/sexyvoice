import { fileURLToPath } from 'node:url';

import { generateChangelogData } from './lib/changelog-generation.mts';

const rootDir = fileURLToPath(new URL('..', import.meta.url));
const { outputPath, releases } = generateChangelogData(rootDir);

console.log(
  `Generated ${outputPath} with ${releases.length} releases from Changelog.md.`,
);
