'use client';

import { useSyncExternalStore } from 'react';

const subscribe = () => () => undefined;

/**
 * Reads one query parameter on a prerendered page. It returns null while the
 * server HTML hydrates, then the URL value.
 *
 * `useSearchParams()` would make Next.js render the component on the client
 * behind a Suspense boundary, replacing the server HTML and wiping anything
 * typed before hydration.
 */
export function useSearchParam(name: string): string | null {
  return useSyncExternalStore(
    subscribe,
    () => new URLSearchParams(window.location.search).get(name),
    () => null,
  );
}
