import type { ReportingClient } from './supabase/reporting-client.mts';

export const INTERNAL_USER_EMAILS = [
  'gianpa@gmail.com',
  'alex.kostinskyi@gmail.com',
] as const;

export async function getInternalUserIds(
  supabase: ReportingClient,
): Promise<string[]> {
  const { data, error } = await supabase
    .from('profiles')
    .select('id')
    .in('username', [...INTERNAL_USER_EMAILS]);
  if (error) throw error;
  return ((data ?? []) as { id: string }[]).map((row) => row.id);
}
