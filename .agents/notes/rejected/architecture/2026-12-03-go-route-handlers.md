# Agent Note: Go route handlers

Status: rejected — route CPU is too small to matter, and Vercel deployment of `route.go` is unconfirmed

## Proposal

Next.js 16.5 adds experimental `route.go` handlers behind
`experimental.goRoutes`. The proposal was to move CPU-heavy API routes to
Go to cut active CPU time and latency.

## Why it lost

- Production compute is negligible: Fluid Active CPU for the whole team
  was 0.7 hours ($0.11) for Dec 1–3, 2026.
- The busiest API routes wait on I/O, not CPU. `/api/generate-voice` ran
  for a median of 8.2 s with 270 ms of CPU. Most of that time is spent
  waiting on the TTS provider, and Go cannot shorten it.
- Each Go route would duplicate shared TypeScript logic: Supabase auth,
  credits, Redis caching, R2 upload, Sentry, and PostHog.
- `route.go` is experimental and always dynamic. The Next.js post leaves
  the native runtime adapter undecided and does not describe Vercel
  deployment.
- The metrics cover only a 30-minute window, about 80 invocations. Without
  Observability Plus, `vercel metrics` cannot query further back.

## Reconsider when

- `/api/clone-voice` WASM audio decoding (`lib/audio-converter.ts`) shows
  up as a real CPU cost. It is the only CPU-bound route and had no
  traffic in the sample.
- Vercel documents production support for `route.go`.

Measure first:
`vercel metrics vercel.function_invocation.function_cpu_time_ms --group-by route`.
