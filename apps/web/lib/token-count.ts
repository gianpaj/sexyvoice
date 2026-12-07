// No tokenizer is bundled, so approximate tokens from characters. ~4 chars per
// token is the conventional rough heuristic for English-like text.
export const GEMINI_CHARS_PER_TOKEN = 4;

/** Rough token-count estimate from character length (no tokenizer available). */
export const estimateTokenCount = (text: string) =>
  Math.ceil(text.length / GEMINI_CHARS_PER_TOKEN);
