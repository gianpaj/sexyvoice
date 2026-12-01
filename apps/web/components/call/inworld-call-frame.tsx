'use client';

import { type ReactNode, useLayoutEffect, useRef } from 'react';

import { cn } from '@/lib/utils';

export function InworldCallFrame({
  children,
  className,
  testId,
}: {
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
        'relative mx-auto flex h-[calc(100dvh-7rem)] max-h-(--inworld-call-viewport) min-h-0 w-full max-w-md flex-col overflow-hidden rounded-3xl bg-[#060b22] text-slate-100',
        className,
      )}
      data-testid={testId}
      ref={callView}
    >
      {children}
    </section>
  );
}
