# Agent Note: Shared TTS generation

Status: implemented — both generation routes share provider orchestration

## Problem

Separate dashboard and external API implementations can drift in model
selection, prompts, cancellation, and provider error handling.

## Decision

Both routes use `lib/tts/gemini.ts` and `lib/tts/replicate.ts` for generation.
Routes own authentication, credits, refunds, storage, caching, telemetry, and
response formatting. Gemini uses the canonical configuration, prompt, and
response modules so generation and estimates agree.

Gemini generation accepts the active 3.8 catalog and makes one attempt.
Replicate buffer conversion uses the shared request helper, which also serves
workers that need prediction deadlines and output limits.

## Alternatives considered

Separate prompt and model implementations were rejected because estimates
must match generation. Falling back to Gemini 2.5 was rejected because it
cannot serve extended 3.8 voices; retired catalogs remain unavailable for new
generation.

## Consequences

Provider request changes have one owner. External API cancellation reaches
Gemini and Replicate, refunds reserved credits, and returns an empty 499
without Sentry capture. Response shaping and credit settlement remain specific
to each route.
