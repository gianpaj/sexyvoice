// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';

import { InworldCallFrame } from '@/components/call/inworld-call-frame';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('keeps the call frame between the dashboard header and keyboard as the page scrolls and pans', () => {
  const visualViewport = Object.assign(new EventTarget(), {
    height: 760,
    offsetTop: 0,
  });
  vi.stubGlobal('visualViewport', visualViewport);
  let frameLayoutTop = 80;
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: HTMLElement) {
      return this.id === 'dashboard-mobile-header'
        ? new DOMRect(0, 0, 390, 48)
        : new DOMRect(
            0,
            frameLayoutTop + (Number.parseFloat(this.style.top) || 0),
            390,
            500,
          );
    },
  );

  const { unmount } = render(
    <>
      <div id="dashboard-mobile-header" />
      <InworldCallFrame testId="call-frame">Call</InworldCallFrame>
    </>,
  );
  const frame = screen.getByTestId('call-frame');

  frameLayoutTop = 5;
  visualViewport.height = 380;
  visualViewport.dispatchEvent(new Event('resize'));
  expect(frame.style.top).toBe('43px');
  expect(frame.style.getPropertyValue('--inworld-call-viewport')).toBe('332px');

  frameLayoutTop = -15;
  window.dispatchEvent(new Event('scroll'));
  expect(frame.style.top).toBe('63px');

  visualViewport.offsetTop = 80;
  visualViewport.dispatchEvent(new Event('scroll'));
  expect(frame.style.top).toBe('95px');
  expect(frame.style.getPropertyValue('--inworld-call-viewport')).toBe('380px');

  unmount();
  expect(frame.style.top).toBe('');
  expect(frame.style.getPropertyValue('--inworld-call-viewport')).toBe('');
});
