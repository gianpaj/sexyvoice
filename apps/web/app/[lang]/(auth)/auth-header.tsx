'use client';

import { HeaderStatic } from '@/components/header-static';
import { useSearchParam } from '@/hooks/use-search-param';
import { getCloneDemoRedirect } from '@/lib/clone/demo-redirect';

/** Keeps a clone demo `redirect_to` on the login and signup links. */
export function AuthHeader() {
  return (
    <HeaderStatic
      authRedirectTo={getCloneDemoRedirect(useSearchParam('redirect_to'))}
    />
  );
}
