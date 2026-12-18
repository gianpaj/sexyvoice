import { describe, expect, it } from 'vitest';

import { DEFAULT_MODEL_ID, ModelId } from '@/data/models';
import {
  type CallLanguage,
  getInitialInstruction,
  languageInitialInstructions,
} from '@/data/playground-state';

const languages = Object.keys(languageInitialInstructions) as CallLanguage[];

describe('getInitialInstruction', () => {
  it.each(languages)(
    'wraps the %s instruction in one breathy cue',
    (language) => {
      expect(languageInitialInstructions[language]).toMatch(
        /^SYSTEM: <breathy>[^<>]+<\/breathy>$/,
      );
    },
  );

  it.each(languages)(
    'keeps the breathy cue for Grok realtime in %s',
    (language) => {
      expect(getInitialInstruction(language, DEFAULT_MODEL_ID)).toBe(
        languageInitialInstructions[language],
      );
    },
  );

  it.each(
    languages.flatMap((language) => [
      [language, ModelId.INWORLD_TTS],
      [language, ModelId.GEMINI_LIVE_1],
    ]),
  )('drops the angle-bracket cue in %s for %s', (language, model) => {
    const instruction = getInitialInstruction(language as CallLanguage, model);
    expect(instruction).toBe(
      languageInitialInstructions[language as CallLanguage].replace(
        /<\/?breathy>/g,
        '',
      ),
    );
    expect(instruction).toMatch(/^SYSTEM: [^<>]+$/);
  });
});
