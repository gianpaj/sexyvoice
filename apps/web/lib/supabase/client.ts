import { createBrowserClient } from '@supabase/ssr';
import type { SupabaseClient } from '@supabase/supabase-js';

import { setCookie } from '@/lib/cookies';
import { initPostHog } from '@/lib/posthog-browser';
import { ATTRIBUTION_COOKIE } from '@/lib/signup-attribution';

export type TypedSupabaseClient = SupabaseClient<Database>;

let client: TypedSupabaseClient | undefined;

export function getSupabaseBrowserClient() {
  if (client) {
    return client;
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_URL) {
    throw new Error('Missing env.NEXT_PUBLIC_SUPABASE_URL');
  }
  if (!process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY) {
    throw new Error('Missing env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY');
  }
  client = createBrowserClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL,
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      // TanStack Query owns retries for dashboard reads.
      db: { retry: false },
    },
  );
  client.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT') {
      void setCookie(ATTRIBUTION_COOKIE, '', { expires: new Date(0) });
      void initPostHog().then((posthog) => posthog?.reset(true));
    }
  });
  return client;
}

function useSupabaseBrowser() {
  return getSupabaseBrowserClient();
}

export default useSupabaseBrowser;
