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
input. Keep the split input constant while split mode is off.

## Alternatives considered

- Reuse empty arrays and objects in the effects. The production-mode probe
  still reached the update-depth limit while React had work pending.
- Skip the effect setters when the split state is empty. This passed the
  single-audio probe, but populated split state still triggered the error.

## Acceptance criteria

- Rapid style edits preserve every character in the mobile Generate fixture.
- Split generation after a style edit sends the new style for each segment.

## Risks

The browser probe uses Linux Chromium with mobile emulation. The Android
keyboard and production dashboard were outside the fixture.
