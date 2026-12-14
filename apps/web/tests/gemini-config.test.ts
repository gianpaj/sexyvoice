import { describe, expect, it } from 'vitest';

import {
  buildGeminiTtsConfig,
  getGeminiMaxOutputTokens,
} from '@/lib/tts/gemini-config';

describe('getGeminiMaxOutputTokens', () => {
  it('allows Gemini 3.8 20 seconds plus 4x its estimated tokens', () => {
    // 5 characters: 23 tokens per request plus 2.5 per character is 36.
    expect(getGeminiMaxOutputTokens('Hola.', 'gpro38')).toBe(500 + 4 * 36);
  });

  it('grows with the text', () => {
    // 1,000 characters is 2,523 estimated tokens.
    expect(getGeminiMaxOutputTokens('a'.repeat(1000), 'gpro38')).toBe(
      500 + 4 * 2523,
    );
  });

  it.each(['gpro', 'gpro31', undefined])('does not cap %s', (model) => {
    expect(getGeminiMaxOutputTokens('Hola.', model)).toBeUndefined();
  });
});

describe('buildGeminiTtsConfig', () => {
  it('caps Gemini 3.8 output', () => {
    expect(
      buildGeminiTtsConfig({
        model: 'gpro38',
        text: 'Hola.',
        voiceName: 'kore',
      }).maxOutputTokens,
    ).toBe(644);
  });

  it('sends one billed request per generation', () => {
    expect(
      buildGeminiTtsConfig({
        model: 'gpro38',
        text: 'Hola.',
        voiceName: 'kore',
      }).automaticContinuation,
    ).toBe(false);
  });

  it('leaves other Gemini models uncapped', () => {
    expect(
      buildGeminiTtsConfig({ model: 'gpro', text: 'Hola.', voiceName: 'kore' }),
    ).not.toHaveProperty('maxOutputTokens');
  });
});
