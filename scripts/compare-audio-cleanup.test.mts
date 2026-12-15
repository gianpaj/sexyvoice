import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { runAudioTool } from './lib/ffmpeg.mts';

const hasAudioTools = ['ffmpeg', 'ffprobe'].every(
  (tool) =>
    spawnSync(tool, ['-version'], { stdio: 'ignore', timeout: 5000 }).status ===
    0,
);

test('estimates the capped duration of a playable WebM with no duration metadata', {
  skip: !hasAudioTools,
}, (t) => {
  const directory = mkdtempSync(join(tmpdir(), 'compare-audio-cleanup-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const input = join(directory, 'live.webm');
  runAudioTool(
    'ffmpeg',
    [
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'sine=duration=0.5',
      '-c:a',
      'libopus',
      '-live',
      '1',
      input,
    ],
    { task: 'to create a streaming WebM fixture' },
  );

  const result = spawnSync(
    process.execPath,
    [
      join(import.meta.dirname, 'compare-audio-cleanup.mts'),
      '--dry-run',
      '--max-seconds',
      '0.2',
      input,
    ],
    { encoding: 'utf8', timeout: 10_000 },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /0\.2s .*live\.webm/);
  assert.match(result.stdout, /Estimated deepfilternet3: \$0\.0002/);
});
