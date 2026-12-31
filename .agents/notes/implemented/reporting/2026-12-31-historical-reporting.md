# Agent Note: Historical signup and audio counts

Status: implemented — daily stats and Wrapped share UTC totals

## Problem

Profile cleanup keeps Auth logins. Audio cleanup can permanently remove
generation records. Both actions change totals for months that have ended.

## Decision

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

## Consequences

The audio archive cannot reconstruct voice rankings or prove full coverage
of older generations. Reports show a lower bound. After the first archived
deletion, scanning unmatched events again could count a file twice.
Follow the [archive rollout](../../../../docs/database-cleanup.md#audio-history).
