# Agent Note: Match user turns across call transcript arrays

Status: implemented — shared call analysis counts each mirrored user turn once

## Problem

The Python call worker stores typed and spoken user turns in both `messages` and `user_transcriptions`. Reading both arrays without matching them repeats those turns in the analysis prompt.

## Decision

The shared parser matches user turns across the two arrays one for one using cleaned text and the full saved timestamp. The worker writes the same timestamp to both copies. Each match keeps the entry from `messages`.

## Alternatives considered

- Reading only `messages` loses user turns in legacy transcripts that store them separately.
- Matching text alone collapses legitimate repetitions. Rounding timestamps to milliseconds can also collapse distinct turns because the worker records microseconds.

## Consequences

Batch, realtime, and backfill prompts use the same normalized turns from one call. Unmatched entries survive, including entries without a valid ISO datetime. The parser needs matching timestamp strings to identify two copies of a turn.
