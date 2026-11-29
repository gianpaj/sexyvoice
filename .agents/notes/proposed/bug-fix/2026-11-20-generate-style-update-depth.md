# Agent Note: Generate style update depth

Status: proposed — verified locally and awaiting release

## Problem

Rapid editing of the Gemini style field can drop characters and throw React
error 185. The split-audio effects schedule state updates during each edit.
React can hit its update-depth limit while those updates are pending.

## Proposal

Use the voice name, transcript, and generation context to identify the
current split input. Clear split results during the render that changes this
input. Accept an asynchronously computed storage key only for the matching
input. Keep the split input constant while split mode is off. Let
an in-flight split request settle and refresh the credit balance, then ignore
its result if the split input changed. Stop the batch before the next request.

## Alternatives considered

- Reuse empty arrays and objects in the effects. The production-mode probe
  still reached the update-depth limit while React had work pending.
- Skip the effect setters when the split state is empty. This passed the
  single-audio probe, but populated split state still triggered the error.
- Abort the in-flight request when the style changes. An aborted request cannot
  confirm credit settlement, so let it finish before discarding stale audio.

## Acceptance criteria

- Rapid style edits preserve every character in the mobile Generate fixture.
- Split generation after a style edit sends the new style for each segment.
- A style edit during generation or retry leaves the new segments pending
  when the old response arrives. The next Generate click uses the new style.

## Verification

- `pnpm fixall` and `pnpm type-check`.
- Vitest coverage in `use-split-segments.test.tsx` and `audio-generator.test.tsx`
  checks render-time invalidation, late storage keys, and late audio responses.
- A local production build of Generate with a Spanish mobile fixture checks
  rapid edits and the style sent by each mocked segment request.

## Risks

The browser probe uses Linux Chromium with mobile emulation. The Android
keyboard and production dashboard were outside the fixture.
