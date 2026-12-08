# Agent Note: Call attempt diagnostics in Axiom

Status: implemented — browser call attempts reach Axiom through our own route

## Problem

Calls that got a token but never reached the character's first words left no
record when the browser failed to reach LiveKit, timed out, or lost the room.
Only the server's token log and the "agent did not join" Sentry warning
existed, so failure rates, time to first speech, and the network and location
behind them could not be measured.

## Decision

The browser records each attempt in `lib/call-attempt.ts` and sends one record
with `fetch` `keepalive` to `/api/call-attempt`. The route adds the user, Vercel
IP location, and parsed browser, and writes to the Axiom `vercel` dataset. The
record's `room` joins it to the agent's `livekit-agent` records. The tracker
owns everything it can read from the LiveKit room; call sites report only
app-level failures, and the first reason wins.

## Alternatives considered

- PostHog events: one capture call with GeoIP included, but content blockers
  drop analytics requests, which hides exactly the users we need to see.
- `navigator.sendBeacon`: Chromium types beacons as `ping` requests, which
  uBlock Origin blocks by default.
- Sentry only: good for alerts, but without successful attempts there is no
  baseline, so no failure rates or timings.

## Consequences

The route path and field names are a query contract for the Axiom queries in
`scripts/README.md`; rename them together. Records stop at first speech, so
mid-call drops after the greeting are not covered. Network estimates exist
only in Chromium. The ICE route and round trip come from the published
microphone's WebRTC stats, so attempts that fail before it publishes have none.
