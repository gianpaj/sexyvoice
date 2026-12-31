import type { ReportingClient } from './reporting-client.mts';

export async function getSignupCounts(
  supabase: ReportingClient,
  options: Database['public']['Functions']['get_monthly_signups']['Args'] = {},
) {
  const { data, error } = await supabase.rpc('get_monthly_signups', options, {
    get: true,
  });
  if (error) throw error;

  const monthly = new Map<string, number>();
  let count = 0;
  for (const { signup_month, signups } of data) {
    monthly.set(signup_month.slice(0, 7), signups);
    count += signups;
  }
  return { count, monthly };
}
