# Keep signup and audio totals after cleanup

In December 2027, we should be able to reproduce the year's signups, generated
files, cloned files, known audio duration and character counts after cleanup.
The daily report and Wrapped should agree for the same dates and audience.
Keep the existing file expiry, account deletion and billing rules.

## What we can recover

At midnight UTC on December 31, 2026, the daily report's query counted
35,791 external profiles and 3,924 pruned signups, or **39,715**. Adding
the same archive to 42,583 external Auth accounts gives **46,507**.
The 6,792 missing profiles still have logins.
No profile restoration or signup backfill is needed.

The production check found 74,135 audio rows created before that cutoff,
including 42,019 marked deleted. This count excludes 129 rows that the
hard-delete job removed that morning. The 43,074 distinct usage source IDs without audio rows
are candidates only. A saved voice sample can have an ID even if saving fails.

The [public 2026 page](../apps/web/app/[lang]/wrapped/wrapped.client.tsx)
uses a fixed snapshot through December 15. It already recovers some expired
audio from usage events. The [development API](../apps/web/app/api/wrapped/platform/route.ts)
filters out soft-deleted files. Keep the published snapshot intact.

## Delivery

| PR  | What it delivers                                                             | When it can start | When it can merge                        |
| --- | ---------------------------------------------------------------------------- | ----------------- | ---------------------------------------- |
| 1   | Preserve signups, archive expired audio totals and prepare one-time recovery | Any time          | After the owner applies the migrations   |
| 2   | Give the daily report and the next Wrapped the same audio totals             | After PR 1        | After PR 1 and production reconciliation |

Tasks 1 through 3 share one branch and can run in parallel. Task 4 uses
the verified production totals.

## 1. Count each signup once

- Change the live side of `get_monthly_signups` to use `auth.users.created_at`.
  Add only `pruned_user_stats.never_used_count` in the same database snapshot.
  The other pruning counters overlap. Include unconfirmed and anonymized
  accounts. Restoring a profile adds nothing. Registering again adds one signup.
- Keep Auth access behind a narrowly scoped, server-only aggregate. Verify
  permissions as the service role. Give browser roles no access to Auth rows
  or the reporting function. Preserve the existing monthly API and exclusions.
- Use Auth creation dates for yesterday and the 14-day signup count too.
  Keep the recent conversion charts aligned using the original signup date
  for each cohort member. Keep user IDs server-side.
- The pruning archive stores months. Full years and closed months are exact.
  For a cutoff inside a pruned month, flag the unsupported partial month.
  Never allocate an entire archived month to its first day. Current daily
  reports and a December year-to-date snapshot precede pruning of that month.

## 2. Preserve audio totals at deletion

- Count each generated audio row once, including rows hidden from History.
  Keep the 30/90-day expiry rules. Extend the existing 45-day free-account
  cleanup to aggregate the rows it actually deletes via `DELETE … RETURNING`.
  Delete and add to the archive in one transaction. Failure rolls back both.
- Group by original UTC creation day, internal or external audience, and
  clone or other speech. Reuse the app's internal account and clone model
  definitions. Verify the scheduled job uses the same classifications as the
  report. Retain audio with no owner under the existing external count rule.
- Store counts, summed seconds, summed character lengths, maximum length and
  counts with known lengths and durations. Match the current text length
  convention, including emoji. Store no user or file IDs, text, URLs or keys.
  Enable RLS and restrict writes to maintenance. Keep the archive private.
- Read remaining rows and archived aggregates in a single statement. A reader
  sees a file on exactly one side of a cleanup transaction. Return grouped
  totals to the server so pagination cannot truncate the history.

## 3. Recover only missing generations

1. Prepare a read-only preview by UTC month and source type. Show matched
   files, files without events, event-only candidates, exclusions, duplicates
   and missing measurements. Include internal traffic as a separate group.
2. Match across the full history by audio ID before filtering by date.
   A surviving row wins, even when soft-deleted or missing a usage event.
   Deduplicate valid non-null IDs across sources. Investigate conflicting
   owners and repeated IDs. Exclude unresolved records and report their counts.
3. Accept event-only TTS, API speech and one-off clone generations after
   checking the producer and historical event format. Exclude saved voice
   samples, processing charges, failed attempts, calls and chat. Use the
   event time for recovered rows. Reject ambiguous legacy clone events.
4. Recover only measurements with matching units and meaning. Never substitute
   credits, reference duration or operation counts for generated output.
   Report known totals and coverage. Divide averages by measured files only.
5. Supply reviewed SQL for the owner to run once, separate from migrations.
   Save only grouped recovery totals, separate from ongoing deletion totals.
   Record completion in the same transaction. A rerun must leave totals unchanged.

## 4. Share the report and export

- Measure `maintenance.audio_history()` with production-sized data before
  using it in a request. Compare a grouped query with the per-file helper
  and verify that both produce identical totals. After every deployment has
  completed recovery, drop the preview and recovery function in a migration.

- Use inclusive UTC start and exclusive end dates. Preserve daily stats'
  internal exclusions and let Wrapped explicitly choose its audience. Compare
  like-for-like runs. Replace the daily planner estimate with the exact sum
  of retained, archived and recovered generations. Show incomplete history
  as a lower bound. Keep recent detail queries for model and user breakdowns.
- Use the same totals in the development Wrapped API and a repeatable,
  read-only export for the public snapshot. Generate year-to-date and monthly
  values for an explicit cutoff. Keep the public page static and the API
  disabled in production. Leave revenue, calls and paid-user rules alone.
- Compare against the published January 1 through December 15, 2026 snapshot.
  Explain differences by audience, source coverage and date. Do not force a
  match. Voice rankings and distinct voices need separate evidence. Label
  their coverage if incomplete. Never add monthly distinct counts together.

## Rollout and checks

- Test locally with pgTAP and Vitest. Cover missing and restored profiles,
  pruning, duplicate events, saved samples, missing durations, UTC boundaries,
  soft deletion, paid accounts, a failed archive write and a repeated cleanup.
  Run repository formatting, type checks, web tests and local database tests.
- Follow the [archive rollout](../docs/database-cleanup.md#audio-history)
  before the first archived deletion. Otherwise a file can also qualify as
  an unmatched historical event.
- Reconcile against a fixed cutoff before and after the first cleanup.
  The drop in retained files must equal the archive increase in each group.
  Check that monthly totals sum to the year and both reports agree for
  identical filters. Repeat for January 1 through December 15, 2027 with
  fixtures spanning the retention windows.
- If validation fails, keep the old readers, preserve the archive and fix the
  discrepancy before switching reports. Never resume unarchived deletion.
  Update the [cleanup runbook](../docs/database-cleanup.md), architecture,
  daily stats documentation and snapshot export instructions with the changes.
