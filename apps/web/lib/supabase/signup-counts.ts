import type { createAdminClient } from './admin';

export function utcMonthKey(timestamp: string) {
  return new Date(timestamp).toISOString().slice(0, 7);
}

export async function getSignupCounts(
  supabase: ReturnType<typeof createAdminClient>,
  options: Database['public']['Functions']['get_monthly_signups']['Args'] = {},
) {
  const { data, error } = await supabase.rpc('get_monthly_signups', options);
  if (error) throw error;

  const monthly = new Map<string, number>();
  let count = 0;
  for (const { signup_month, signups } of data) {
    monthly.set(utcMonthKey(signup_month), signups);
    count += signups;
  }
  return { count, monthly };
}
