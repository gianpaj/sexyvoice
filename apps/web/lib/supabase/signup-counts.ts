import type { ReportingClient } from './reporting-client.mts';

export function utcMonthKey(timestamp: string) {
  return new Date(timestamp).toISOString().slice(0, 7);
}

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
    monthly.set(utcMonthKey(signup_month), signups);
    count += signups;
  }
  return { count, monthly };
}
