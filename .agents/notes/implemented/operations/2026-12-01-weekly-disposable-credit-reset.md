# Agent Note: Weekly disposable email credit reset in CI

Status: implemented — the weekly deny-list workflow resets credits live

## Problem

Disposable-email signups claim free credits. The weekly deny-list workflow
only previewed the reset, so someone had to run the reset locally each week.
A skipped week left flagged users with their credits.

## Decision

The scheduled `sync-deny-domains.yml` run resets credits on production with
no human review, covering the last 8 days. The window overlaps the previous
run because scheduled runs start hours late, and rerunning a user is a no-op.
Users who ever paid are skipped. Logs and the PR body show domains only,
because the repository is public.

A failed reset fails the run after the deny-list PR opens. GitHub emails the
user who last changed the cron line.

## Alternatives considered

- **Reset when the deny-list PR merges**, using the merge as approval. The PR
  opens only when the upstream list changes, so quiet weeks would skip the
  reset.
- **A manual `workflow_dispatch` button.** It keeps the weekly human step this
  change removes.
- **A Telegram alert on failure.** It needs a new secret and a notify step;
  GitHub's failed-run email reaches the owner without either.

## Consequences

- A legitimate user on a broad amieiro domain can lose free credits unseen.
  Paid users are protected.
- Failure emails follow whoever last edits the cron line.
- A run GitHub skips leaves a gap; the next window covers one extra day.
