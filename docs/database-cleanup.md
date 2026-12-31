# Supabase database cleanup

[Back up the data and schema](../README.md#database-operations) before applying the [migration](../apps/web/supabase/migrations/20261228121052_schedule_auth_cleanup.sql).
Verify the backup includes Auth data. Apply outside the Sunday jobs' hours.
The migration enables both jobs immediately. Each Sunday can remove up to 3,000 accounts.
Run the queries as the scheduling role, `postgres`.

On Sundays, pg_cron runs every five minutes during two UTC hours.
From 04:00 through 04:55 each run removes up to 2,000 rows per table.
Flows expire after 24 hours, idle sessions after 90 days, and cron logs after
14 days. Cleanup removes revoked refresh tokens and tokens older than 90 days.
For [refresh recovery](https://supabase.com/docs/guides/auth/sessions), it keeps
the active token's parent. It also follows [Supabase Auth's cleanup window](https://github.com/supabase/auth/blob/master/internal/models/cleanup.go#L49)
and keeps rotated session tokens for at least 24 hours for reuse detection.
Session deletion removes dependent tokens and MFA claims. Users with expired
tokens may need to sign in again.

From 05:00 through 05:55 each run permanently deletes up to 250 unused accounts.
Both signup and last sign-in must be over 90 days old, or the user must have
signed up over 90 days ago and never signed in. The job requires an intact
10,000-credit signup grant, no Stripe ID, no sessions and no activity or owned
content. It skips internal and banned accounts and missing or restored profiles.
Unlike [profile cleanup](../scripts/inactive-empty-user-profiles-retention.sql),
this removes the login.

## First run

Pause scheduled pruning while reviewing the first run. This leaves Auth state
cleanup enabled. A pause does not cancel a batch already running.

```sql
select cron.alter_job(jobid, active := false) from cron.job where jobname = 'prune-unused-users';
```

Save these results before cleanup. Repeat after deletion and after compaction.
Check the database size against the 500 MB target and monitor weekly for a growing backlog.

```sql
select pg_database_size(current_database()) as bytes,
       pg_size_pretty(pg_database_size(current_database())) as database_size;
select 'auth.users' as relation, count(*) from auth.users
union all select 'auth.identities', count(*) from auth.identities
union all select 'auth.flow_state', count(*) from auth.flow_state
union all select 'auth.refresh_tokens', count(*) from auth.refresh_tokens
union all select 'auth.sessions', count(*) from auth.sessions
union all select 'auth.mfa_amr_claims', count(*) from auth.mfa_amr_claims
union all select 'cron.job_run_details', count(*) from cron.job_run_details
union all select 'public.profiles', count(*) from public.profiles
union all select 'public.credits', count(*) from public.credits
union all select 'public.credit_transactions', count(*) from public.credit_transactions;

select jobname, schedule, active, status, start_time, return_message
from cron.job j left join lateral (
  select status, start_time, return_message from cron.job_run_details
  where jobid = j.jobid order by runid desc limit 1
) r on true where jobname in ('clean-auth-state', 'prune-unused-users');
```

Run `select maintenance.clean_auth_state();` with autocommit until the counts
stabilize. **Preview after cleanup.** Removing stale sessions, tokens and login
flows can make more accounts eligible. The preview reflects current data and
does not freeze the next batch.

```sql
select maintenance.prune_unused_users('--dry-run') as eligible;
select * from maintenance.unused_users order by id limit 250;
```

To drain a backlog manually, run `select maintenance.prune_unused_users('--apply');`
once per transaction until it returns zero. Locked rows wait for a later run.
Resume scheduled pruning after reviewing the candidates.

```sql
select cron.alter_job(jobid, active := true) from cron.job where jobname = 'prune-unused-users';
```

## One-time compaction

Use a quiet maintenance window. [VACUUM FULL](https://www.postgresql.org/docs/17/sql-vacuum.html)
needs space for a second copy and an exclusive lock on each table. Even a brief
lock blocks reads and writes, including sign-ins. Run one command at a time
outside a transaction, only for tables with substantial deletions. Check for
permission warnings on managed tables. Leave routine space reuse to autovacuum.

```sql
vacuum (full, analyze) auth.flow_state;
vacuum (full, analyze) auth.refresh_tokens;
vacuum (full, analyze) auth.mfa_amr_claims;
vacuum (full, analyze) auth.sessions;
vacuum (full, analyze) cron.job_run_details;
vacuum (full, analyze) auth.identities;
vacuum (full, analyze) auth.users;
vacuum (full, analyze) public.profiles;
vacuum (full, analyze) public.credits;
vacuum (full, analyze) public.credit_transactions;
```

## Audio history

The database owner performs this rollout once. **Pause hard deletion before
applying the archive migration.** Once the first batch adds anonymous totals,
there is no way to match those files to individual usage events.

1. Back up the database. Leave soft deletion and storage expiry running.
   Run the first statement as `postgres`, then confirm the second returns
   one inactive job with no running batch. Wait for any active batch to finish.

   ```sql
   select cron.alter_job(jobid, active := false)
   from cron.job where jobname = 'delete-old-free-user-audio-files';

   select j.jobid, j.active, j.command, r.status
   from cron.job j left join cron.job_run_details r
     on r.jobid = j.jobid and r.end_time is null
   where j.jobname = 'delete-old-free-user-audio-files';
   ```

2. [Apply the migrations](devops.md#conversation-and-account-deletion-migration-order)
   for Auth signups, audio totals and internal account protection before
   deploying the web app. The archive migration also pauses the job if audio files or
   usage events exist. It cannot stop a batch already in flight.
   Repeat the job check. Its command should call
   `maintenance.archive_expired_audio()` and the job should still be inactive.
3. Follow the [preview and recovery procedure](../scripts/README.md#recover-historical-audio-totals).
   Save the following results after recovery and again after the first cleanup.
   Use the same cutoff for both runs. Compare each group, including the
   number of files with a known duration or text length.

   ```sql
   select * from maintenance.audio_history()
   where day < date '2026-12-31' or day is null
   order by day, internal, cloned;
   ```

4. Resume the daily 03:47 UTC job after verifying recovery. Confirm it
   succeeds and that the totals above stay unchanged. If counts differ,
   pause the job and investigate before relying on the archive. Keep the
   archived rows intact. The restart below requires recovered rows. If the
   preview showed zero candidates, verify the empty result before resuming
   the job manually in Supabase Cron.

   ```sql
   select cron.alter_job(jobid, active := true)
   from cron.job where jobname = 'delete-old-free-user-audio-files'
     and exists (select from maintenance.audio_daily_totals where origin = 'recovered');
   ```

## Verify historical reports

Apply the monthly audio migration before deploying the report readers. It
keeps the existing archive and cron schedule. Do not repeat recovery.
After the first successful cleanup, compare the daily groups above with
the saved baseline. Exclude groups with `day is null` when comparing with
the monthly report below. For the same cutoff, the external count must match
the sum of both dated external groups. Repeat with `true` for all four groups.

```sql
select sum(files), sum(clones), sum(duration_count), sum(character_count)
from public.get_monthly_audio(false, p_before => date '2026-12-31');
```

The [Wrapped export](../scripts/README.md#export-wrapped-totals) uses the
same function. A date inside a pruned signup month cannot produce an exact
signup count. Save the export before that month is pruned.

## Historical signups

The daily report and Wrapped export count Auth signups plus the weekly rollup.
The [profile cleanup script](../scripts/inactive-empty-user-profiles-retention.sql)
keeps the login, so its original signup still counts. The query below includes
internal accounts. The daily report excludes them and stops at midnight UTC.

Run this before and after pruning. Totals should agree apart from concurrent
account activity. Each pruned account contributes one signup. The two activation
counts overlap. Use the combined signup total as the denominator for usage rates.

```sql
with cohorts as (
  select date_trunc('month', created_at at time zone 'UTC')::date as signup_month,
         coalesce(nullif(raw_app_meta_data ->> 'provider', ''), 'unknown') as provider,
         count(*) as signups, count(*) filter (where confirmed_at is null) as unconfirmed,
         count(*) filter (where last_sign_in_at is null) as never_signed_in
  from auth.users group by 1, 2
  union all
  select signup_month, provider, never_used_count, unconfirmed_count, never_signed_in_count
  from public.pruned_user_stats
)
select signup_month, provider, sum(signups) as signups,
       sum(unconfirmed) as unconfirmed, sum(never_signed_in) as never_signed_in
from cohorts group by 1, 2 order by 1, 2;
```
