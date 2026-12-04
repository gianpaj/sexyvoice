# Agent Note: Chat-first conversations

Status: proposed — Inworld calls and chat are implemented. Thread browsing and standalone memory writes are follow-ups.

## Problem

The call entry flow requires a microphone and a live voice session before a
user can converse. Users need a familiar mobile chat with streamed replies,
an explicit call button, and credit charges that match the selected mode.
Connection failures must not lose accepted messages or charge them twice.

## Proposal

Open a saved character conversation as chat. Next.js streams text with TanStack
AI and adapted shadcn AI Elements visual patterns. Starting a call creates a LiveKit
session; Python seeds it from the owned conversation and appends committed
call turns. Chat and calls share history and the credit wallet.

Only one generation or call runs per user. Chat reserves bounded credits and
settles once from authoritative token usage. The agreed rate version is
`grok420-chat-v2`: 75 / 12 / 150 credits per 1,000 uncached input / cached input /
output tokens. Free and paid users consume credits at the same rate. Calls
retain minute metering. Browser mute also gates Python audio input. Text mode
has no voice session. Resume the accepted reply after disconnect without
automatically regenerating. Keep saved-message recovery for producer failure.

The [plan](../../../../plans/2026-11-16-chat-first-conversations-and-calls.md)
owns the cross-repository contract, proposed failure policy, component and SDK
sources, calculations, trial-cost estimates, readiness gates, and network test
matrix. Start with the approved thread/message migration and pgTAP suite in
Sexyvoice; add TanStack adapters, durable delivery, and pricing transactions in
the following slice. Keep existing Vercel SDK features independent.

The [context source review](../../../../plans/2026-11-16-conversation-context-and-stream-recovery.md)
records the supplied Vercel/TanStack designs and inspected implementations.
Track stable threads and individual messages for text and voice. The thread
menu can follow later. Show `Thinking…` until visible answer text arrives.

Both modes use the existing Supabase long-term memory and saved preference.
The proposed Python backend interface keeps preload, retrieval, extraction,
and verification in one implementation. Persist incremental extraction work,
serialize writes per user, and prevent queued work from recreating deleted
memories. Starting a thread does not reset shared or character memories.

### Pilot runtime

The first Inworld TTS pilot uses SexyCall's Python LiveKit worker for calls,
including typed turns during a call. Next.js retains standalone TanStack AI chat.
Both modes share Supabase conversation history and admission. Reusing Python
keeps the existing voice metering, limits, memory writes, and incident tooling.

The [runtime comparison](../../../../plans/2026-11-23-sexycall-inworld-chat-assessment.md#side-by-side-decision)
records the alternatives and the first-pilot acceptance check. The JS worker
provides browser and thread-integration evidence for that check.

SexyVoice owns the [shared contracts](../../../../packages/voice-chat/contracts/README.md).
SexyCall tests a pinned dispatch schema and generates its RPC types from the
migrated database. The Postgres tests cover shared history and admission.

Users can call a public Inworld character, and paid users an owned one, from
its card on `/dashboard/call`. The tap unlocks LiveKit audio before navigation.
A one-use browser handoff dials the new thread after navigation. Opening a saved
URL shows the conversation in the Call layout, with a phone button. The
character details panel also opens Chat. When an established call ends, the
Call summary offers Call again, Chat, and Back to characters. Call again waits
for the worker to finish saving the call, then starts a new thread with the
same character, language, and scene. Chat opens the finished thread and
retains the TanStack history and stream recovery, Streamdown formatting, and
recording downloads. Both call buttons send the thread ID in versioned
dispatch metadata to the shared SexyCall worker.

The keyboard button opens the full thread and composer and mutes the caller.
With a worker that supports sending with the mic on, editing the draft mutes
the mic until two seconds after the last edit or until the draft clears.
The composer mic toggle preserves the draft and keyboard focus. Manual mute
stays in effect. Older workers require a muted mic to send. The character's
replies play aloud. The top-right phone button closes the composer and
restores the mic if muting was automatic. Grok Realtime keeps its voice controls.

For workers that advertise typed-turn acknowledgments, the composer keeps
the draft until the worker saves the turn and queues the spoken reply.
An unchanged retry reuses the turn ID. After reconnect, the browser checks
thread history for that ID to recover a lost acknowledgment. LiveKit
continues to own in-call generation and playback, so the call's existing
billing and interruption rules cover both input methods.

Python continues to write the legacy call transcript for existing operational
tooling, while shared message rows supply the thread. Next.js chat records
token usage with the reply run. Standalone chat reserves wallet credits on
admission and settles from Grok's final token counts. A missing count releases
the hold, including after an expired run. The existing usage dashboard shows
text-chat credits and tokens, and cost reporting labels model spend as an
estimate. The worker budgets serialized UTF-8 input plus framing at the
uncached rate, keeps the instructions and newest user turn, and trims older
turns or reduces the reply cap as needed. Settlement caps charges at the
hold if the provider reports usage beyond it. Apply the usage enum and
billing migrations before exposing this route. To change prices, insert a new version with its effective time in
`public.voice_chat_rates` through a migration. Keep published rows so in-flight
and historical receipts retain their rate.

The local Playwright test verifies Inworld playback, auto-mute, recall of a
pre-call message, independent microphone control, and persistence after reload
in Chromium and Firefox at a 390px viewport.
Linux WebKit times out before the caller completes the LiveKit
connection in both desktop and mobile profiles. The desktop retry also times
out after granting microphone permission. Physical Safari and longer paid test
calls remain unverified. All three cross-repo contract tests pass on the
branch's migrations in a disposable local Supabase project.

## Alternatives considered

- [In-call interleaving first](../../rejected/feature/2026-11-16-in-call-text-and-microphone-mute.md)
  does not provide the user's selected chat entry flow or token-based pricing.
- An always-connected LiveKit chat opens the voice infrastructure before the
  user asks for a call and complicates microphone and billing boundaries.
- Independent histories for the two modes lose the conversation at call start
  and hangup. A shared durable conversation keeps the transition understandable.
- Snapshot-only recovery cannot resume an active reply as requested. TanStack's
  per-run durable log retains produced chunks across processes; saved history
  remains available after log retention expires. A dead provider request still
  requires reconciliation and explicit Retry.
- A growing JSON transcript lacks message identity, independent corrections,
  and efficient pagination. Keep parts as JSONB within individual message rows.
- Vercel AI SDK with the reviewed `resumable-stream` integration keeps an
  existing dependency but relies on a process-local producer buffer. The user
  selected TanStack for the new chat path and durable delivery. Its adapters
  still need ownership, billing, Python integration, and conformance tests.
- Porting memory extraction to TypeScript duplicates verification and correction
  rules. A shared Python interface keeps those rules in one place.
- Keeping 50 / 10 / 100 leaves a higher Grok cost per spent signup credit.
  Using 75 / 15 / 150 passes on less of the provider's cache discount.
  Using 100 / 20 / 200 buys fewer trial replies. At 75 / 12 / 150, each token
  class has the same provider cost per credit before rounding.

## Acceptance criteria

A mobile user can stream chat without microphone access, recover an accepted
reply after a network drop with one charge, start a call with the same context,
mute without forwarding new STT frames, and continue texting after hangup.
Stable threads contain both text and voice turns. The active reply resumes
without duplicate text or another charge. Thinking state survives reload.
Enabled memory reads and writes apply to both modes. Tests exercise the real
Next.js/Python handoff, replay, memory work, and database settlement boundaries.

## Risks

A maximum reservation must not strand a smaller affordable balance. The trial
cost estimate covers metered tokens; refunded or unreported provider attempts
can add spend. Server termination can leave incomplete usage; reconcile expired
reservations without fabricating charges. Call finalization and seeded-history
filtering must prevent duplicated messages and duplicate memory extraction.
Mobile media permissions and background audio need device verification beyond
emulation. The memory interface and selected shared durability backend need
deployment verification. Memory extraction/check calls and embeddings add
cost beyond the metered chat-token estimate. New threads retain enabled
long-term memory; forgetting remains a separate user action.

### Hosted deployment

Every account can use the Python Inworld call and Next.js text chat with a
public Inworld character, so free accounts can try chat with their signup
credits. Custom characters need a paid account. See [deployment order](../../../../docs/devops.md#python-calls-and-nextjs-chat).

A public character's Inworld voice is a public `voices` row whose `name` is
the provider voice ID, like the public Grok voices, so custom characters can
use it too. Pointing public characters
at the owner's saved `audio_references` clone lost: the web app and SexyCall
resolve saved voices only for the caller who owns them, and widening that
check for public characters would make it harder to keep one account's clone
away from others.

Chat status treats a Python call as stale when its metering timestamp is
over five minutes old or the call started over six hours ago, matching the
worker's cleanup. SexyCall writes a metering timestamp when it creates the
billing row, so an abandoned call can expire before the first spoken reply.
Admission retires stale rows under the account's existing transaction lock.
