/**
 * A per-language value, falling back from a regional code to its base
 * language, so `pt-PT` uses the `pt` prompt until it has its own. A blank
 * string counts as missing.
 */
export function localizedValue<T>(
  values: Partial<Record<string, T>> | null | undefined,
  language: string,
): T | undefined {
  const present = (value: T | undefined) =>
    typeof value === 'string' && !value.trim() ? undefined : value;
  return (
    present(values?.[language]) ?? present(values?.[language.split('-')[0]])
  );
}
