# E2E Test Implementation — Dashboard Pages

> **Status**: ✅ Implemented
> **Last Updated**: 2026-05-10
> **Scope**: `apps/web/e2e/*`
> **Validation**: See the latest Playwright run for current results

---

## Overview

This document reflects the **actual Playwright E2E implementation** in `apps/web/e2e`.
It is no longer a forward-looking plan.

The current suite covers the main dashboard surfaces with a mix of:

- shared authenticated setup via `auth/auth.setup.ts`
- page-object models in `e2e/pages/`
- targeted HTTP mocking for selected flows
- real server-rendered pages where practical
- safe test-environment guards for destructive or billable flows

### How the suite runs

- Playwright config lives in `apps/web/playwright.config.ts`
- E2E tests run from `apps/web` via `pnpm run test:e2e`
- CI builds the app first, then Playwright starts `next start`
- local runs start `next dev` on the configured Playwright port, or reuse a
  server already running there
- authenticated tests reuse `.auth/user.json`, created by `e2e/auth/auth.setup.ts`

---

## Coverage Summary

Confirmation links require an email address and explicit account-switch consent. The form posts a browser-bound CSRF nonce. The email-auth spec checks the secret-free confirmation page and rejects an invalid nonce without changing cookies.

| Area       | Route                         | Spec                         | POM                      | Mocking                                              |            Tests |
| ---------- | ----------------------------- | ---------------------------- | ------------------------ | ---------------------------------------------------- | ---------------: |
| Generate   | `/en/dashboard/generate`      | `generate-dashboard.spec.ts` | `pages/generate.page.ts` | `mocks/google-ai.mock.ts` and inline feedback mocks  | 20 _(1 skipped)_ |
| Call       | `/en/dashboard/call`          | `call-dashboard.spec.ts`     | `pages/call.page.ts`     | server fixtures and inline `page.route()` mocks      |               14 |
| Clone      | `/en/dashboard/clone`         | `clone-dashboard.spec.ts`    | `pages/clone.page.ts`    | inline clone generation and feedback mocks           |               16 |
| Credits    | `/en/dashboard/credits`       | `credits-dashboard.spec.ts`  | `pages/credits.page.ts`  | no route mock; safe env-driven checkout failure path |               17 |
| History    | `/en/dashboard/history`       | `history-dashboard.spec.ts`  | `pages/history.page.ts`  | none currently required                              |               12 |
| Usage      | `/en/dashboard/usage`         | `usage-dashboard.spec.ts`    | `pages/usage.page.ts`    | `mocks/usage.mock.ts`                                |               14 |
| Profile    | `/en/dashboard/profile`       | `profile-dashboard.spec.ts`  | `pages/profile.page.ts`  | one narrow auth-route passthrough in mismatch test   |               13 |
| Email auth | `/en/signup`, `/auth/confirm` | `auth-email.spec.ts`         | none                     | server E2E signup fixture                            |                3 |

---

## Shared Test Infrastructure

### Authentication

**File**: `e2e/auth/auth.setup.ts`

Implemented behavior:

- logs in with `PLAYWRIGHT_TEST_USER_EMAIL` and `PLAYWRIGHT_TEST_USER_PASSWORD`
- saves auth state to `.auth/user.json`
- all authenticated specs depend on this setup project
- unauthenticated specs override `storageState` with empty cookies/origins
- server-side `/auth/confirm` verification is covered by Vitest route tests

### Page Object Models

Implemented page objects:

- `pages/generate.page.ts`
- `pages/call.page.ts`
- `pages/clone.page.ts`
- `pages/credits.page.ts`
- `pages/history.page.ts`
- `pages/profile.page.ts`
- `pages/usage.page.ts`

Each page object encapsulates:

- stable locators
- `goto()` navigation helpers
- user actions
- semantic assertion helpers

### Mock Helpers

Implemented mock/helper files:

- `mocks/google-ai.mock.ts` — used by generate tests
- `mocks/usage.mock.ts` — used by usage tests

---

## Implemented Coverage by Page

## 1. Generate Dashboard

**Route**: `/en/dashboard/generate`
**Spec**: `e2e/generate-dashboard.spec.ts`
**POM**: `e2e/pages/generate.page.ts`
**Mocks**: `e2e/mocks/google-ai.mock.ts`

### Covered scenarios

#### Authenticated

- page renders heading, voice selector, textarea, and generate button
- voice picker fits a small touch viewport and focuses search when tapped
- Gemini 3.8 is selected by default; retired Gemini 2.5 and 3.1 models have no
  voice options or model filters
- successful audio generation with mocked `/api/generate-voice`
- ratings for a saved result and for individual split segments using their
  distinct audio IDs
- playback on a cache hit without an owned file row
- Grok TTS flow with a featured Grok voice
- disabled state when text is empty
- character count display
- Gemini credit estimation flow
- API error handling
- canceling an in-flight generation
- Gemini style input visibility and submission
- multiple sequential generations in one session

#### Error Scenarios

- insufficient credits error from mocked `/api/generate-voice`
- network timeout / aborted generation flow

#### Unauthenticated

- redirect to login

### Current mocking behavior

`google-ai.mock.ts` currently mocks:

- `POST /api/generate-voice`
- `POST /api/estimate-credits`
- `POST /api/generate-text`

Notes:

- Gemini estimation returns a fixed mock response
- Grok estimation is provider-aware and uses `estimateGrokCredits(text)`
- `/api/generate-text` mock matches the current `streamProtocol: 'text'` client behavior

### Intentional gap

One test is intentionally skipped:

- `should show warning when text exceeds character limit`

Reason:

- it is currently too slow because it types a very large payload

---

## 2. Call Dashboard

**Route**: `/en/dashboard/call`
**Spec**: `e2e/call-dashboard.spec.ts`
**POM**: `e2e/pages/call.page.ts`

### Covered scenarios

#### Authenticated

- the picker shows the fixture featured characters with descriptions
- free users see the Create card as a link to the plans, and the panel's
  Make your own version disabled next to an upgrade crown
- the call panel opens from a card, with an enabled Start call, language
  options and scene options gated by plan
- free and paid users see microphone permission guidance and a retry button
  when capture is denied after the call token arrives, and the call never
  connects to LiveKit
- an iPhone sees iOS Settings steps instead of the address bar steps when
  capture is denied
- a free user past the free call minutes sees why in the panel, with Add
  credits in place of Start call
- notice text and FAQ are visible
- paid users see the Create card; the creator reports missing fields, fills
  an example personality and selects a saved voice
- the Clone a voice dialog opens and asks for a recording before Next
- paid users create, duplicate and edit characters on the English and German
  sites; the duplicate keeps the prompt and the edit leaves the original alone
- paid users making a private version of a featured character start with its
  instructions in the website locale on the English and German sites
- deleting a character waits for the Undo toast, and Undo sends no request
- the picker and creator fit desktop and mobile widths

#### Mobile

- credits section, picker and bottom-sheet panel on a mobile viewport

#### Unauthenticated

- redirect to login

### Current mocking behavior

The call page and layout use server-side fixtures from `lib/e2e-mocks.ts`
when `isE2E()` is true. These fix public character order and descriptions,
call voices, saved Inworld voices for paid users, and credit
transactions. Paid users receive synthetic localized Lily instructions for
the featured character creator; free users receive no character prompt text.
Custom characters start empty. Authentication still runs.

The character scenarios intercept `/api/characters` with a per-test in-memory
store. Creates must omit the ID; updates must identify an existing mocked
character; deletes are recorded. Tests assert the request bodies, localized
instructions and independent original/copy edits. No character writes reach
Supabase, and the clone dialog test stops before `/api/clone-voice`.
The API tests separately exercise the real route and its UUID validation.

Playwright sets `e2e-call-user=free|paid|free-limit` before navigation in
each test's isolated browser context. `lib/e2e-call-user.ts` reads this
cookie only in E2E mode and supplies entitlement to the dashboard layout, call
layout, and call page; `free-limit` is a free user past the free call minutes.
Missing or invalid values default to free. Outside E2E mode,
including production, entitlement comes from the database.

Both scenarios have desktop and mobile screenshots. Free snapshot names stay
`call-dashboard-{viewport}-{project}`; paid snapshots use
`call-dashboard-paid-{viewport}-{project}`. After each screenshot, tests open
the scene selector and check that all non-default scene options are disabled
for free users and enabled for paid users. "No scene" stays enabled for both.
Capture precedes interaction so hover and keyboard-focus styles do not alter
the at-rest screenshots.

Microphone denial screenshots use `call-microphone-denied-{user}-{project}`
and `call-microphone-denied-ios-{project}`.

Character and voice fixtures are a one-time snapshot of the linked database's
public query results, including localized descriptions and voice assignments.
They contain no user IDs or prompt text. Credits are synthetic test data,
not captured account data.

Enable `E2E_TEST_MODE=true` on the **Next.js server**, not just the Playwright
process. `isE2E()` disables fixtures when `VERCEL_ENV=production`. A server
started by Playwright inherits the flag; an independently started server that
Playwright reuses must receive it explicitly.

Character queries run during server rendering, so browser `page.route()`
handlers cannot intercept them. Keep fixture data in source control rather
than copying live database rows during each test run. Desktop and mobile
screenshots require the server-rendered `data-e2e-call-fixtures` marker, then
assert character order and selection using `lib/e2e-mocks-shared.ts`.
Matching live content alone does not prove the server enabled fixtures.
Fixture changes may require an intentional Argos baseline approval.

The call spec also uses inline route handlers to mock:

- `POST /api/call-token`
- character image requests
- relevant `_next/image` requests for character assets

### Intentional scope

- tests do **not** establish a real LiveKit connection
- tests validate UI structure and interaction affordances only
- live database contracts and custom-character editing are outside this screenshot
  suite; see the [coverage decision](../../../.agents/notes/implemented/operations/2026-09-18-call-screenshot-fixtures.md#coverage-limits)

### Live call smoke test

Run on Linux with Docker, Chrome, the Supabase CLI, and an xAI key.
Install the locked dependencies in a [SexyCall checkout](https://github.com/gianpaj/sexycall)
with `uv sync --locked --no-dev --python 3.13`. Export `XAI_API_KEY` in your shell,
then run from this repository:

```bash
pnpm --filter @sexyvoice/web test:e2e:call /absolute/path/to/sexycall
```

The command starts Next.js, a disposable Supabase stack, a local LiveKit server,
and the real SexyCall worker. Chromium plays `live-call/pineapple.wav` through
its microphone. The spec checks audio in both directions, the transcript for
that room, and the ended screen. It uses ports 3166 and 7880–7882 and the
Supabase API and database ports 58321–58322. Run one instance per machine.
Stop any other `next dev` for this checkout first. The smoke test uses the
same `apps/web/.next/dev` directory and Next.js locks it to one server.

The test uses a real Grok call with a synthetic account and prompt. The browser
bypasses CSP for the local LiveKit server. Verify the hosted CSP and Krisp on a
deployed preview. See [CI configuration](../../../docs/devops.md#live-call-smoke-test-in-ci).

### Inworld playback during chat and voice switches

Point Playwright at a running web app and SexyCall worker. Use a test account
with an Inworld character and call credits, and pass its Playwright login state
through `PLAYWRIGHT_VOICE_CHAT_STORAGE_STATE`.

```bash
PLAYWRIGHT_BASE_URL=http://localhost:3007 \
PLAYWRIGHT_LINKED_CALL_CHARACTER_NAME=Cramer \
PLAYWRIGHT_VOICE_CHAT_STORAGE_STATE=/path/to/test-auth.json \
pnpm --filter @sexyvoice/web exec playwright test --config e2e/voice-chat.live.config.ts --project chromium voice-chat-playback.live.ts
```

The test uses a silent simulated mic and real Inworld replies. It checks that
the browser keeps playing the same reply through mode switches with and without
manual mute, then looks for the final words in the saved conversation. Check
speaker routing and acoustic echo on a physical phone.

---

## 3. Clone Dashboard

**Route**: `/en/dashboard/clone`
**Spec**: `e2e/clone-dashboard.spec.ts`
**POM**: `e2e/pages/clone.page.ts`

### Covered scenarios

#### Authenticated

- page renders correctly
- upload and preview tabs are visible
- upload dropzone is visible
- language selector is visible
- language selector test id is present
- legal consent checkbox is visible
- legal consent is unchecked by default
- sample audio accordion items are present
- generate button is disabled with incomplete form state
- preview tab is disabled before generation
- text input and character count are visible
- a saved voice generates a preview that submits feedback against its audio ID

#### Unauthenticated

- redirect to login

### Current implementation notes

The preview test mocks clone generation and feedback submission.

In E2E mode the page reads entitlement from the `e2e-call-user` cookie, like
the call page. Saved call voices come from `E2E_SAVED_CALL_VOICES` for paid
users and are empty for free users; custom characters are empty. The spec sets
the paid cookie, so its screenshot shows the fixture saved voices.

### Audio file pickers

`e2e/audio-file-picker.spec.ts` covers the Call and Clone dashboards and the
Audio Converter, Audio Joiner, and Transcription tools. The tests require
explicit audio extensions in the rendered file filter, open each chooser from
the page, and confirm the app accepts an MP3 fixture.

CI runs this spec in Chromium, Firefox, and WebKit with an iPhone profile.
Firefox and WebKit run in their own `firefox-webkit` job.
E2E mode omits CSP's HTTPS upgrade directive so WebKit can load the local
HTTP test server.
Playwright supplies the file directly. Verify whether an MP3 can be tapped
in the native Files picker separately on iPhone Safari.

Run just these cases with `pnpm --filter @sexyvoice/web test:e2e audio-file-picker`.
Let Playwright start Next.js, or set `E2E_TEST_MODE=true` before starting the
server yourself.

---

## 4. Credits Dashboard

**Route**: `/en/dashboard/credits`
**Spec**: `e2e/credits-dashboard.spec.ts`
**POM**: `e2e/pages/credits.page.ts`

### Covered scenarios

#### Authenticated

- page renders top-up section, history section, and Stripe portal link
- three package cards are visible
- package prices are visible
- package credits text is visible
- buy buttons are visible
- history section is visible
- history table or empty state is shown
- Stripe Customer Portal link has correct href and target

#### Top-up Status Alerts

- pending alert for unpaid Checkout sessions
- success alert for paid Checkout sessions
- success alert with credits amount
- canceled alert via query param
- error alert via query param
- dismiss success alert
- no alert without query params

#### Checkout Flow

- clicking a buy button results in either:
  - a checkout redirect attempt, or
  - an inline checkout error

#### Unauthenticated

- redirect to login

### Current checkout safety model

In the E2E environment, Stripe top-up price IDs are intentionally omitted.
Because of that, checkout fails before a real Stripe Checkout Session can be created.

This means the checkout test validates the UI flow safely without performing a billable action.

### Current implementation notes

- no browser route interception is used for server actions
- the test verifies a checkout-related outcome instead of assuming a specific transport path

---

## 5. History Dashboard

**Route**: `/en/dashboard/history`
**Spec**: `e2e/history-dashboard.spec.ts`
**POM**: `e2e/pages/history.page.ts`

### Covered scenarios

#### Authenticated

- page heading and table render
- table headers render
- rows or empty state are handled correctly
- filter input is visible
- filtering by text works
- columns dropdown is visible
- column visibility toggling works
- pagination controls are visible
- audio file count is visible
- per-row download button is checked when data rows exist
- per-row action menu button is checked when data rows exist

#### Unauthenticated

- redirect to login

### Current implementation notes

This spec mostly uses real server-rendered history data for the test user.
It is resilient to both:

- populated history
- empty-state history (`No history yet`)

Some assertions are conditional so the suite remains stable regardless of current fixture data volume.

---

## 6. Usage Dashboard

**Route**: `/en/dashboard/usage`
**Spec**: `e2e/usage-dashboard.spec.ts`
**POM**: `e2e/pages/usage.page.ts`
**Mocks**: `e2e/mocks/usage.mock.ts`

### Covered scenarios

#### Authenticated

- page heading renders
- monthly summary card renders
- all-time summary card renders
- usage table headers render
- source-type filter is visible
- filtering updates the URL
- page-size selector is visible
- changing page size updates the URL
- pagination controls are visible
- rows or empty state render correctly

#### Mocked Data Scenarios

- normal mocked data rendering
- empty-state mocked response
- API error state

#### Unauthenticated

- redirect to login

### Current mocking behavior

`usage.mock.ts` mirrors the paginated `/api/usage-events` contract and supports:

- `page`
- `pageSize`
- `sourceType`
- `includeSummary`

It conditionally includes `monthlySummary` and `allTimeSummary` only when requested.

### Current implementation notes

- summary cards are rendered server-side on initial load
- table data is mocked client-side through `/api/usage-events`
- this gives the suite deterministic table behavior while still validating page-level rendering

---

## 7. Profile Dashboard

**Route**: `/en/dashboard/profile`
**Spec**: `e2e/profile-dashboard.spec.ts`
**POM**: `e2e/pages/profile.page.ts`

### Covered scenarios

#### Authenticated

- page renders security and danger-zone sections
- email input is visible and disabled
- password fields are visible
- update password button is visible and enabled
- mismatched-password flow is handled without mutating the account
- danger zone is visible
- delete-account button is visible
- destructive styling/text is present
- delete confirmation dialog opens
- delete confirmation dialog closes on cancel
- a pending deletion blocks a second confirmation
- successful deletion sends one action, redirects home, and signs the user out
- password inputs are type `password`
- password inputs are marked `required`

#### Unauthenticated

- redirect to login

### Safety guarantees

- Tests with the shared account always cancel the dialog.
- Only the local success test confirms deletion. It requires local Next.js and
  Supabase, creates a disposable user, and checks the profile email first.

---

## Actual File Structure

```text
apps/web/e2e/
├── auth/
│   └── auth.setup.ts
├── mocks/
│   ├── google-ai.mock.ts
│   ├── history.mock.ts
│   └── usage.mock.ts
├── pages/
│   ├── call.page.ts
│   ├── clone.page.ts
│   ├── credits.page.ts
│   ├── generate.page.ts
│   ├── history.page.ts
│   ├── profile.page.ts
│   └── usage.page.ts
├── call-dashboard.spec.ts
├── clone-dashboard.spec.ts
├── credits-dashboard.spec.ts
├── generate-dashboard.spec.ts
├── history-dashboard.spec.ts
├── profile-dashboard.spec.ts
├── usage-dashboard.spec.ts
└── E2E_TEST_PLAN.md
```

---

## Current Test Philosophy

### Prefer UI-level verification over deep transport coupling

Examples:

- credits checkout verifies redirect-or-error outcome instead of assuming a specific server-action network path
- the call dashboard spec validates UI and mocked token responses. The live call
  smoke test exercises the real connection separately.
- history tests tolerate either real rows or an empty-state row

### Keep destructive or billable actions safe

Examples:

- no deletion on shared accounts
- no real Stripe checkout session in the E2E environment
- no real voice-call connection

### Use mocks where determinism matters most

Currently that means:

- generate APIs
- usage table API
- call token API

And it intentionally does **not** mean mocking every dashboard page.

---

## Known Gaps / Future Improvements

1. **Generate character-limit test**
   - currently skipped for performance reasons
   - could be re-enabled with a faster text-injection strategy

2. **Live clone generation**
   - the preview test uses a mocked provider response

3. **Call interaction depth**
   - current coverage verifies page state and mocked token wiring
   - does not assert a full in-call lifecycle

4. **History fixture determinism**
   - current suite tolerates variable real data
   - a future mock-backed mode could make row-level assertions stricter

5. **Credits redirect-path validation**
   - current test safely validates attempted checkout behavior
   - a dedicated Stripe test-mode integration environment could cover successful redirect behavior more deeply if needed

---

## Maintenance Notes

When updating dashboard UI or flows, update the following together:

- the relevant spec file
- the matching page object
- any helper mocks used by that spec
- this document if scope or behavior meaningfully changes

Treat this file as the source of truth for **implemented E2E coverage**, not proposed coverage.

## Internal JS call experiment

`/{lang}/dashboard/voice-spike` requires Supabase sign-in in local
Next.js development. Component tests cover worker selection, startup cancellation,
streamed transcripts, typed turns, and mute across reconnect.

`voice-chat.live.config.ts` tests the chat-to-call-to-chat flow with real
providers in Chromium, Firefox, desktop WebKit, and mobile WebKit. It uses an
authenticated local account. The test drops the first SSE stream, checks that
both modes remember the same conversation, plays Inworld audio, toggles mute,
and verifies that the saved thread reloads after hangup. Real Safari devices are
also required for browser acceptance. See the [worker runbook](../../voice-agent-experiment/README.md).

The same live configuration covers the Python-backed Inworld call page. It
dials from a character card and the character panel, opens chat from the call
summary, resumes a chat in a call, and checks typing mute and mic restoration
after a pause or clearing the draft. It sends with the mic on, starts a fresh
thread with Call again, submits both kinds of
feedback to a mocked endpoint, and checks that the ratings refer to distinct
rooms. The original thread can still load its history and send another message.

Physical iOS/Android capture, keyboard/safe-area behavior, bandwidth limits,
packet loss, background/resume, and deployed 30/60-minute calls are pending.
Do not treat the local 390px viewport check as those device/network results.
