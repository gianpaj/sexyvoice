# Agent Note: Call analysis batch refusals

Status: proposed — verified locally and awaiting release

## Problem

The drain retries xAI batch refusals up to the three-attempt limit. Two
Sentry alerts covered three distinct sessions with the same refusal. Six
other alerts came from empty transcripts. [Sentry DK](https://sexyvoiceai.sentry.io/issues/161739098/)

## Proposal

When xAI returns a recognized refusal, mark the session as `failed` and set
`last_error` to `Provider declined transcript analysis`. The scripts use that
reason to skip the session by default. Count refusals and empty transcripts
in the drain log.

A drain records a batch failure only while the row is submitted to that
batch. The backfill marks an existing queue row `completed` after it saves
the analysis.

## Alternatives considered

- Require structured output on batch requests. xAI returned the refusal as
  a batch error, before the drain could parse an analysis. [xAI structured output](https://docs.x.ai/developers/model-capabilities/text/structured-outputs)
- Set `attempts` to three on refusal. That would overcount submissions for
  sessions that xAI refused earlier.

## Acceptance criteria

- The drain marks recognized refusals and empty transcripts as `failed` and
  counts them in its log. It sends a Sentry warning for other failures that
  stop automatic retries.
- Analysis scripts skip recognized batch refusals by default.
- A stale drain cannot overwrite a completed backfill or count it as failed.

## Risks

The drain matches the full refusal sentence, with an optional opening
apology. Other messages follow the usual retry limit.
