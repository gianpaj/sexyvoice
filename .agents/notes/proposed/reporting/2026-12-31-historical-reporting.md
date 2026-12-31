# Agent Note: Historical signup and audio counts

Status: proposed — the reports and retention jobs need a shared counting rule

## Problem

Profile cleanup keeps Auth logins. Audio cleanup can permanently remove
generation records. Both actions change totals for months that have ended.

## Proposal

Count Auth signups plus the pruning archive. Count retained audio, including
hidden files, plus anonymous totals saved as part of hard deletion. Recover
older missing generations once with an owner-run script before the first
archived deletion. Recovered rows mark completion. Use the same sources for
daily stats and Wrapped exports.

## Alternatives considered

- Profiles can disappear and return with a different creation date.
- Usage events alone omit some files and include operations such as saved
  voice samples that never produce a file in History.
- Keeping every file row would retain text and identifiers just for reporting.
- A separate completion table and permanent recovery helpers add state for
  an operation that runs once. An empty recovery has nothing to count twice.

## Acceptance criteria

Cleanup and profile restoration leave closed periods unchanged. A retry
cannot count a file twice. Reports agree for the same audience and UTC dates.

## Risks

Some old generations left no usable evidence. Report coverage explicitly.
Once deletion totals contain no IDs, a fresh scan of unmatched events can
double count them. Follow the [rollout order](../../../../plans/2026-12-31-historical-reporting.md#rollout-and-checks).
