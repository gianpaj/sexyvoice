import { describe, expect, it } from 'vitest';

import { type CharacterRow, mapCharacterToPreset } from '@/lib/call-presets';
import {
  getPresetDescription,
  getPresetInstructions,
  getPresetSampleUrl,
} from '@/lib/characters';

const VOICE_SAMPLE = 'https://files.example/ara.mp3';
const INTROS = {
  de: 'https://files.example/characters/de/lily.mp3',
  en: 'https://files.example/characters/en/lily.mp3',
};

const row = (overrides: Record<string, unknown> = {}) =>
  ({
    id: 'lily',
    image: 'lily.webp',
    is_public: true,
    localized_descriptions: {},
    localized_sample_urls: null,
    name: 'Lily',
    prompt_id: 'prompt',
    prompts: { type: 'call' },
    session_config: { voice: 'Ara' },
    sort_order: 0,
    voice_id: 'voice',
    voices: { name: 'Ara', sample_url: VOICE_SAMPLE },
    ...overrides,
  }) as unknown as CharacterRow;

describe('character descriptions', () => {
  it('shows the base language description for a regional language', () => {
    const preset = mapCharacterToPreset(
      row({ localized_descriptions: { en: 'Kind', pt: 'Gentil' } }),
    );
    expect(getPresetDescription(preset, 'pt-PT')).toBe('Gentil');
  });
});

describe('character prompts', () => {
  const preset = (localized: Record<string, string>) => ({
    ...mapCharacterToPreset(row()),
    instructions: 'Default prompt',
    localizedInstructions: localized,
  });

  it('prefers the exact regional prompt', () => {
    expect(
      getPresetInstructions(
        preset({ pt: 'Brasil', 'pt-PT': 'Portugal' }),
        'pt-PT',
      ),
    ).toBe('Portugal');
  });

  it('skips a blank regional prompt', () => {
    expect(
      getPresetInstructions(preset({ pt: 'Brasil', 'pt-PT': ' ' }), 'pt-PT'),
    ).toBe('Brasil');
  });
});

describe('character samples', () => {
  const lily = mapCharacterToPreset(row({ localized_sample_urls: INTROS }));

  it('plays the intro in the call language', () => {
    expect(getPresetSampleUrl(lily, 'de')).toBe(INTROS.de);
  });

  it('plays the base language intro for a regional language', () => {
    const preset = mapCharacterToPreset(
      row({ localized_sample_urls: { ...INTROS, pt: 'pt.mp3' } }),
    );
    expect(getPresetSampleUrl(preset, 'pt-PT')).toBe('pt.mp3');
  });

  it('falls back to the English intro', () => {
    expect(getPresetSampleUrl(lily, 'ja')).toBe(INTROS.en);
  });

  it('falls back to the voice sample without intros', () => {
    expect(getPresetSampleUrl(mapCharacterToPreset(row()), 'de')).toBe(
      VOICE_SAMPLE,
    );
    const { localized_sample_urls: _, ...userRow } = row() as Record<
      string,
      unknown
    >;
    expect(
      getPresetSampleUrl(
        mapCharacterToPreset(userRow as unknown as CharacterRow),
      ),
    ).toBe(VOICE_SAMPLE);
  });
});
