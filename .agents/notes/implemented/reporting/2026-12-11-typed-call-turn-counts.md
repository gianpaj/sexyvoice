# Agent Note: Typed call turn counts

Status: implemented — the database counts typed turns as it saves them.

## Problem

Usage stats need completed Inworld calls with and without typed messages, by
day and week. Typed messages live in `conversation_messages`, which account
deletion erases, and the old lk.chat path saved them best-effort. A missing
typed message cannot show that the caller did not type.

## Decision

`append_voice_call_message` adds one to `call_sessions.typed_turns` when it
inserts a new user turn whose item ID starts with `typed:`. A replay inserts
nothing, so it counts nothing, and the per-account advisory lock serializes
concurrent saves. The count commits with the message, before the worker
confirms the turn, so a crash loses nothing already counted.

New rows default to `typed_turns = 0` and `typed_turns_version = 1`. Older
rows stay NULL, meaning unknown. A backfill from saved messages writes only
positive counts and leaves the version NULL, so it reads as evidence of
typing, never as coverage. Python-call turns travel only by RPC.

## Alternatives considered

- Count `conversation_messages` at query time: erasure deletes the messages,
  and a missing row proves nothing.
- Count in the agent and write the total with transcript checkpoints and the
  final call update: needed a trigger against out-of-order writes and left a
  checkpoint-sized crash window.
- One text column such as `A3`: no smaller in Postgres, and every increment
  and query would parse it.

## Consequences

The count is of saved typed turns. A turn saved as the call closes, which the
browser then shows as failed, still counts. Counts survive thread and account
deletion by owner decision. [Stats queries](../../../../scripts/README.md#inworld-call-typing-stats).
