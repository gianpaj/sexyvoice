import { readdirSync, readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

import { VOICE_CLONING_MODELS } from '@/lib/clone/constants';
import { INTERNAL_USER_EMAILS } from '@/lib/internal-users';

const migrations = new URL('../supabase/migrations/', import.meta.url);

// Keep the scheduled cleanup and the app aligned when either list changes.
function classificationValues(name: string) {
  const definition = new RegExp(
    `create (?:or replace )?function maintenance\\.${name}\\([^]*?as \\$\\$([^]*?)\\$\\$`,
    'i',
  );
  for (const file of readdirSync(migrations).sort().reverse()) {
    if (!file.endsWith('.sql')) continue;
    const sql = readFileSync(new URL(file, migrations), 'utf8');
    const body = definition.exec(sql)?.[1];
    const values = body?.match(/\bin\s*\(([^)]+)\)/i)?.[1];
    if (values)
      return [...values.matchAll(/'([^']+)'/g)].map((m) => m[1]).sort();
  }
  throw new Error(`Missing maintenance.${name}`);
}

it('archives the same internal accounts and clone models as daily stats', () => {
  expect(classificationValues('is_internal_user')).toEqual(
    [...INTERNAL_USER_EMAILS].sort(),
  );
  expect(classificationValues('audio_measurements')).toEqual(
    [...VOICE_CLONING_MODELS].sort(),
  );
});
