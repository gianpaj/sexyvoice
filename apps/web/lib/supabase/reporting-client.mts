import type { SupabaseClient } from '@supabase/supabase-js';

// Both the web app and the ESM export script use the same Supabase types.
export type ReportingClient = SupabaseClient<Database>;
