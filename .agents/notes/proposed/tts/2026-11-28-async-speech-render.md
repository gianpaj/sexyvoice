# Agent Note: Async speech render

Status: proposed — the preview validates the render and retry path before public jobs and billing.

## Problem

A briefing script exceeds the short speech endpoint's input cap. The caller
needs a single MP3 and a way to retrieve it after leaving the request.

## Proposal

Reserve one active render per test account in Supabase and dispatch its ID to
Inngest. Checkpoint each Gemini speech segment separately. Keep PCM in private
R2 and feed it to one Node.js MP3 encoder in script order. Store the transcript
with the job so a status lookup can return it with a signed download.

## Alternatives considered

- Vercel Workflows has durable steps. The repository already has an Inngest
  route and production configuration, so the preview uses that integration.
- The call-analysis cron handles batch submissions. Interactive jobs benefit
  from immediate dispatch and per-step retries.
- The audiobook CLI assembles local audio. Vercel invocations use different
  filesystems, so object storage holds the audio between steps.

## Acceptance criteria

- A four-minute script produces one playable MP3 after the submitter disconnects.
- A transient segment failure reuses completed segments.
- Only the owner can retrieve the script and a signed download.

## Risks

The preview needs an isolated database, a private test bucket, and Vercel
Preview registered with Inngest. The local workflow test uses synthetic PCM
to cover retry and assembly. Voice consistency and end-to-end timing require
a live preview run.
