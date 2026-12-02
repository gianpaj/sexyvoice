'use client';

import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

export function InworldCallFrame({
  callActive,
  children,
  className,
  testId,
}: {
  callActive?: boolean;
  children: ReactNode;
  className?: string;
  testId: string;
}) {
  const callView = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const view = callView.current;
    const viewport = window.visualViewport;
    if (!(view && viewport)) return;
    const dashboardHeader = document.getElementById('dashboard-mobile-header');
    let offset = 0;
    const fitAboveKeyboard = () => {
      // Focusing the composer can scroll or pan the call behind the mobile header.
      const layoutTop = view.getBoundingClientRect().top - offset;
      const visibleTop = Math.max(
        viewport.offsetTop,
        dashboardHeader?.getBoundingClientRect().bottom ?? 0,
      );
      const top = Math.max(visibleTop, layoutTop);
      offset = top - layoutTop;
      view.style.top = `${offset}px`;
      const height = Math.max(0, viewport.height + viewport.offsetTop - top);
      view.style.setProperty('--inworld-call-viewport', `${height}px`);
    };
    fitAboveKeyboard();
    viewport.addEventListener('resize', fitAboveKeyboard);
    viewport.addEventListener('scroll', fitAboveKeyboard);
    window.addEventListener('scroll', fitAboveKeyboard, { passive: true });
    return () => {
      viewport.removeEventListener('resize', fitAboveKeyboard);
      viewport.removeEventListener('scroll', fitAboveKeyboard);
      window.removeEventListener('scroll', fitAboveKeyboard);
      view.style.removeProperty('--inworld-call-viewport');
      view.style.removeProperty('top');
    };
  }, []);
  return (
    <section
      className={cn(
        'relative mx-auto flex h-[var(--inworld-call-viewport,calc(100dvh-3rem))] min-h-0 w-full flex-col overflow-hidden bg-inworld-call text-slate-100 lg:h-[calc(100dvh-7rem)] lg:max-h-(--inworld-call-viewport) lg:max-w-md lg:rounded-3xl',
        className,
      )}
      data-active-call={callActive ? '' : undefined}
      data-inworld-call-frame
      data-testid={testId}
      ref={callView}
    >
      {children}
    </section>
  );
}
