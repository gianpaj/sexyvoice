# Coding Assistant Guidelines

This is the repo-specific operating guide for SexyVoice.ai. Keep it short:
put durable agent rules here, and move product or architecture detail to linked
docs (`README.md`, `ARCHITECTURE.md`, `docs/devops.md`).

Use [GLOSSARY.md](./GLOSSARY.md) for domain names and definitions.

Nested guidance:

- `apps/docs/AGENTS.md` - rules specific to the Fumadocs docs app. The
  closest `AGENTS.md` to the file you are editing takes precedence.

## Task Completion Requirements

- For changes limited to repository Markdown documentation, format only the changed
  files with `pnpm exec prettier --write <files>` and run `git diff --check`.
  Skip `pnpm fixall`, `pnpm type-check`, and tests for those changes. Deployed
  Markdown/MDX content is not covered by this exception.
- For other changes, `pnpm fixall` and `pnpm type-check` must pass.
- When you touch the web app's tests or shared code, also run `pnpm test`
  (or the focused file) and make sure the suite is green.
- When you change Supabase migrations or pgTAP tests, apply pending migrations
  to the local database with `supabase migration up --local`, then run
  `pnpm test:db`.

## Mandatory Rules

- Read relevant files before changing code. Follow existing patterns and keep
  edits scoped.
- When writing or changing a test, run the test file or the smallest relevant
  suite. Run broader tests when the change affects shared behavior.
- Never run interactive watch commands (`pnpm test:watch`, `pnpm test:ui`,
  `vitest --watch`) from agent shells. Wrap full test suites or potentially
  long commands in `timeout -k 5s <seconds> ...` (never inside `$()` command
  substitution, which blocks if an orphaned child keeps stdout open) so a hung
  process cannot stall an agent indefinitely.
- When asked to work "step by step," keep working. Only pause when blocked or
  looping.
- Database writes are local only: every Supabase command that changes schema
  or data must pass `--local`. Never run `supabase db push` or `supabase link`,
  or pass `--remote`, `--linked`, `--project-ref` or `--db-url` to a write. Only
  the user changes production, even when a change looks safe. If the target is
  unclear, stop and ask.
- Apply a migration with the migration commands, not by running its SQL with
  `supabase db query` or other ad hoc SQL. Run directly, the change lands but
  the migration history does not record it. For the linked project, offer the
  user `supabase db push --remote` instead of running it.
- Do not revert user changes unless the user explicitly asks.
- Follow the validation scope in Task Completion Requirements before committing.
- When UI behaviour changes, grep `apps/web/e2e/` and
  `apps/web/e2e/E2E_TEST_PLAN.md` as well as the unit tests; unit tests mock
  what Playwright exercises.
- Pass explicit file paths to `biome check --write --unsafe`; without paths it
  rewrites files across the whole app.

## Maintainability

Long term maintainability is a core priority. If you add new functionality, first check if there is shared logic that can be extracted to a separate module.
Duplicate logic across multiple files is a code smell and should be avoided. Don't be afraid to change existing code.
Don't take shortcuts by just adding local logic to solve a problem.

## Monorepo Layout

- Web app package: `apps/web` (`@sexyvoice/web`).
- Fumadocs docs app: `apps/docs` (`@sexyvoice/docs`) - deployed to
  `docs.sexyvoice.ai`.
- Operational one-off scripts: `scripts` (`@sexyvoice/scripts`). See
  `scripts/README.md` for commands and safety rules.
- Scripts load shared web modules through Node type stripping. Those modules
  use relative imports with `.ts` extensions and no `@/` aliases. Under
  `tsx` they load as CommonJS, so the script default-imports the module and
  destructures it.
- Workspace config: `pnpm-workspace.yaml` (declares `apps/*`, `packages/*`,
  and `scripts`, plus the shared dependency `catalog:`).
- Root commands are orchestrated with Turborepo (`turbo.json`).

## Project Snapshot

SexyVoice.ai is a Next.js 16, React 19, TypeScript 5.9, Supabase, and
Tailwind CSS 4 app for speech generation, voice cloning, audio tools, and
LiveKit-powered AI voice calls.

Core integrations: Supabase, Cloudflare R2, Upstash Redis, Replicate, fal.ai,
Google Generative AI, xAI Grok TTS, LiveKit, Stripe, Sentry, PostHog, Axiom,
Contentlayer2, Inngest, and `next-intl`.

Supabase access uses `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for browser clients
and `SUPABASE_SECRET_KEY` for privileged server operations. Email confirmation
requires `OAUTH_CALLBACK_MARKER_SECRET` or its `API_KEY_HMAC_SECRET` fallback
for browser-bound pending confirmation signatures.

**Production calls run in [SexyCall](https://github.com/gianpaj/sexycall), a
separate Python repository.** Start there for call behavior, greetings,
memory, voice providers and metering. SexyVoice owns the call UI, character
selection, token issuance and text chat.

[The JS worker](apps/voice-agent-experiment/README.md) runs only in local
development against isolated Supabase. Edit it for the experiment or when
shared chat behavior changes.

Runtime and tooling:

- Node.js `24.x` (see `engines.node` in each `package.json`).
- Package manager: `pnpm@11.16.0` (see `packageManager`). Always use `pnpm`,
  never `npm` or `yarn`.
- Type checks run on the TypeScript native preview (`tsc --noEmit`).

## High-Value Paths

- `apps/web/app/[lang]/` - localized App Router pages and layouts.
- `apps/web/app/api/` - route handlers, including dashboard APIs and external API v1.
- `apps/web/components/` - reusable UI and feature components.
- `apps/web/hooks/` - client hooks, including LiveKit call state.
- `apps/web/lib/api/` - external API v1 auth, schemas, rate limits, errors, logging,
  pricing, and OpenAPI generation.
- `apps/web/lib/i18n/` and `apps/web/messages/*.json` - locale config, navigation, and copy.
- `apps/web/lib/supabase/` - Supabase clients, typed queries, and admin access.
- `apps/web/lib/storage/` - Cloudflare R2 upload/delete helpers.
- `apps/web/supabase/migrations/` - database migrations.
- `apps/web/tests/` - Vitest tests and utilities; Playwright e2e tests under
  `apps/web/e2e/` (run with `pnpm --filter @sexyvoice/web test:e2e`).
  Keep `E2E_TEST_MODE` unset on Vercel. See [the deployment guide](./docs/devops.md#monitoring-analytics-and-support)
  for the flag's effects on Sentry and the test server's CSP.
- `apps/docs/` - Fumadocs docs app (Next.js + `fumadocs-ui` + `fumadocs-mdx`).
  Content lives in `apps/docs/content/`; OpenAPI docs are generated by
  `apps/docs/src/scripts/generate-docs.mts`.
- `ARCHITECTURE.md` - high-level architecture overview.
- `docs/devops.md` - deployment configuration and release verification.
- `apps/web/tests/README.md` - testing details.
- `docs/changelog-format.md` - changelog rules.
- `.cursor/rules/` - database function and migration rules.

## Common Commands

```bash
pnpm dev                 # Start the web app dev server (filtered to @sexyvoice/web)
pnpm build               # Production build (all apps via Turborepo)
pnpm test                # Run all Vitest tests once (non-watch)
pnpm test:db             # Run Supabase pgTAP tests against the local database
pnpm --filter @sexyvoice/web test <file>      # Run a focused test file once (omit `--`; pnpm passes `--` through to Vitest, which ignores filters after it)
pnpm --filter @sexyvoice/web test:e2e         # Run Playwright e2e tests
pnpm test:coverage       # Vitest coverage for the web app (single run)
pnpm test:ui             # Vitest UI for the web app (interactive watch)
pnpm test:watch          # Vitest watch mode for local interactive development (do not run from non-interactive agents)
pnpm type-check          # TypeScript checks (tsc)
pnpm lint                # Biome lint check for web and docs
pnpm format              # Biome format check for web and docs
pnpm fixall              # Apply Biome format, lint, and assist fixes
pnpm check-translations  # Validate message key parity across locales
pnpm build:content       # Build MDX content (Contentlayer2) for the web app
pnpm changeset           # Add a Changeset for a user-facing PR
pnpm changesets:validate # Validate pending changelog Changesets
pnpm changelog:generate  # Regenerate dashboard data from Changelog.md
pnpm release:prepare     # Consume Changesets into a release changelog entry
pnpm knip                # Find unused files, exports, and dependencies
```

Use package filters when you only want one app, e.g.
`pnpm --filter @sexyvoice/web dev` or
`pnpm --filter @sexyvoice/docs dev`.

## Code Style

- Use Biome formatting and linting from `biome.jsonc` (root) and
  `apps/docs/biome.json` (docs app).
- Use 2-space indentation, single quotes, and the repo's import ordering.
- Keep TypeScript strict. Use `import type` and `export type` where appropriate.
- Follow React Server Component patterns in App Router code.
- React Compiler is enabled in `apps/web/next.config.js`. Do not add or restore
  `useMemo`, `useCallback`, or similar memoization only because a generic code
  review suggests it. Prefer simpler code unless manual memoization is required
  for correctness, third-party identity semantics, or a profiler-backed
  performance issue.
- Keep `apps/web/components/ui/` as close to the shadcn/ui install as
  possible, so upstream fixes can be pulled and our edits reapplied. Limit
  edits there to small class changes that every use needs, such as the menu
  item cursor. Put larger behaviour in a wrapper component or at the call
  site.
- Show paid features to free users disabled, next to `UpgradeCrown`, rather
  than hiding them. It links to the plans, so touch screens reach them too.
- Check UI changes signed in as both a free and a paid user; the two see
  different controls.
- Use kebab-case for files, PascalCase for components, lowercase hyphenated API
  route segments, and snake_case for database names.
- Shared dependency versions are pinned via the pnpm `catalog:` in
  `pnpm-workspace.yaml`; prefer `"catalog:"` over hard-coded versions when
  adding a dependency that is already cataloged.

## Internationalization

- UI copy must use `next-intl`; do not hardcode user-facing English strings.
- Supported website locales: `en`, `es`, `de`, `da`, `it`, `fr`.
- Async Server Components use `getTranslations()` for UI text.
  Non-async components can use `useTranslations()`, including on the server.
- Prefer passing server-translated labels or content to Client Components
  when practical. For translations within Client Components, use
  `useTranslations()` from `next-intl`.
- For raw message data, use `getMessages()` on the server,
  `useMessages()` in Client Components, or `t.raw()` for a specific key.
  Raw access does not process ICU interpolation or plurals.
- Client components use `useTranslations()` from `next-intl`.
- Use locale-aware navigation exports from `apps/web/lib/i18n/navigation.ts`, not raw
  Next.js navigation helpers.
- Add or update keys in every `apps/web/messages/*.json` file and run
  `pnpm check-translations` for user-facing copy changes.
- Match the form of address of the section you edit: German, for example,
  uses `du` in some sections and `Sie` in others.
- Voice cloning copy says "your voice" or mentions the rights to a voice, and
  gives the minimum as 10 seconds (`CLONE_MIN_AUDIO_SECONDS`).

## Supabase and Database

- Derive database row types from the generated `Tables<'table_name'>` types in
  `apps/web/lib/supabase/types.d.ts`. Use `Pick` for selected columns rather than
  repeating field types, so enums and nullability stay aligned with the schema.
  Keep names close to the tables, such as `UsageEvent`, `CallSession`, and
  `CreditTransaction`. Use separate types for calculated results and joined
  relation shapes.

- Use the SSR client from `apps/web/lib/supabase/server.ts` for session-scoped server
  code.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is safe for browser clients; RLS still
  controls their database access.
- Use `createAdminClient()` only for server-side operations that require
  `SUPABASE_SECRET_KEY`. This key bypasses RLS; never expose it to clients or
  place it in an environment variable with a `NEXT_PUBLIC_` prefix.
- Keep RLS in mind for all table access.
- Database functions should default to `SECURITY INVOKER`, set
  `search_path = ''`, and use fully qualified names.
- Migration files use `YYYYMMDDHHmmss_description.sql`.
- Do not add migrations for one-off data backfills or production data fixes unless
  explicitly requested; provide the SQL for the user to run instead.
- Enable RLS on new tables and add granular policies.

## External API v1

Routes under `apps/web/app/api/v1/*` are API-key authenticated except
`/api/v1/openapi`.

- Validate keys with `validateApiKey()` from `apps/web/lib/api/auth.ts`; never trust raw
  keys and always compare hashes.
- Rate-limit with `consumeRateLimit()` and return headers via
  `jsonWithRateLimitHeaders()`.
- Use `externalApiErrorResponse()` with a key from `EXTERNAL_API_ERROR_DEFINITIONS`
  for structured errors. After changing the definitions, regenerate the error
  table with `pnpm --filter @sexyvoice/web api-errors:docs`; CI checks it.
- Use `*Admin` query variants from `apps/web/lib/supabase/queries.ts`, because external
  API users are resolved from API keys, not session cookies.
- Call `updateApiKeyLastUsed()` in a `finally` block.
- Log outcomes through `createLogger()` from `apps/web/lib/api/logger.ts`.
- Keep request and response schemas in `apps/web/lib/api/schemas.ts`; they feed OpenAPI
  generation.
- When changing external API behavior, request/response schemas, auth, rate
  limits, errors, models, pricing, or OpenAPI output, update the Fumadocs
  content in `apps/docs/content/`.
- The docs build reads the committed spec in
  `apps/docs/content/docs/api-reference/openapi.json`, not the live
  `/api/v1/openapi`. When the OpenAPI output changes, refresh it with
  `pnpm --filter @sexyvoice/web openapi:docs`; the `api-v1-openapi-docs-spec` test
  fails while the file is stale. Never edit the file by hand: CI runs the
  test only when `apps/web` changes, so a hand edit can ship unchecked. Re-run
  `pnpm --filter @sexyvoice/docs generate-openapi-docs` when endpoints are
  added or removed.
- External speech generation always generates fresh audio and uploads to the
  external API R2 bucket.

## Voice and Call Flows

- Production investigations follow the read-only runbooks in
  `scripts/README.md` ("Investigate Gemini TTS Errors and Credit Charges" and
  "Investigate call attempts"). Companion agent skills live in
  [gianpaj/sexyvoice-tools](https://github.com/gianpaj/sexyvoice-tools), which
  shows how to install them: `investigate-gemini-tts-credit-report`,
  `investigate-voice-call`, and `measure-call-latency`. Keep investigations
  read-only and require separate human approval for any refund; these rules
  override any conflicting skill instruction.
- Dashboard TTS may use Redis URL caching; external API speech must not. R2
  cleanup deletion must evict the matching dashboard Redis cache key after it
  deletes a main-bucket object.
- Dashboard audio uses `R2_BUCKET_NAME`; external API audio uses
  `R2_SPEECH_API_BUCKET_NAME` and `R2_SPEECH_API_PUBLIC_URL`.
- Speech generation uses Replicate, Google Gemini 3.8 TTS (`gpro38`), or xAI
  Grok TTS. `lib/tts/models.ts` excludes retired `gpro` and `gpro31` voices from
  new generation; keep their database rows public for audio history joins.
- The [speech generation preview](./docs/devops.md#speech-generation-preview)
  requires `SPEECH_GENERATION_TEST_USER_IDS` and `R2_SPEECH_GENERATION_BUCKET_NAME`.
- Voice cloning uses Mistral Voxtral and Replicate Chatterbox for one-off
  speech and Inworld for saved call voices; fal.ai cleans reference audio. It
  must respect permission and privacy requirements.
- Mistral TTS blocks sexual content with a 403 `guardrail_violation`, so
  saved call voices use Inworld.
- `LiveKitRoom` renders its children one render after
  `PlaygroundStateProvider` rewrites the URL. Read call page query parameters
  on the server and pass them to `CallExperience`.
- LiveKit call tokens resolve character prompts server-side. Predefined prompt
  text must never be exposed to the client. See the
  [call flow](ARCHITECTURE.md#real-time-ai-voice-calls).
- `LIVEKIT_AGENT_NAME` defaults to `sexycall` and must match the deployed
  worker's registered agent name. See `docs/devops.md` for dispatch setup.
- Deploy the SexyCall agent before
  merging a web change that depends on it.
- Saved call voices use Inworld. The web app needs access to the same Inworld workspace as the SexyCall
  agent. See `ARCHITECTURE.md` for saved voices and `docs/devops.md` for setup.
- Keep [call transcript analysis](./ARCHITECTURE.md#call-transcript-analysis)
  asynchronous. `scripts/` imports the shared modules in `apps/web/lib/ai/`
  through Node type stripping. Use relative imports with `.ts` extensions in
  those modules.

### Voice chat

See the [voice chat deployment guide](docs/devops.md#python-calls-and-nextjs-chat).

`NEXT_PUBLIC_SITE_URL` supplies an additional dev hostname and the exact
allowed origin for the internal call-token route behind an HTTPS proxy.
Remote browser tests also need a reachable `NEXT_PUBLIC_SUPABASE_URL`;
localhost addresses refer to the browser's device. Setup belongs in the
[JS call runbook](apps/voice-agent-experiment/README.md#access-from-another-device).

The internal `/dashboard/voice-spike` chat uses `XAI_API_KEY` in Next.js
and requires a loopback Supabase API. Set `VOICE_CHAT_LOCAL_SUPABASE_URL`
to that API when the browser uses a Tailnet proxy.

The JS browser demo at `/{lang}/dashboard/voice-spike` is local only and uses
the `sexyvoice-voice-chat` worker. Enable that worker with
`VOICE_CHAT_WORKER_ENABLED=true` and configure the test LiveKit project, xAI,
Inworld, and local Supabase credentials.
See the [JS call runbook](apps/voice-agent-experiment/README.md).

## Voice misuse reports

- Keep `RESEND_API_KEY` and `RESEND_FROM_EMAIL` server-only. See
  [report email setup](./docs/devops.md#voice-misuse-reports).

## Crisp support relay

- `/api/internal/crisp/webhook` relays Crisp visitor messages to Grok Bot. Keep
  `CRISP_WEBHOOK_SECRET`, `CRISP_WEBHOOK_TOKEN`, `CRISP_WEBSITE_ID`,
  `GROK_BOT_CRISP_WEBHOOK_URL`, and `GROK_BOT_CRISP_WEBHOOK_SECRET`
  server-only. See [the relay setup](./docs/devops.md#crisp-support-relay).

## Banners

- Banner definitions live in `apps/web/lib/banners/registry.ts`.
- Banner resolution lives in `apps/web/lib/banners/resolve-banner.ts`.
- Promo banners require `NEXT_PUBLIC_PROMO_ENABLED=true` and an explicit
  `NEXT_PUBLIC_ACTIVE_PROMO_BANNER`. An unset or empty selection shows no promo
  banner; do not add an implicit campaign fallback.
- Banner dismissal writes a client-side cookie through
  `apps/web/lib/cookies.ts` from `apps/web/components/banner.tsx`.
- Localized copy lives under `promos` or `announcements` in every
  `apps/web/messages/*.json` file.
- Promo setup guidance lives in `.agents/skills/promo-banner/SKILL.md`.
- Only one banner should be visible at a time.

## Documentation Rules

- Read `.agents/product-marketing.md` before writing or revising headlines,
  body copy, CTAs, or other marketing content; follow its positioning,
  brand voice, and product claim guidance.
- For commits that change only repository documentation, such as `AGENTS.md`,
  `README.md`, `ARCHITECTURE.md`, `docs/`, `plans/`, or `.agents/notes/`, append
  `[skip deploy]` to the commit subject so both Vercel projects skip deployment.
  Do not use the marker when the commit also changes runtime code or deployed
  content.
- Update docs when changing APIs, workflows, environment variables, or
  operational behavior.
- For environment variable changes, update `AGENTS.md`, `README.md`,
  `apps/web/.env.example`, and `docs/devops.md` in the same change.
- Keep `docs/devops.md` limited to deployment configuration, infrastructure,
  secrets, and release verification. Put application behavior in
  `ARCHITECTURE.md` or an existing feature README, and investigation procedures
  in `scripts/README.md`. Link to the canonical document rather than duplicating it.
- Follow `docs/changelog-format.md` for `Changelog.md`; treat changelog edits as
  release-only documentation work with no `Unreleased` section.
- Blog content lives in `apps/web/posts/` and is processed by Contentlayer2.
- Public product docs live in `apps/docs/content/` and are processed by
  Fumadocs MDX.

## Security Notes

- Validate and sanitize API inputs.
- Preserve structured error handling and status codes.
- Protect Supabase secret keys, API key hashes, payment data, and generated
  audio access.
- Respect voice rights and user privacy when working on cloning, public/private
  voices, retention, or moderation.

## Pull Requests

See [Claude PR reviews](docs/devops.md#claude-pr-reviews) for the workflow-only setting and completion checks.

- Explain what changed and why.
- Mention tests and checks run (`pnpm fixall`, `pnpm type-check`, `pnpm test`,
  and Playwright e2e when relevant).
- Verify user-visible changes in the running app with test data. Check
  `apps/web/e2e/` for an existing Playwright screenshot of the affected state.
  - If Playwright covers it, open the PR and use its `argos` check to find the
    comparison once CI finishes. Add the comparison link under **UI evidence**
    in the PR description.
  - If there is no screenshot test for the state, capture it before opening the
    PR. If CI finishes without a relevant comparison, capture it then. Use
    `agent-browser screenshot` at the same step on base and head with matching
    test data and viewport. Use `agent-browser record` for a short clip when the
    sequence matters. Save PR-only media under the ignored
    `test-results/pr-evidence/` directory at the repository root.
  - Attach local captures after opening the PR. With a GitHub CLI that supports
    `--attach` and push access to the repository, run this from the repo root,
    substituting the PR number and your saved paths:

    ```bash
    gh pr comment PR_NUMBER --attach test-results/pr-evidence/before.png --attach test-results/pr-evidence/after.png
    ```

    Link the comment or an existing CI artifact with the captures under **UI
    evidence**. State the browser, viewport, and any verification gaps, including
    captures you could not share.
- Note documentation updates (`README.md`, `docs/devops.md`,
  `apps/docs/content/`, `AGENTS.md`).
- Call out impact on credits, billing, generation, storage, or API contracts
  when relevant.
