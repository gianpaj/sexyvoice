'use client';

import { useLayoutEffect } from 'react';

export function useActiveCall(active: boolean) {
  useLayoutEffect(() => {
    if (!active) return;

    const body = document.body;
    body.setAttribute('data-active-call', '');
    return () => body.removeAttribute('data-active-call');
  }, [active]);
}
