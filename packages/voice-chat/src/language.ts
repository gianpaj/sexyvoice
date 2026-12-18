/**
 * A per-language value, falling back from a regional code to its base
 * language, so `pt-PT` uses the `pt` prompt until it has its own.
 */
export function localizedValue<T>(
  values: Partial<Record<string, T>> | null | undefined,
  language: string,
): T | undefined {
  return values?.[language] ?? values?.[language.split('-')[0]];
}
