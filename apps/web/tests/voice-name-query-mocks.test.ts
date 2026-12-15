import { describe, expect, it } from 'vitest';

import { getVoiceIdByNameAdmin as lookup } from '@/lib/supabase/queries';

describe('admin voice-name fixture', () => {
  it('keeps model scoping faithful to the production lookup', async () => {
    await expect(lookup('kore', true, ['xai'])).resolves.toBeNull();
    await expect(lookup('kore', true, ['gpro38'])).resolves.toMatchObject({
      model: 'gpro38',
      name: 'kore',
    });
    await expect(lookup('kore')).resolves.toMatchObject({ model: 'gpro38' });
  });
});
