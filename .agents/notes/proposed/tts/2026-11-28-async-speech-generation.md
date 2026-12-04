# Agent Note: Async speech generation

Status: proposed — the preview validates background generation and retries before public jobs and billing.

## Problem

A briefing script exceeds the short speech endpoint's input cap. The caller
needs a single MP3 and a way to retrieve it after leaving the request.

## Proposal

Allow one active speech generation job per test account in Supabase and dispatch its ID to
Inngest. Resolve the public voice against the shared TTS catalog and store
its provider model on the job. Reuse the same provider request helpers as
the dashboard and public API.

Checkpoint each speech segment separately. Normalize provider audio to
24 kHz mono PCM before writing it to private R2 and feed it to one Node.js
MP3 encoder in script order. Orpheus uses shorter segments because the
provider caps audio tokens. Store the transcript with the job so a status
lookup can return it with a signed download.

Set the Orpheus prediction deadline on Replicate when creating the prediction.
The worker's HTTP timeout also covers polling and the audio download. Replicate
can cancel on schedule even if the worker never receives a prediction ID.

## Alternatives considered

- Vercel Workflows has durable steps. The repository already has an Inngest
  route and production configuration, so the preview uses that integration.
- The call-analysis cron handles batch submissions. Interactive jobs benefit
  from immediate dispatch and per-step retries.
- A separate renderer for each provider could preserve their native audio
  formats between steps. Normalizing at the worker boundary lets job retries,
  storage, and MP3 assembly share one format while each synchronous surface
  retains its response format and billing.
- The audiobook CLI assembles local audio. Vercel invocations use different
  filesystems, so object storage holds the audio between steps.

## Acceptance criteria

- A four-minute script produces one playable MP3 after the submitter disconnects
  for Gemini, Grok, and Orpheus.
- A transient segment failure reuses completed segments.
- Only the owner can retrieve the script and a signed download.

## Risks

The preview needs an isolated database, a private test bucket, and Vercel
Preview registered with Inngest. Unit tests cover provider request shapes
and the worker uses synthetic audio to cover retry and assembly. Voice
consistency and end-to-end timing require a live Preview run.
