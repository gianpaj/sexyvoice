import type { createAdminClient } from './admin';

export async function getSignupCounts(
  supabase: ReturnType<typeof createAdminClient>,
  options: Database['public']['Functions']['get_monthly_signups']['Args'] = {},
) {
  const { data, error } = await supabase.rpc('get_monthly_signups', options);
  if (error) throw error;

  const monthly = new Map<string, number>();
  let count = 0;
  for (const { signup_month, signups } of data) {
    monthly.set(signup_month.slice(0, 7), signups);
    count += signups;
  }
  return { count, monthly };
}
