'use client';

import { HeaderStatic } from '@/components/header-static';
import { useSearchParam } from '@/hooks/use-search-param';
import { getSignupRedirect } from '@/lib/auth/signup-redirect';

/** Keeps a supported `redirect_to` on the login and signup links. */
export function AuthHeader() {
  return (
    <HeaderStatic
      authRedirectTo={getSignupRedirect(useSearchParam('redirect_to'))}
    />
  );
}
