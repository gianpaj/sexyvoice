# Agent Note: Disposable email credit reset on deny-list merge

Status: implemented — merging the deny-list PR resets credits live

## Problem

Disposable-email signups claim free credits. The weekly deny-list workflow
only previewed the reset, so someone had to run it locally after each merge.

## Decision

`reset-disposable-credits.yml` runs the live reset when a change to
`deny-domains.json` lands on `main`. It checks the committed list, not the
upstream clone, so it only uses domains a person approved by merging.

Signup already rejects every domain in the committed list. The users a reset
can catch are on domains added by this change, who signed up since the
previous list change. The window covers that span plus a day.

A failed reset fails the run, and GitHub emails the person who merged. Runs
queue instead of cancelling, so a cancel cannot split a balance update from
its audit row.

## Alternatives considered

- **A weekly scheduled live reset against the fresh upstream list.** It
  zeroes credits for domains nobody has reviewed yet. Those domains are
  almost the whole flagged set, because signup blocks the reviewed ones.
- **A weekly live reset with a cap on flagged users.** It stops a mass false
  positive but still acts on unreviewed domains.
- **A manual `workflow_dispatch` button.** It keeps the human step this
  change removes.

## Consequences

- Users on a newly listed domain who signed up before the previous list
  change keep their credits.
- A legitimate user on a listed domain can still lose free credits; paid
  users are skipped.
