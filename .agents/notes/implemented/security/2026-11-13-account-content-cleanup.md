# Account content cleanup

Account deletion erases conversation history and feedback, clears stored call
transcripts, and revokes API keys. The login,
profile, credit balance and internal cost history remain intact.

## Decisions

- Erase owned threads under the per-user chat and call admission lock.
  Messages, resumable reply receipts, and call leases cascade. Linked
  call sessions keep their billing fields and lose the thread link.
- Ask the user to retry erasure while a live chat reservation is pending.
  The producer keeps its run and lease until it settles. Erasure reconciles
  expired runs under the same lock so it can proceed without the reaper.
- Block new conversations for ten minutes after each erasure. The server-only
  deadline outlasts the current chat run, call lease and dispatch token.
  In-flight writers still require their deleted lease and thread. A fresh
  conversation can start after the deadline.

- Clear only `call_sessions.transcript`. Keep duration, model, timestamps and
  credit fields because `resolveUsageCost` uses them to estimate provider spend.
- Erase all owned feedback after the conversation erasure records its deadline.
  Feedback submissions take the same lock and check the deadline before writing.
- Retain `usage_events`. It stores recorded dollar amounts and provider-cost
  metadata, and database triggers enforce an append-only audit history.
- Revoke keys through the shared `revokeApiKeys` query. The dashboard's Delete
  key action uses the same behavior. API authentication requires `is_active`.
- Keep API-key rows as audit references. Their foreign key uses
  `ON DELETE SET NULL`, which would update immutable usage rows during physical
  key deletion.
- Stop successful deletion and sign-out if transcript cleanup or revocation
  fails. Keep the existing billing reservation cleanup in `finally`.
- Retain transcript-derived analysis and aggregate reports as internal analytics,
  including topics, requests and summaries.
- Keep `call_sessions.typed_turns` and `typed_turns_version`. Usage stats
  count calls with and without typing over time, including deleted accounts.
  See [typed call turn counts](../reporting/2026-12-11-typed-call-turn-counts.md).
- Record `erased_at` with each erasure. A call that started at or before it
  cannot write its content back, however long it runs. A trigger keeps that
  call's transcript empty while its billing updates still land, and the
  memory processor calls `call_session_erased` before each extraction and
  write of the call's queued save. Account deletion also cancels the user's
  queued saves. Memory writes are also rejected until the deadline, which
  catches a save racing the erasure itself.

## Rejected options

Rejecting the late write only covered the ten-minute deadline: a call still
running at deletion saved its transcript within seconds and its memories when
it ended. Rejecting every memory write after an erasure would stop accounts
that erased only their content from building new memories. Raising on the
transcript update would also drop the call's final billing update.

Relying on the Auth foreign key would leave history because account deletion
retains the login. Deleting rows without recording the erasure would let
a delayed call or chat recreate a thread.

Deleting usage events or call sessions loses recorded or estimated provider
costs. Physically deleting referenced API-key rows requires changing the audit
schema; revocation disables credentials through the existing access mechanism.

## Verification

Account-deletion tests cover user scoping, unchanged billing fields, revoked
keys, cleanup failures and retained usage records. API-key route tests cover
the shared revocation query's single-key caller.

Database tests cover cascades, retained call charges, stale chat and call
writers, and starting fresh once the erasure lock expires.
