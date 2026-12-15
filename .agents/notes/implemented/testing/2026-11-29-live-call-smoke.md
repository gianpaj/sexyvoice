# Agent Note: Live call smoke test

Status: implemented — Playwright exercises a real call through the dashboard.

## Problem

The call dashboard tests stop at a mocked token response. They miss failures
in microphone capture, agent dispatch, remote playback, and hangup.

## Decision

The same command runs on a Linux developer machine and in GitHub Actions.
It uses disposable Supabase and LiveKit services, a prerecorded WAV, and the
real worker with Grok. The test waits for the worker to save both transcript
turns before hanging up. The workflow runs on demand and pins the worker
revision.

## Alternatives considered

- The mocked dashboard suite gives repeatable screenshots. It cannot test
  speech or WebRTC.
- A deployed smoke test can verify hosted settings. It needs a separate
  deployment, worker, and database to keep test calls isolated.

## Consequences

Each run uses provider quota. CI needs an xAI key and read access to the
worker repository. The local LiveKit server requires a CSP bypass and lacks
Krisp authorization. Check both on a deployed preview.

See the [local run instructions](../../../../apps/web/e2e/E2E_TEST_PLAN.md#live-call-smoke-test)
and [CI configuration](../../../../docs/devops.md#live-call-smoke-test-in-ci).
