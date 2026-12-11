# LiveKit call dispatch

SexyVoice owns the versioned JSON in `RoomAgentDispatch.metadata`. The browser
gets a room grant. SexyCall verifies the shape, expiry, room, and caller before
accepting a linked call. The optional saved voice is a database reference UUID.
Resolve it within the authenticated user's Inworld references.

Generate the schema from the repository root:

```sh
node packages/voice-chat/export-dispatch-schema.mts > packages/voice-chat/contracts/dispatch-v1.schema.json
```

Versioned releases are immutable. Copy the schema and fixtures from the same
SexyVoice commit into SexyCall's `src/contracts/` and run both contract suites.
Record the source commit with the copies. For a breaking change, add a new
version and deploy a reader for it before selecting it in the producer.

## Thread history and admission

The [Postgres context RPC](../../../apps/web/supabase/migrations/20261123180000_read_conversation_context.sql)
reads the latest 32 committed message rows, budgets 12,000 Unicode characters,
and returns visible turns in order. A linked Python call can append committed
turns against the same thread using its live billing row and room.
Generate client RPC types from the migrated local database.

The [admission migration](../../../apps/web/supabase/migrations/20261123190000_share_conversation_admission.sql)
takes the per-account lock for both conversation leases and `call_sessions`
writes that start a call. Legacy Python calls participate through their normal
session insert. An active Python call keeps admission until its billing
row leaves `active`. Existing Python call startup handles stale-session
cleanup.

Deploy SexyCall's admission conflict handler first. Then apply both migrations
before deploying the Next.js and LiveKit JS consumers that use the new RPCs.
Enable linked calls after both steps. The cross-repository
test in SexyCall exercises the TypeScript dispatch builder and Python
adapters against the same local Supabase project. Browser verification
requires a named Python worker and runtime selection in the call page.

## Typed turns during a call

The Python worker registers `sv.voice-chat.send`. The caller sends
`{"id":"<client UUID>","text":"…"}` over LiveKit RPC. A worker that
advertises `sv.voice-chat.send-with-mic=1` accepts typed turns with audio
input on. The session handles both inputs with LiveKit's speech scheduling and
interruption rules. The worker saves the user turn and queues the spoken
reply before returning
`{"ok":true}`. Repeating the same ID and text in the same room confirms the
original turn without a second reply. The saved message ID is
`<room name>:typed:<client UUID>`, which the browser can look up after
reconnecting if the acknowledgment was lost.

The worker saves the typed turn before interrupting playback. It uses
`insert_voice_call_message_before` to put speech committed during that wait
before the typed turn. Follow the [migration order](../../../docs/devops.md#conversation-and-account-deletion-migration-order)
before deploying a worker that calls the function.

`append_voice_call_message` adds one to the call's `call_sessions.typed_turns`
when it saves a new user turn whose item ID starts with `typed:`. A replayed
save inserts nothing and counts nothing. The count stays on the billing row
when the thread or the account's conversations are deleted. See
[Inworld call typing stats](../../../scripts/README.md#inworld-call-typing-stats)
for the graph queries.

Browsers require a muted mic when the worker omits `send-with-mic`.
