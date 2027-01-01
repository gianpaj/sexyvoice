# Deployment and release checks

This guide covers deployment configuration, infrastructure, and verification
before merging to `main` and after deploying.

- [README](../README.md): local setup and development commands.
- [Architecture](../ARCHITECTURE.md): application behavior and service boundaries.
- [Scripts](../scripts/README.md): maintenance and incident investigations.

## Before merging

- Run the checks required by
  [Task Completion Requirements](../AGENTS.md#task-completion-requirements).
  Repository Markdown-only changes need formatting and `git diff --check`, not
  application builds or tests.
- Check CI for the current PR head, not an earlier commit. The unit-test workflow
  in `.github/workflows/tests.yml` runs `pnpm test:affected` for changed packages
  and their dependents. Inspect its selection with
  `pnpm test:affected --dry=json` when needed. It also type-checks the web app,
  including unit tests. Its `test-db` job runs the pgTAP suite against a fresh
  database built from all migrations, only when `apps/web/supabase/` or the
  workflow changed.
- The Playwright workflow in `.github/workflows/e2e-tests.yml` skips E2E unless
  the web app or a build input in its `changes` filter changed, so a docs-only
  PR shows `e2e` as skipped. The filter also leaves out unit tests in
  `apps/web/tests/`, Markdown, SQL files, and the daily stats report. A PR compares with
  `main`; a push to `main` compares with the previous commit and never cancels
  another `main` run. Run the workflow manually to test regardless of changes.
  The `chromium` job runs the suite and uploads to Argos; the `firefox-webkit` job runs only the audio
  file picker spec. Download the `playwright-report-<job>` artifact from the
  workflow run to inspect the HTML report. GitHub retains it for 14 days, even
  when Argos skips visual comparisons.
- Argos screenshot uploads count against the plan's monthly quota. A PR
  uploads only when the `ui` filter in the same workflow matches, so a PR whose
  web app changes are only API routes or server jobs runs E2E
  without an Argos build. Pushes to `main` and manual runs always attempt an
  upload. If Argos rejects the build because the Hobby plan has
  reached its screenshot limit, the patched Playwright reporter posts a GitHub
  Actions warning and job summary. The run keeps its Playwright result without
  a visual comparison. Other upload errors still fail the job. The next eligible
  run attempts another upload.
- For deployable changes, verify the affected app's build and exercise the changed
  flow on its preview deployment. Check authentication, billing, generation, and
  storage when the change touches those integrations. For call dashboard
  screenshots, follow the [fixture and local-server requirements](../apps/web/e2e/E2E_TEST_PLAN.md#current-mocking-behavior-1).
- Review pending migrations, generated database types, environment changes, and
  secret-rotation dependencies. Apply and test pending migrations locally. A
  human operator applies production migrations.
- Confirm feature gates and commit-message deployment skips are intentional.

### Claude PR reviews

Opening a non-draft PR or marking it ready triggers a review. Pushes do not.
Comment `@claude review` to retry an incomplete review.

The review step sets `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` so Claude waits
for the five specialists from the pinned action. The workflow checks for one
completed report per specialist before posting the assessment as
`github-actions[bot]`. An empty findings list is valid. Missing or incomplete
reports fail the job. Check CI results separately in GitHub.

Claude GitHub App authentication requires the workflow content to match the
default branch. A PR that edits `.github/workflows/claude.yml` skips Claude
execution; test review changes after they reach the default branch.

### Conversation and account-deletion migration order

1. Deploy [SexyCall's admission conflict handler](../packages/voice-chat/contracts/README.md#thread-history-and-admission)
   before applying the shared admission trigger. The trigger applies to regular calls too.
2. Read the [database cleanup runbook](database-cleanup.md) before applying
   migration `20261228121052`. It enables both Sunday jobs. Deploy the migration
   before the web app, which calls `get_monthly_signups` for both signup reports.
   Before applying `20261231121000`, [pause hard deletion and check for running batches](database-cleanup.md#audio-history).
   Follow that procedure through recovery and restart. Deploy `20261231120000`
   before the web app, which needs `get_recent_signups`.
   From the repository root, use Supabase CLI v3 to review pending migrations
   with `supabase --workdir apps/web db push --remote --skip-vault --dry-run`.
   Verify the linked project and pending files before removing `--dry-run`.
   Stop if the target or migration list differs from the intended release.
3. Apply the schema before deploying the web app. Account deletion needs the
   erasure RPC, feedback table and
   [account closure migration](../apps/web/supabase/migrations/20261230112625_anonymize_deleted_account_data.sql).
   Apply the
   [turn-order migration](../apps/web/supabase/migrations/20261204131758_preserve_voice_turn_order.sql)
   before deploying a SexyCall worker that calls `insert_voice_call_message_before`.

The `expire-voice-chat-runs` cron job releases credit reservations for expired
replies every minute.

## Deployment targets

| Service       | Deployment configuration                                                        |
| ------------- | ------------------------------------------------------------------------------- |
| Web app       | Vercel project `sexyvoice`, Root Directory `apps/web`                           |
| Docs site     | Separate Vercel project, Root Directory `apps/docs`, domain `docs.sexyvoice.ai` |
| LiveKit agent | External Python service on Fly.io, Paris CDG                                    |

Use Node.js `24.x` and the pnpm version pinned in `package.json`. Root build
commands use Turborepo. The docs app's build regenerates its OpenAPI reference
from the committed spec; keep its custom domain and Vercel GitHub App connected to the deployment branch.

The `ignoreCommand` in each app's `vercel.json` controls deployment skips:

- Web: `skip deploy` or `skip ci` in the latest commit message.
- Docs: `skip deploy`, `skip ci`, or `skip docs`. Otherwise `turbo-ignore`
  skips the build when nothing in `apps/docs` or its dependencies changed
  since the last successful deployment. Spec changes reach the docs through
  the committed `openapi.json`, so they trigger a build.

The [documentation commit rule](../AGENTS.md#documentation-rules) defines when to
use `[skip deploy]`.

### Regions and storage

| Service                               | Configured location or purpose                        |
| ------------------------------------- | ----------------------------------------------------- |
| Supabase                              | `eu-west-3`                                           |
| Upstash Redis                         | `us-west-2`, Oregon                                   |
| `sv-audio-files` R2 bucket            | Eastern North America, dashboard TTS and cloned audio |
| `sv-api-speech-audio-files` R2 bucket | Eastern North America, external API speech            |

Known Vercel region identifiers are `cdg1`, `iad1`, and `sfo1`. Verify active
regions in the Vercel dashboard; project inspection may not list them.
From the linked project directory, confirm project identity and environment:

```bash
vercel project inspect sexyvoice
vercel env ls
```

## Issue labeling

`.github/workflows/label-issues.yml` runs when an issue is opened. The Jev
labeler calls TypeSafe to evaluate the configured label criteria. It requires
`TYPESAFE_API_KEY` as a GitHub Actions repository secret, not a Vercel or local
application environment variable.

Obtain a key from [TypeSafe](https://docs.typesafe.ai), then store it using the
interactive prompt:

```bash
gh secret set TYPESAFE_API_KEY --repo gianpaj/sexyvoice
```

Use the same command to replace the key during rotation. Check that the secret
name is present with `gh secret list --repo gianpaj/sexyvoice`; GitHub does not
return the value. A missing or invalid key, or an unavailable provider, fails the
labeling job. Inspect the **Label Issues** workflow in GitHub Actions and rerun
the affected job after restoring access. Keep failures visible rather than
using `continue-on-error`.

The action is pinned to a full commit SHA. Its GitHub token has `issues: write`
permission for applying labels; the TypeSafe key is supplied through `api-key`.

## Environment variables

Use [`apps/web/.env.example`](../apps/web/.env.example) as the canonical template
and configure preview and production values in the appropriate Vercel project.
Keep production secrets out of local files and version control. Before rotating
a secret, identify every producer and consumer that must change together.

### Core application

- `NEXT_PUBLIC_SITE_URL`
- `NEXT_PUBLIC_SUPABASE_URL`
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`: safe for browser clients; RLS controls
  database access.
- `SUPABASE_SECRET_KEY`: server-only and bypasses RLS. Never expose it through a
  `NEXT_PUBLIC_` variable.

### Voice misuse reports

The public report form uses the web app's Upstash Redis for rate limiting.
Configure a Resend sending key as `RESEND_API_KEY` and a sender on a
[verified domain](https://resend.com/docs/dashboard/domains/introduction) as
`RESEND_FROM_EMAIL` in the web Vercel project. Reports go to
`info@sexyvoice.ai` with the reporter's email as Reply-To.

After deployment, submit a test report. Check that the email arrives with the
same reference shown on the page and that Reply addresses the reporter.

### Crisp support relay

`POST /api/internal/crisp/webhook` relays Crisp visitor messages to Grok Bot.
See [the architecture notes](../ARCHITECTURE.md#crisp-support-relay) for its
behavior. Set these in the web Vercel project for Production:

- `GROK_BOT_CRISP_WEBHOOK_URL`: the Grok Bot automation webhook URL. It must
  use HTTPS; any other value makes the route return 500.
- `GROK_BOT_CRISP_WEBHOOK_SECRET`: sent as `Authorization: Bearer <secret>`.
- `CRISP_WEBHOOK_SECRET`: the Crisp plugin's signing secret, for Plugin Hooks.
- `CRISP_WEBHOOK_TOKEN`: a random value (`openssl rand -hex 32`), for Website
  Hooks, which Crisp does not sign.
- `CRISP_WEBSITE_ID`: optional; rejects events from any other Crisp website.

Set at least one of `CRISP_WEBHOOK_SECRET` and `CRISP_WEBHOOK_TOKEN`; without
either the route returns 500. Configure the hook in Crisp:

- Website Hook: **Settings > Website Settings > Advanced configuration > Web
  Hooks**, URL
  `https://sexyvoice.ai/api/internal/crisp/webhook?token=<CRISP_WEBHOOK_TOKEN>`,
  event `message:send`.
- Plugin Hook: in the Crisp Marketplace plugin, set the same URL without
  `?token=` and subscribe to `message:send`.

Prefer the signed Plugin Hook. A Website Hook's token sits in the URL, so
anything that logs full request URLs stores it; rotate `CRISP_WEBHOOK_TOKEN` if
it is exposed.

Use `sexyvoice.ai`, not `www.sexyvoice.ai`: the `www` host answers with a 308
redirect, which Crisp counts as a failed delivery. After deployment, send a message from the chat
widget and check that Grok Bot receives it, and that an operator reply does
not reach it.

### Redis and Cloudflare R2

- `KV_REST_API_URL`
- `KV_REST_API_TOKEN`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_ENDPOINT`
- `R2_BUCKET_NAME`: dashboard audio.
- `R2_SPEECH_API_BUCKET_NAME`: external API audio.
- `R2_SPEECH_API_PUBLIC_URL`: public base URL for external API audio.

Keep dashboard and external API buckets separate. Verify bucket CORS for browser
playback and downloads.

Saved call voice creation synthesizes a WAV preview and uploads it to
`R2_BUCKET_NAME`. The web app needs R2 read, write, and delete access for
playback and failure cleanup. Apply these migrations before deploying this
flow:

- `20261025204441_add_audio_reference_sample_url.sql` adds the nullable
  `audio_references.sample_url` column. Rows without a URL keep their provider
  preview.
- `20261031191404_add_audio_reference_locale.sql` adds `locale`, the language
  the voice was cloned in.
- `20261031191500_restrict_audio_reference_writes.sql` leaves users read and
  delete access only. The server inserts every saved voice, because deletion
  and generation call the provider with the row's `voice_id`.

See [saved call voices](../ARCHITECTURE.md#saved-voices-for-calls) for the
creation and playback behavior.

The call page reads `characters.localized_sample_urls`, which points at the
featured characters' intros in R2 under `characters/{lang}/`. Apply
`20261102180000_add_character_localized_sample_urls.sql` before deploying it;
without the column, the call page fails to load.

### AI providers

- `FAL_KEY`
- `GOOGLE_GENERATIVE_AI_API_KEY`: must belong to Google project
  `455901324227`, which owns the custom Gemini 3.8 voices. A key from another
  project returns `404 NOT_FOUND` for them. See
  [custom Gemini 3.8 voices](../scripts/README.md#custom-gemini-38-voices).
- `MISTRAL_API_KEY`: required for the Voxtral cloning path.
- `INWORLD_API_KEY`: the Basic credential exactly as Inworld shows it, with
  read and write access for call voice cloning and previews. It is already
  Base64; encoding it again makes Inworld reject the key as nonexistent. The Fly SexyCall agent must have access to
  the same workspace.
  The agent uses `INWORLD_TTS_MODEL=inworld-tts-2`
  by default. The agent also supports the optional override `inworld-tts-2-flash`.
- `REPLICATE_API_TOKEN`
- `XAI_API_KEY`: Grok TTS, call transcript analysis and weekly TTS analysis.
- `XAI_SUMMARY_MODEL`: optional model override for call and TTS analysis. Defaults to `grok-4.3`.
- `XAI_API_BASE_URL`: optional xAI Batch API REST host override; default
  `https://api.x.ai`.

### LiveKit voice chat

The internal `/dashboard/voice-spike` chat uses `XAI_API_KEY` in Next.js
and requires a loopback Supabase API. Set `VOICE_CHAT_LOCAL_SUPABASE_URL`
to that API when the browser uses a Tailnet proxy.

For a browser on another device, bind Next.js to `0.0.0.0` and use a private
HTTPS proxy. Set `NEXT_PUBLIC_SITE_URL` to its web origin and
`NEXT_PUBLIC_SUPABASE_URL` to a reachable HTTPS proxy for the local API;
keep the isolated project's keys. Next.js permits the configured hostname for
dev assets. The JS token handler accepts the exact configured origin only in
development, alongside the direct request origin, so a TLS-terminating proxy
can pass the origin check without trusting arbitrary forwarded headers. See
[remote access](../apps/voice-agent-experiment/README.md#access-from-another-device).

`/{lang}/dashboard/voice-spike` requires sign-in in local Next.js development.
Set
`VOICE_CHAT_WORKER_ENABLED=true` only on that worker. Both services need matching
`LIVEKIT_URL`, `LIVEKIT_API_KEY`, and `LIVEKIT_API_SECRET`; the worker also needs
`XAI_API_KEY` and `INWORLD_API_KEY`. The token route dispatches
`sexyvoice-voice-chat` independently of `LIVEKIT_AGENT_NAME`. Run Next.js and
the worker locally with the same isolated Supabase project.
The worker uses `NEXT_PUBLIC_SUPABASE_URL` with the local loopback API origin
and the same local project's `SUPABASE_SECRET_KEY` for thread persistence.
Optional `OPENAI_API_KEY` on the voice worker enables embeddings for hybrid
memory recall. Without it, the worker uses full-text recall.

The browser uses LiveKit media directly, so the agent requires persistent Node
hosting. Local calls have a five-minute cap and use Ashley or an owned Inworld
voice. Chat and call turns share a saved thread and opted-in memory recall.
Chat records token usage and calls log projected credits. A hosted pilot
requires a dedicated worker deployment, a server-side allowlist, and a decision
on credit settlement and spend limits. If pilot accounts can also use the
Python call path, enforce one active interaction across both runtimes. See the
[runbook](../apps/voice-agent-experiment/README.md).

### Python calls and Next.js chat

The `/dashboard/call` flow uses the existing SexyCall worker, LiveKit Cloud
project, and Supabase project. Follow the [migration order](#conversation-and-account-deletion-migration-order).
Vercel uses `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `XAI_API_KEY`,
and the existing LiveKit credentials.

Chat works with characters whose `session_config.model` is `inworld-tts`.
Every account can use public ones; custom ones need a paid account and an
Inworld voice, saved or built-in. Calls and text replies use the account's normal credit
balance, and free accounts keep their call time limit.

Test both cases. As a free account with credits, select a public Inworld
character. As a paid account, select a custom character with an owned Inworld
voice. Test typed replies in a call, hangup, and resuming an existing thread.
Confirm that a Grok Realtime character starts a regular call. For local paid
testing, use an account with a `purchase` or `topup` credit transaction.

A public Inworld character's `voice_id` names a public `voices` row with
`feature = 'call'` and `model = 'inworld'`, whose `name` is the Inworld voice
ID. Leave `audioReferenceId` out of its `session_config`. Any caller can
resolve that row, and the call voice picker offers it for custom characters.
Deploy SexyCall before adding one: older workers look up Inworld voices only
among the caller's saved voices. Apply
`20261204193000_drop_voice_owner_updates.sql` before deploying SexyCall, so
the owner of a `voices` row cannot turn it into a public Inworld voice.

### LiveKit and call analysis

- `LIVEKIT_URL`: server URL returned by `/api/call-token`.
- `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`: server-only token-signing credentials.
- `LIVEKIT_AGENT_NAME`: dispatch name for regular and linked Python calls.
  Defaults to `sexycall`. Match the name registered by the SexyCall worker.
- `CALL_SUMMARY_SECRET`: authenticates the call-analysis webhook. Store the same
  value in Supabase Vault as `call_summary_secret`, alongside `app_base_url`, so
  the `pg_net` trigger can call `/api/call-sessions/analyze`.
- `CALL_ANALYSIS_REALTIME`: set to `true` for synchronous analysis in the webhook
  during a batch-processing incident. Leave unset in normal operation.

### Authentication

- `API_KEY_HMAC_SECRET`: hashes external API keys.
- `OAUTH_CALLBACK_MARKER_SECRET`: dedicated signing secret for the auth callback marker and pending email confirmations.
  The code can fall back to `API_KEY_HMAC_SECRET`, but separate secrets avoid
  coupling their rotation. Email confirmation requires one of these two secrets.
  Pending confirmation signatures use a separate purpose from callback markers.

Generate secrets with `openssl rand -hex 32`. Verify Supabase and OAuth provider
redirect URLs for each deployment environment.

### Supabase Auth email templates

SSR auth uses `/auth/callback` for OAuth code exchanges. Email confirmation and
password recovery links should use `/auth/confirm` with `token_hash`, so users
can open links from email clients, webviews, or another browser without needing
the original PKCE code verifier in local browser storage.

Opening an email link prepares a ten-minute browser-bound confirmation and
redirects to a URL without the token. The user enters the intended email address
and consents to switching accounts if needed. A same-origin, CSRF-protected POST
verifies the token in a nonpersistent client and checks the verified email before
installing its session. Email-change confirmations that return no session leave
the browser session intact. Tokens and sessions stay out of the rendered form.

Configure the Supabase dashboard email templates like this:

Confirm signup:

```html
<a
  href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&redirect_to={{ .RedirectTo }}"
>
  Confirm your email
</a>
```

Reset password:

```html
<a
  href="{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=recovery&redirect_to={{ .RedirectTo }}"
>
  Reset your password
</a>
```

Do not route email templates through `/auth/callback` and do not rely on
`{{ .ConfirmationURL }}` for SSR email auth links. The app passes final
same-origin destinations through Supabase `emailRedirectTo` / `redirectTo`, and
`/auth/confirm` validates the destination before redirecting.

Deployment order matters for these template changes:

1. Pause signup and password-reset email generation for the rollout window.
2. Deploy and verify the app version that serves `/auth/confirm`.
3. Update the Supabase dashboard Confirm signup and Reset password templates,
   then resume email generation.
4. Before rollback, pause email generation and revert the templates. Keep
   `/auth/confirm` available while issued confirmation and recovery links remain
   valid. Resume email generation after verifying the rolled-back auth flow.

Avoid generating production auth links while the dashboard templates and
deployed app route support are intentionally out of sync.

Before testing signup or recovery links, verify the Supabase Auth URL
configuration allows every destination the app sends through
`emailRedirectTo` / `redirectTo`, including localized dashboard URLs for `en`,
`es`, `de`, `da`, `it`, and `fr`. If Supabase rejects the provided redirect, it
can fall back to the Site URL and drop the intended `redirect_to` destination.

### Stripe

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `STRIPE_TOPUP_STARTER_PRICE_ID`
- `STRIPE_TOPUP_STANDARD_PRICE_ID`
- `STRIPE_TOPUP_PRO_PRICE_ID`
- `STRIPE_SUBSCRIPTION_STARTER_PRICE_ID`
- `STRIPE_SUBSCRIPTION_STANDARD_PRICE_ID`
- `STRIPE_SUBSCRIPTION_PRO_PRICE_ID`
- `STRIPE_SUBSCRIPTION_FIRST_MONTH_COUPON_ID`: optional coupon for eligible
  first-time subscribers.
- `STRIPE_SUBSCRIPTION_FIRST_MONTH_DISCOUNT_PERCENT`: displayed first-month
  discount when the coupon is configured.

Before deploying, configure the [Stripe webhook](../ARCHITECTURE.md#stripe-webhooks)
at `/api/stripe/webhook` to receive these events.

- For credits, enable `checkout.session.completed`,
  `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`
  and `invoice.payment_succeeded`. Without delayed success events, paid top-ups
  can miss their credits.
- For Redis subscription status, enable `customer.subscription.created`,
  `customer.subscription.updated`, `customer.subscription.deleted`,
  `customer.subscription.paused`, `customer.subscription.resumed`,
  `customer.subscription.pending_update_applied`,
  `customer.subscription.pending_update_expired`,
  `customer.subscription.trial_will_end`, `invoice.paid`,
  `invoice.payment_failed`, `invoice.payment_action_required`,
  `invoice.upcoming` and `invoice.marked_uncollectible`.

For payments pending during rollout, compare Stripe PaymentIntent statuses
with `credit_transactions.reference_id` in a read-only check. Flag failed
payments with existing grants for manual review. Failure events do not
reverse earlier grants.

### Monitoring, analytics, and support

- `SENTRY_AUTH_TOKEN`
- `SENTRY_ORG`
- `SENTRY_PROJECT`
- Set `E2E_TEST_MODE=true` before building and starting a Playwright test
  server. The build disables browser Sentry and omits the CSP
  `upgrade-insecure-requests` directive so WebKit can load assets over HTTP.
  At runtime the flag enables test fixtures and disables server and edge
  Sentry. Keep the flag unset on Vercel. `VERCEL_ENV=production` disables
  E2E mode.
- `AXIOM_TOKEN`
- `NEXT_PUBLIC_POSTHOG_KEY`
- `NEXT_PUBLIC_POSTHOG_HOST`
- `NEXT_PUBLIC_CRISP_WEBSITE_ID`

For [conversion tracking](../ARCHITECTURE.md#conversion-analytics), replay a paid event in test mode and check that PostHog counts one payment
after deduplication.

### Notifications and background jobs

- `TELEGRAM_WEBHOOK_URL`
- `CRON_SECRET`: authenticates both Vercel schedule endpoints.
  In production both return 500 until it is set.
- `INNGEST_EVENT_KEY`
- `INNGEST_SIGNING_KEY`
- `INNGEST_BASE_URL`

[`apps/web/vercel.json`](../apps/web/vercel.json) defines two Vercel Schedules
that send `GET` requests with `Authorization: Bearer <CRON_SECRET>`.
See [Vercel's path target documentation](https://vercel.com/docs/schedules/handle-runs#path-targets).

| Schedule              | Endpoint                           | UTC cadence      |
| --------------------- | ---------------------------------- | ---------------- |
| `daily-stats`         | `/api/daily-stats`                 | Daily at 07:00   |
| `call-analysis-batch` | `/api/call-sessions/analyze/batch` | Every 15 minutes |

After production deployment, open **Schedules** in the `sexyvoice` project.
Confirm both schedules are active, the legacy Cron Jobs list is empty, and
the next scheduled runs succeed in the execution history. Vercel starts each
run within its [jitter window](https://vercel.com/docs/schedules/concepts#jitter).

### Speech generation preview

Use an isolated Supabase project with the speech generation migrations applied
and public catalog voices available to the test accounts. The endpoint is
disabled in production. Sync the Vercel Preview deployment to an Inngest branch
environment with its event and signing keys. If Deployment Protection is
enabled, configure Inngest's
[Vercel automation bypass](https://www.inngest.com/docs/durable-execution/deploying-functions/platforms/vercel#bypassing-deployment-protection).

- `SPEECH_GENERATION_TEST_USER_IDS` is a comma-separated list of test account UUIDs.
  Set it in Preview or local development.
- `R2_SPEECH_GENERATION_BUCKET_NAME` names a private test bucket. Grant the app's
  R2 credentials read and write access. Keep public access disabled and set a
  short lifecycle on the bucket for test artifacts, including segments and MP3s.
- Use test credentials for the providers you want to exercise.
  Set `GOOGLE_GENERATIVE_AI_API_KEY` for Gemini, `XAI_API_KEY` for Grok,
  and `REPLICATE_API_TOKEN` for Orpheus.

Submit a four-minute script for each provider through the
[internal endpoint](../ARCHITECTURE.md#speech-generation-preview). Check the HTTP
response before the job completes, close the client, and use the job ID
to trace the Inngest run. Inspect its segment steps and final MP3 duration,
listen to the joins and ending, and record elapsed time and assembly memory.

### Promotions and banners

- `NEXT_PUBLIC_PROMO_ENABLED`: enables promo banners, bonus-credit pricing, and
  promo metadata, not announcement banners.
- `NEXT_PUBLIC_ACTIVE_PROMO_BANNER`: promo ID from the banner registry and
  localized messages; requires `NEXT_PUBLIC_PROMO_ENABLED=true`. When unset or
  empty, no promo banner is selected; bonus-credit pricing remains controlled by
  the promo flag.
- `NEXT_PUBLIC_ACTIVE_ANNOUNCEMENT_BANNER`: announcement ID, independent of the
  promo flag.
- `NEXT_PUBLIC_PROMO_ID`
- `NEXT_PUBLIC_PROMO_THEME`
- `NEXT_PUBLIC_PROMO_COUNTDOWN_END_DATE`
- `NEXT_PUBLIC_PROMO_BONUS_STARTER`
- `NEXT_PUBLIC_PROMO_BONUS_STANDARD`
- `NEXT_PUBLIC_PROMO_BONUS_PRO`

## Deployment constraints

### Supabase

Verify migration compatibility and generated types before deploying code that
uses a changed schema. Keep privileged keys server-only and preserve RLS.
Application auth, retry, and cookie behavior is documented under
[Supabase access boundaries](../ARCHITECTURE.md#supabase-access-boundaries).

#### Profile privacy migration

Deploy the service-role Stripe customer lookup and ID writer before an operator applies
`20261118160059_restrict_profile_access.sql`. It removes public profile reads
and replaces blanket profile grants with owner read and avatar-only update access plus
privileged server access. Profile creation and email/Stripe identity updates
are not granted to clients. It applies to existing databases and fresh installs;
no email data is rewritten. Other tables' legacy bootstrap defaults are unchanged.

After applying locally with `supabase migration up --local --workdir apps/web`,
run `pnpm test:db`. Verify signed-out profile requests are denied, signed-in
users see only their own profile, and signed Stripe webhooks still resolve the
customer's profile without a user session. Production migration application
remains a human-operated step.

#### Local Supabase versions and data

`apps/web/supabase/config.toml` selects Postgres 17 and the local project ID
`sexyvoice.ai-pg17`. Run local CLI commands with `--workdir apps/web` from the
repository root. The project ID selects Docker resources; it does not change
which hosted project is linked.

The retained `supabase_db_sexyvoice.ai` volume contains Postgres 15 data. Do not
start it with Postgres 17 or delete it with `stop --no-backup` or Docker volume
pruning. Migration `20261228121052` activates both Sunday jobs locally too.
Check `cron.job` after restoring a database and follow the
[cleanup runbook](database-cleanup.md#first-run) to pause pruning.
See the [local upgrade record](../.agents/notes/implemented/operations/2026-09-30-local-postgres-17-upgrade.md)
for backup locations, verification, and restore caveats.

#### Supabase upgrade maintenance windows

Prefer Saturday 10:00–12:00 UTC; use Wednesday 09:00–11:00 UTC as the
alternative. These are recommended windows, not a scheduled upgrade. Keep UTC
as the scheduling reference: CEST is UTC+2 and CET is UTC+1.

| Priority    | Window (UTC)          | CEST / CET                | Average usage events, 8 weeks / latest 4 |
| ----------- | --------------------- | ------------------------- | ---------------------------------------- |
| Preferred   | Saturday 10:00–12:00  | 12:00–14:00 / 11:00–13:00 | 12.4 / 9.3                               |
| Alternative | Wednesday 09:00–11:00 | 11:00–13:00 / 10:00–12:00 | 14.0 / 14.5                              |

The 2026-09-30 assessment used read-only Supabase CLI queries for eight complete
weeks, August 5–September 29, with a separate September 2–29 comparison. Counts
cover each full two-hour window. Saturday had 4–25 usage events and 0–1
overlapping calls per window; Wednesday had 7–27 events and 0–3 overlapping
calls. Average distinct usage users were 5.1 and 5.3, respectively.

These figures measure recorded product usage, including external API TTS, not
all HTTP requests or database load. Failed attempts may be absent. Recheck
recent activity before scheduling; neither window guarantees zero traffic.

Before upgrading:

- Review the [Supabase upgrade guidance](https://supabase.com/docs/guides/platform/upgrading),
  Dashboard eligibility warnings, and project-specific downtime estimate.
  Reserve two hours for the operation and verification, not as an estimate of
  database downtime. Extend the window if the Dashboard estimate requires it.
- Confirm a recent usable backup and notify users of the scheduled outage.
- Check scheduled jobs. Database audio cleanup runs at 03:17 and 03:47 UTC,
  outside both windows. The Vercel schedules documented under
  [Notifications and background jobs](#notifications-and-background-jobs)
  include call-analysis batching every 15 minutes, which overlaps either window.
  Plan for interrupted runs and verify queue recovery afterward.
- After upgrading, verify sign-in, generation, credit balances, external API
  requests, and calls; check logs for errors and slow queries. Follow the
  [deployment verification](#deployment-verification) precautions for production
  tests.

### Sentry

`apps/web/next.config.js` configures org `sexyvoiceai`, project `sexyvoice-ai`,
and the `/monitoring` browser tunnel. Source maps upload only when
`VERCEL_ENV=production`; do not expect uploads from preview deployments.
Confirm the production build uploads maps and that the tunnel reaches Sentry.

`pnpm-workspace.yaml` pins `@opentelemetry/api` to one version for every
OpenTelemetry consumer. Sentry's `suppressTracing` keeps the SDK's own envelope
uploads out of traces only when all of them share that copy. As a backstop, the
server and edge configs drop `http.client` spans to
`*.sentry.io/api/<id>/envelope/` through `ignoredServerSpans` in
`apps/web/lib/sentry/server-filters.ts`. The filter only protects Sentry's span
quota; context propagation still breaks if a second copy returns. After a
release that touches Sentry or OpenTelemetry packages, check that
`pnpm why -r @opentelemetry/api` lists a single version and that Sentry's span
usage shows no `http.client` transactions to the ingest host.

For crashes and per-event browser/device details, use
[Sentry issue triage](../scripts/README.md#sentry-issue-triage). For handled
Gemini failures, use the [application-log investigation](../scripts/README.md#2-correlate-sentry-application-logs).
Neither requires muting or resolving issues as a deployment check.

#### Supabase tracing

The web app uses Sentry's built-in Supabase instrumentation with
`sendOperationData: false`. The browser, server, admin, and middleware factories
call `instrumentSupabase` from `apps/web/lib/supabase/tracing.ts`. Each new client
needs instrumentation because auth wrapping is per instance. Trace sampling is
10% in all three Sentry configs; server and edge reporting require production
`NODE_ENV` and stay off when `E2E_TEST_MODE=true`.

On Node, Sentry owns the OpenTelemetry tracer provider. Keep its automatic
setup enabled and preserve `ignoredServerSpans` alongside the privacy hooks.
The shared OpenTelemetry API pin and envelope filter are described above.

Sentry owns outgoing trace propagation to Supabase. Node and browser configs
enable `propagateTraceparent: true`; the browser allowlist includes only
same-origin requests and the configured `NEXT_PUBLIC_SUPABASE_URL` origin.
Sentry does not replace trace headers a request already carries. Do not also
enable Supabase's `tracePropagation` option or import its `/tracing` runtime: two
propagation layers can attach different parent span IDs to the same request.
Server-side Sentry propagation retains its default outbound targets.

Keep the automatic HTTP spans alongside database spans. They provide coverage
for Auth, Storage, HEAD requests, and RPCs. Sentry's Supabase instrumentation does
not reliably provide RPC-specific database spans; RPC HTTP spans remain useful.
The shared trace ID can correlate requests with Supabase API Gateway logs. An
unsampled request can still carry a trace ID, without a stored Sentry trace.
Sentry can send baggage on unsampled requests.

`apps/web/lib/sentry/supabase-privacy.ts` sanitizes Supabase integration spans,
breadcrumbs, automatic errors, and matching HTTP telemetry before Sentry sends
them, in every runtime:

- Query filters and mutation bodies are excluded. HTTP URLs lose credentials,
  query strings, and fragments.
- Automatic Supabase errors retain trace correlation and approved error codes,
  but discard free-form messages, stacks, and extra error contexts.
- Table/schema names, URL paths, timings, and span status remain visible. Do not
  put secrets in object paths or identifiers.
- Manually captured exceptions, console logs, Replay, attachments, and arbitrary
  scope data are outside this policy. It is not a general telemetry scrubber.

The app has no Edge routes; Next.js 16 Proxy runs on Node. Before introducing an
Edge route, revisit W3C propagation: Sentry's WinterCG fetch integration through
10.75.2 does not honor `propagateTraceparent`. The edge config still includes
privacy hooks and supports Supabase spans, but does not promise W3C headers.

For deployment verification, inspect a normal dashboard Supabase request in the
browser network panel for `traceparent`, `sentry-trace`, and `baggage`. Confirm
that its trace ID matches a sampled Sentry trace and Supabase API Gateway logs.
If browser calls to Supabase Edge Functions are added, their CORS allowlist must
include `traceparent`, `tracestate`, `baggage`, and `sentry-trace`. No log drain is
configured by this integration.

### Vercel Firewall

The custom rule "Challenge form pages" shows the Vercel Security Checkpoint on
`/<lang>/signup`, `/<lang>/reset-password`, `/<lang>/report-abuse`,
`/auth/signup`, and `/api/report-abuse`. It targets a form-filling crawler that
runs real Chrome and submits signups, password resets, and voice misuse
reports. A passed checkpoint lasts one hour per browser. Inspect it with
`vercel firewall rules list`; remove it with `vercel firewall rules remove`
followed by `vercel firewall publish`.

Keep the Bot Protection managed ruleset on Log. It flags external API v1
clients (`sexyvoice-cli`, curl, Supabase Edge), the `pg_net` call to
`/api/call-sessions/analyze`, and about one in eight signed-in dashboard
visitors, so Challenge would break the API and interrupt paying users.

## Live call smoke test in CI

The [Live call smoke test](../.github/workflows/live-call-smoke.yml) runs on
demand in GitHub Actions. It starts the app, Supabase, and LiveKit on the runner,
then dispatches the pinned SexyCall worker. Grok realtime is the only hosted
service the test requires. See [local run instructions](../apps/web/e2e/E2E_TEST_PLAN.md#live-call-smoke-test).

Create the `Live Call Smoke` GitHub environment and add these Actions secrets:

- `SEXYCALL_READ_TOKEN` is a GitHub token with contents read access to the
  private `gianpaj/sexycall` repository.
- `XAI_API_KEY` is a dedicated key that can make Grok realtime calls.

Once the workflow is on the default branch, select **Live call smoke test**
under Actions and choose **Run workflow**. If the run fails, download the
`live-call-smoke` artifact for Playwright output and the redacted worker log.

## Deployment verification

Verify the deployed commit and target environment before testing. Use test
accounts and avoid paid provider calls or production writes unless explicitly
intended.

| Changed integration  | Verify                                                                                                 |
| -------------------- | ------------------------------------------------------------------------------------------------------ |
| Authentication       | Sign-in and OAuth redirects, refreshed session cookies, Supabase URL and key configuration             |
| Credits and payments | Stripe webhook configuration, correct price IDs, and balance display for the affected flow             |
| TTS or cloning       | Provider credentials and quotas, route errors in Sentry, R2 upload and playback on preview             |
| LiveKit              | `/api/call-token` token issuance, room connection, and agent name/dispatch matching the deployed agent |
| External API         | API-key authentication, Redis/rate limiting, dedicated R2 bucket/public URL, and Axiom request logs    |
| Storage              | Correct bucket and endpoint, object access, browser CORS, and playback/downloads                       |
| Docs                 | Custom domain, generated API reference, and links for changed endpoints                                |

Check Vercel runtime logs and Sentry for new errors after deployment. Validate
auth, payments, storage, and API keys after rotating secrets used by those flows.

Without the Vercel MCP, use the CLI from outside the repo, which is not linked:

```bash
vercel inspect <preview-alias> --scope gianpaj   # find the deployment ID
vercel logs -p sexyvoice --scope gianpaj --deployment <dpl_id> \
  --since 2h --status-code 500 -x               # runtime errors
vercel redeploy <deployment-url> --scope gianpaj # pick up env changes
vercel env ls --project sexyvoice --scope gianpaj # names only
```

Reusing the build cache on redeploy still picks up changed variables.

Do not call production `/api/daily-stats` as a smoke test: it sends a Telegram
message. See [daily-stats verification](../apps/web/app/api/daily-stats/README.md#verification)
for read-only checks and [local benchmarking](../apps/web/app/api/daily-stats/README.md#local-benchmarking)
for timing comparisons.

## Weekly TTS analysis

Apply these migrations in order before submitting a batch or enabling the schedule.

1. `20261228154533_schedule_tts_analysis.sql`
2. `20261228162718_speed_up_tts_queue.sql`
3. `20261228164905_limit_tts_batch_claims.sql`

Check that production has `XAI_API_KEY` and the existing Supabase admin and Inngest
credentials. Verify that Inngest lists `submit-weekly-tts` and `collect-tts`
on the production app. Follow the [checkpoint import and activation steps](../scripts/README.md#weekly-schedule-and-manual-collection)
before enabling automatic submissions. Confirm that the approved privacy
terms cover sending customer scripts to xAI for product research. Preview
deployments skip both jobs.

## Call transcript analysis

Apply the call-analysis queue migration before deploying the batch drain.
Verify `CALL_SUMMARY_SECRET`, `CRON_SECRET`, and `XAI_API_KEY` in the target
environment. See [the analysis flow](../ARCHITECTURE.md#call-transcript-analysis)
for queue ownership, retries, and failure handling.

Release checks:

- Check the drain response and `Call analysis batch drain:` log for
  reconciled batches and new submissions.
- A batch still unsettled 24 hours after submission is reported to Sentry as
  `Call analysis batch appears stuck`; inspect it in the xAI console.
- See [investigate failed analyses](../scripts/README.md#investigate-failed-analyses)
  for queue queries and backfill recovery.
- Emergency bypass: set `CALL_ANALYSIS_REALTIME=true` to analyse inline in the
  webhook (synchronous Grok call, realtime pricing) while the batch path is
  investigated. Local debugging can use the scripts' `--realtime` flag.

## Gemini 3.8 catalog rollout

`gpro38` uses Gemini 3.8 Flash TTS on both dashboard and external API routes.
Deploy application support before adding its catalog rows. Existing voice rows
keep their model assignments. Provider costs use the dated standard rates in
`apps/web/lib/api/pricing.ts`; historical recovery uses `usage_events.occurred_at`.

Generate previews locally, review them in `listen.html`, and use the separate R2
uploader before preparing executable catalog SQL. See the
[sample workflow](../scripts/README.md#gemini-38-voice-samples) for commands,
manifest verification, and the bucket-root filename convention. The initial
28 catalog entries have `is_public = false`. Deploy `gpro38` route support and
the display-name mapping before using these voices or enabling public access.
