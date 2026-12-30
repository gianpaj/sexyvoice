import type { SupabaseClient } from '@supabase/supabase-js';

export const getVerifiedClaims = async (supabase: SupabaseClient<Database>) => {
  const { data, error } = await supabase.auth.getClaims();

  if (error) {
    return null;
  }

  return data?.claims ?? null;
};

// An issued token can outlive account closure. Check before creating stored audio.
export async function getGenerationClaims(supabase: SupabaseClient<Database>) {
  const claims = await getVerifiedClaims(supabase);
  if (!claims?.sub) return null;

  // biome-ignore lint/plugin/use-verified-claims: Closure revokes the session and marks the live Auth account.
  const { data, error } = await supabase.auth.getUser();
  if (
    error ||
    data.user?.id !== claims.sub ||
    data.user.app_metadata?.account_deleted
  ) {
    return null;
  }
  return claims;
}
