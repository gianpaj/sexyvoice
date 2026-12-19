# Agent Note: Gemini provider usage

Status: proposed — Code prepared; human database validation remains pending

## Problem

Gemini supplier usage must survive blocked responses, absent audio rows, and
storage failures without inflating customer operation counts or credits.

## Proposal

Record each SDK attempt separately from customer usage in `usage_events`.
Provider attempts own numeric token counts and estimated supplier costs;
customer events own credits. Correlate them with `request_id`. Schedule route
inserts in Next.js `after()` so telemetry does not delay generation.

Unknown counts, unavailable SDK HTTP status, and unpriced costs stay NULL.
Exclude HTTP 400 and 500 at the owner's request. Preserve zero and partial
counts; zero-token telemetry does not waive customer credits. Cancellation is
independent of provider outcome. Estimates do not establish invoice charges.

## Alternatives considered

- Audio-file metadata alone loses usage when audio is absent or deleted.
- Copying supplier cost onto customer events counts the same cost twice.
- Synchronous route inserts delay generation for observational data.

## Acceptance criteria

Customer reports, Telegram statistics, dispute evidence, and credit audits
exclude provider attempts. Internal API spend retains provider-only groups.
The shared call contract keeps xAI IDs in `call_sessions.metadata`; Gemini
counts, event kinds, costs, and request IDs remain in `usage_events`.

## Risks

Database validation requires human-applied migrations. Retention queries keep
counting any usage event as account activity. The author must decide whether
failed-provider-attempt-only profiles should remain exempt from cleanup.
