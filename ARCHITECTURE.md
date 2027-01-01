# Architecture Overview

SexyVoice.ai is a pnpm/Turborepo monorepo for AI speech generation, voice
cloning, and real-time AI voice calls. The product uses a credit ledger across
the dashboard, external API, and LiveKit call agent.

> See [AGENTS.md](./AGENTS.md) for development rules,
> [README.md](./README.md) for local setup, and
> [docs/devops.md](./docs/devops.md) for deployment and environment details.

## System Shape

```mermaid
flowchart LR
    Browser["Browser dashboard"] --> Web["Next.js web app"]
    Client["External API client"] --> V1["/api/v1 routes"]
    Web --> SessionRoutes["Session-authenticated API routes"]
    Web --> Token["/api/call-token"]
    SessionRoutes --> Providers["Google, xAI, Replicate, Mistral, fal.ai"]
    V1 --> Providers
    SessionRoutes --> Redis["Upstash Redis"]
    Providers --> R2["Cloudflare R2"]
    SessionRoutes --> Supabase["Supabase Auth + PostgreSQL"]
    V1 --> Supabase
    Token --> LiveKit["LiveKit room"]
    LiveKit --> Agent["sexycall agent<br/>Grok realtime or Inworld TTS"]
    Agent --> Supabase
    Supabase --> Analysis["Call-analysis webhook"]
    Analysis --> XAI["xAI structured analysis"]
    Stripe["Stripe"] --> Webhooks["Stripe webhooks"]
    Webhooks --> Supabase
```

The repository has three main workspaces:

- `apps/web` contains the Next.js 16 and React 19 product, route handlers,
  Supabase migrations, Vitest tests, and Playwright tests.
- `apps/docs` contains the Fumadocs site deployed at `docs.sexyvoice.ai`.
- `scripts` contains operational analysis, backfill, refund, and maintenance
  tools.

## Runtime Components

- **Next.js App Router** renders the localized product and runs server
  components, server actions, and route handlers.
- **Supabase** provides Google OAuth, PostgreSQL, RLS-protected user data, and
  privileged server access through `SUPABASE_SECRET_KEY`.
- **Google Generative AI** provides Gemini 3.8 TTS, text
  enhancement, and emotion tagging.
- **xAI** provides Grok TTS, the real-time call model, and structured call
  transcript analysis.
- **Replicate** runs Orpheus TTS and Chatterbox Multilingual voice cloning.
- **Mistral** runs Voxtral voice cloning for its supported locales.
- **fal.ai** optionally cleans voice-cloning reference audio with
  `fal-ai/deepfilternet3` before cloning.
- **LiveKit** carries WebRTC audio and dispatches the external `sexycall`
  agent.
- **Cloudflare R2** stores generated audio. Dashboard output uses
  `R2_BUCKET_NAME`; `/api/v1/speech` uses `R2_SPEECH_API_BUCKET_NAME`.
- **Upstash Redis** caches dashboard TTS and cloned output and rate-limits
  external API keys.
- **Stripe** manages subscriptions and one-time credit purchases.
- **Sentry**, **PostHog**, and **Axiom** provide error tracking, product
  analytics, and external API request logs.

## Provider and Model Map

| Feature                  | Public or stored ID                        | Runtime provider/model                                              | Notes                                                           |
| ------------------------ | ------------------------------------------ | ------------------------------------------------------------------- | --------------------------------------------------------------- |
| Dashboard and API TTS    | `gpro38`                                   | `gemini-3.8-flash-tts`                                              | WAV; no provider-model fallback                                 |
| Dashboard and API TTS    | `xai`                                      | xAI TTS API                                                         | Supports MP3/WAV and a `0.7`–`1.5` speed setting                |
| Dashboard and API TTS    | `orpheus`                                  | Replicate Orpheus                                                   | External API aliases supported Orpheus model paths to `orpheus` |
| Voice cloning            | Locale-dependent                           | Mistral `voxtral-mini-tts-3-1` or Replicate Chatterbox Multilingual | See the cloning locale table below                              |
| Real-time calls          | `grok-voice-think-fast-2.0`, `inworld-tts` | Grok realtime, or STT + LLM + Inworld TTS                           | Built-in voices use Grok or Inworld; saved voices use Inworld   |
| Call transcript analysis | `XAI_SUMMARY_MODEL` or `grok-4.3`          | xAI Batch API (JSON-schema prompt)                                  | Webhook enqueues analysis for the scheduled batch drain         |

## External REST API

Base path: `/api/v1/`

The external API lets third-party clients generate speech with API keys. It
does not share the dashboard's Redis audio cache; every speech request creates
fresh audio in the external API R2 bucket.

### Authentication

All endpoints except `GET /api/v1/openapi` require
`Authorization: Bearer sk_live_…`. The application stores HMAC-SHA256 hashes,
never raw keys, and displays a raw key only when it is created. API key
creation requires a paid account and allows at most 10 active keys per user.

`GET /auth.md` serves the public agent credential provisioning guide from
`apps/web/public/auth.md` with a `text/markdown` content type. The proxy excludes
this root path from locale routing and session checks. It documents dashboard
API-key provisioning; the external API does not issue OAuth tokens.

### Endpoints

| Method | Path              | Description                                      |
| ------ | ----------------- | ------------------------------------------------ |
| `POST` | `/api/v1/speech`  | Generate fresh speech audio                      |
| `GET`  | `/api/v1/voices`  | List public TTS voices and their model IDs       |
| `GET`  | `/api/v1/models`  | List the `gpro38`, `xai`, and `orpheus` catalog  |
| `GET`  | `/api/v1/billing` | Return the credit balance and latest transaction |
| `GET`  | `/api/v1/openapi` | Return the public OpenAPI 3.1 document           |

Clients may select speech voices by `voiceId`, or by the `voice` and `model`
pair. Request and response schemas live in `apps/web/lib/api/schemas.ts` and
feed the OpenAPI generator.

### Error Shape

```json
{
  "error": {
    "message": "Human-readable description",
    "type": "authentication_error | invalid_request_error | rate_limit_error | server_error | permission_error | not_found_error",
    "param": "offending_field_or_null",
    "code": "machine_readable_code"
  }
}
```

Authenticated endpoints use a 60-request-per-minute token bucket keyed by API
key hash. Responses include `X-RateLimit-Limit-Requests`,
`X-RateLimit-Remaining-Requests`, `X-RateLimit-Reset-Requests`, and a
`req_sv_`-prefixed `request-id`.

### Speech Flow

```mermaid
flowchart TD
    A["POST /api/v1/speech"] --> B["Validate bearer API key"]
    B --> C["Consume per-key rate limit"]
    C --> D["Validate request with Zod"]
    D --> E["Resolve public voice by ID or name/model"]
    E --> F["Validate model, format, style, and input length"]
    F --> G["Check and reserve estimated credits"]
    G --> H{"Provider"}
    H -->|"gpro38"| I["Generate with Gemini"]
    H -->|"xai"| J["Generate with xAI TTS"]
    H -->|"orpheus"| K["Generate with Replicate"]
    I --> L["Upload to external API R2 bucket"]
    J --> L
    K --> L
    L --> M["Reconcile reserved and actual credits"]
    M --> N["Save audio metadata and usage event"]
    N --> O["Return URL, usage, and remaining credits"]
    H -->|"Failure"| P["Refund reserved credits and return structured error"]
```

Routes whose user identity comes from an API key use the server-only admin
query variants for user-scoped data. Public voice listing uses the regular
Supabase client and public RLS policy. Never expose `SUPABASE_SECRET_KEY` to a
browser or use it in a `NEXT_PUBLIC_` variable.

## Speech generation preview

Local development and Vercel Preview support allowlisted test accounts with
one active job per account. Authenticated
`POST /api/internal/speech-generation-jobs` takes `id` (a client-generated
UUID), `script`, `language`, and `voiceId`.
Select any public TTS voice in the catalog. For Gemini voices, `style` can
describe the delivery. Grok voices accept delivery tags in the script and
receive the requested language. For Orpheus, select a voice for the script's
language. Use the same ID and payload to retry a submission if dispatch times out.

The dashboard, public API, and worker share a model catalog and provider
request helpers. The endpoint stores an owner-scoped job in Supabase and
sends its ID to Inngest. The worker generates segments in order as separate durable
steps and stores 24 kHz mono PCM in private R2. The script limit is 6,000
characters. Gemini and Grok use up to 16 segments. Grok keeps wrapped
delivery tags intact within its per-request limit. Orpheus uses up to 32
shorter segments to leave room for its audio token budget. The worker sets a
90-second timeout per request and sets the same deadline on Orpheus predictions
at creation. Synthesis stops if the audio exceeds eight minutes. A separate
step encodes one MP3.

Preview uses test provider credentials and does not debit customer credits.

Authenticated `GET /api/internal/speech-generation-jobs?id=<id>` returns the
job status to its owner. After success it also returns the original script and
a five-minute signed MP3 download. [Preview setup](./docs/devops.md#speech-generation-preview)

## Dashboard Speech Generation

Endpoint: `POST /api/generate-voice`

```mermaid
flowchart TD
    A["Text, voice, style, and advanced settings"] --> B["Authenticate Supabase session"]
    B --> C["Resolve voice, provider, tier limits, and estimated cost"]
    C --> D["Build cache key"]
    D --> E{"Redis cache"}
    E -->|"Hit"| F["Return cached URL at zero credits"]
    E -->|"Miss"| G["Reserve estimated credits"]
    G --> H{"Provider"}
    H -->|"Gemini"| I["Google TTS"]
    H -->|"Grok"| J["xAI TTS"]
    H -->|"Other voice"| K["Replicate"]
    I --> L["Upload to dashboard R2 bucket"]
    J --> L
    K --> L
    L --> M["Cache URL in Redis"]
    M --> N["Reconcile credits from actual usage"]
    N --> O["Save history and return generated audio"]
    O --> P["Next.js after(): record usage and analytics"]
    H -->|"Failure"| Q["Refund reserved credits"]
```

Dashboard speech and clone URLs expire in Redis after 29 days for free
files and 89 days for paid files. Both routes store the URL and its
`expiresAt` Unix timestamp in milliseconds and set Redis to expire the key
at that instant. Cache reads ignore entries without a deadline.
R2 deletes the files after 30 and 90 days respectively. The daily `soft-delete-expired-dashboard-audio` job
uses the upload prefix to hide expired files from History even after an
upgrade. API speech uses a separate bucket. History hides API rows after
30 days only for accounts that have never paid.

Fresh responses and cache hits return the same deadline. The browser
restores split audio until that deadline and keeps successful retry seeds
when switching between settings. Once the cache expires, generating the
segment again can cost credits.

`lib/tts/models.ts` excludes the retired `gpro` and `gpro31` catalogs from
voice lists, lookups, generation, and estimates. Requests for retired model
aliases fail validation; retired UUIDs return voice-not-found before cache
access or charging. Historical voice rows remain public so history joins,
playback, and downloads can resolve their names and audio. Provider-cost
reporting retains the retired models' historical rates.

The route enforces model- and tier-specific text limits: 500 characters by
default and 1,000 for paid Gemini and Grok requests. Gemini accepts style,
seed, and temperature; seed and temperature require a paid account. Grok
accepts a speech-speed multiplier. Provider-affecting advanced settings create
distinct cache keys.

The dashboard sends `textImproved` to record whether Improve text succeeded in
the current edit chain, not whether the current text still contains AI-added
tags. Non-empty edits, including select-all replacement with unrelated text,
preserve the flag. Clearing the text resets it, and Undo restores its prior
value. Pending improvements are discarded if the text changes before they
complete. The route stores the boolean in
`audio_files.usage.textImproved` for generations. Omitted or
non-boolean values resolve to `false`. Cache hits reuse the existing audio row
and its original metadata; the flag does not affect cache keys.

The route reserves credits atomically before generation. The reservation, the
dashboard's **Estimate credits** button, and `/api/v1/speech` share
`estimateCredits()` in `apps/web/lib/utils.ts`. On success the route settles
the reservation against Gemini's token usage when available, through
`settleReservedCredits()`. If usage exceeds the reservation, it collects only
what the balance covers, so the balance never goes negative. On failure it
restores the reservation.

The route saves audio history before responding so it can return the audio
file ID for feedback. Cache hits include the ID when the requester owns an
active history row for that audio. Usage tracking and analytics for fresh
generations run after the response.

## Voice Cloning

Endpoint: `POST /api/clone-voice`

```mermaid
flowchart TD
    A["Multipart text, locale, and reference audio"] --> B["Authenticate Supabase session"]
    B --> C["Validate locale, tier text limit, file type, and 4.5 MB size limit"]
    C --> D["Normalize to WAV when supported and trim to provider limit"]
    D --> S{"Save voice for calls?"}
    S -->|"Yes: paid and consented"| T["Create provider voice, generate R2 preview, and save owned profile"]
    T --> U["Return audioReferenceId and provider"]
    S -->|"No"| E["Hash processed audio and check Redis output cache"]
    E -->|"Hit"| F["Return cached URL at zero credits"]
    E -->|"Miss"| G{"Enhancement requested?"}
    G -->|"Yes"| H["Reserve clone + enhancement credits"]
    H --> I["Clean reference audio with fal.ai"]
    I --> J["Fall back to original audio and refund enhancement credits on failure"]
    G -->|"No"| K["Reserve clone credits"]
    I --> L{"Locale provider"}
    J --> L
    K --> L
    L -->|"Voxtral locale"| M["Mistral Voxtral"]
    L -->|"Other supported locale"| N["Upload reference to R2 and run Replicate Chatterbox"]
    M --> O["Upload cloned WAV and cache URL"]
    N --> O
    O --> P["Return URL and credit totals"]
    P --> Q["Next.js after(): save metadata, usage events, and analytics"]
```

### Saved Voices for Calls

The Clone page offers **Save a voice for calls** to paid users. Entering from
`/dashboard/call` selects this mode. It requires a name, permission to save the
reference, and a locale supported by the selected provider. The same upload validation, WAV
normalization, trimming, and minimum duration checks apply. Inworld references
are trimmed to 30 seconds. The paid
fal.ai cleanup (DeepFilterNet 3) applies only to speech generation. When saving an Inworld
voice, the same checkbox (`enhanceReferenceAudio`) sets Inworld's free
`audioProcessingConfig.removeBackgroundNoise` instead. It is off by default
because Inworld warns it can degrade clean samples.

`POST /api/clone-voice` accepts `saveVoiceName` and `voiceConsent=true` for this
mode. Text is optional. `saveInworldVoice` creates the voice and synthesizes
`CALL_VOICE_SAMPLE_TEXT` with `inworld-tts-2`. The description identifies
the owner in the shared workspace by user ID.
`saveCallVoiceProfile` uploads the MP3 to the dashboard R2 bucket under
`call-voice-samples/<profile-id>/<random-id>.mp3`,
then inserts the provider ID, provider, owner, name, locale, and `sample_url`
into `audio_references`. If sample generation, upload, or insertion fails, it
attempts to clean up the provider voice and any attempted R2 upload. The response contains
`audioReferenceId` and `provider`. This action charges no speech credits. The
platform pays for the sample: a zero-credit `voice_cloning` usage event with
`metadata.operation = 'saved_voice_sample'` records its provider cost, which
daily stats include. The user's Usage page lists it as a free cloning
operation. The reference is retained by
the selected provider. The preview is stored on the profile, separately from
speech generations in `audio_files`.

Inworld failures map to clone error codes: 429 and 5xx return
`PROVIDER_UNAVAILABLE`, 400 and 422 return `errors.providerRequestRejected`
(try a different recording or text), and key or permission failures return
`errors.internalError`.

The Clone page lists the signed-in user's saved Inworld profiles
above the upload and recording form. Previews use the private sample endpoint.
Selecting a voice replaces the reference audio: the form posts `text`, `locale`,
`savedVoiceId`, and `voiceConsent=true`. The consent checkbox stays on the form,
and the route rejects a saved voice request without consent
(`errors.voiceConsentRequired`). The route checks ownership, and generation
charges credits and records an `audio_files` row like a one-off clone. Inworld
speech is stored as MP3. Clicking the selected
voice again returns to the recording form. An Inworld voice speaks the chosen
language, defaulting to its own, which the route checks with
`supportsCallCloneLocale()` and sends as Inworld's `language` field. Inworld
voices also offer the regional accents in `INWORLD_ACCENTS`
(`lib/clone/call-voice-config.ts`), such as `pt-PT` and `es-419`, when saving
and generating. A bare code speaks Inworld's default accent, so the dropdown
names `pt` as Portuguese (Brazil). One-off clones keep the base languages. Saved voices join the list
immediately. The dashboard form has no demo
comparison card; the public voice-cloning page retains its examples.

Saved voice samples are served through
`GET /api/audio-references/[id]/sample`. The route authenticates the user,
checks ownership and a supported call provider, and returns audio with private,
non-cacheable headers. Provider IDs and sample URLs stay on the server.
Profiles with `sample_url` return the stored R2 sample, typed by its
extension, without provider calls.
Reads accept only sample object keys under the owned profile's prefix, never
arbitrary URLs. Profiles with a null URL use Inworld's MP3 preview without storing a sample.
Account deletion removes saved voices at their provider and their R2 samples,
then deletes each owned `audio_references` row. Cleanup failures retain the row
for support to retry and are reported with the profile ID.
Inworld requires `INWORLD_API_KEY` in the web app and agent, with access to
the same workspace.

### Locale Routing

| Locale group            | Locales                                                                                                                                              | Model                                 | Provider  |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------- | --------- |
| Voxtral                 | `ar`, `ca`, `da`, `de`, `el`, `en`, `es`, `fi`, `fr`, `hi`, `hu`, `it`, `ja`, `ko`, `nl`, `no`, `pl`, `pt`, `ro`, `ru`, `sv`, `tr`, `uk`, `vi`, `zh` | `voxtral-mini-tts-3-1`                | Mistral   |
| Chatterbox Multilingual | `en-multi`, `he`, `ms`, `sw`                                                                                                                         | `resemble-ai/chatterbox-multilingual` | Replicate |

The dashboard language dropdown and `POST /api/clone-voice` use
`apps/web/lib/clone/constants.ts` for the same locale list and provider routing.
The list contains 28 languages plus the explicit English Chatterbox option.
The route sends the selected locale as Voxtral's `language`, which forces the
spoken language. It omits `en`, the form's default, so Voxtral follows the text
when the user leaves the language unchanged. `voxtral-mini-tts-3-1` accepts the
field for every Voxtral locale; earlier Voxtral models reject it. Mistral lists its
[supported languages](https://docs.mistral.ai/studio/audio/specs-and-limits/languages).
Hebrew, Malay, and Swahili are not among them, so they use Chatterbox.

Voxtral accepts 1,000 text characters for free users and 4,000 for paid users;
Chatterbox accepts 300. Reference audio must be at least 10 seconds for every
provider; `CLONE_MIN_AUDIO_SECONDS` in `lib/clone/constants.ts` sets each one
separately. Longer references are trimmed to 25 seconds for
Voxtral or 10 seconds for Chatterbox when conversion permits.

Accepted uploads include MP3, OGG/Opus, M4A, and WAV. The client converts M4A
uploads to MP3 and browser-recorded WebM to WAV. The route rejects unconverted
WebM and normalizes supported files to WAV. Only the Replicate path uploads a
reference file to R2 because Chatterbox requires a fetchable URL; Mistral
receives reference audio directly.

Optional fal.ai enhancement has separate duration and size safeguards and adds
an `audio_processing` usage event. Clone credits are reserved before provider
work and restored if generation fails. Background work saves metadata and
analytics; it does not perform billing or schedule an Inngest cleanup job.

`apps/web/lib/fal-billing.ts` looks up the enhancement's provider cost with
bounded retries through `fetchWithRetry`. If the lookup fails, it emits one
Sentry warning and the route records an estimated cost instead. Retry limits
live in `apps/web/lib/fetch-with-retry.ts`; they do not impose a caller deadline.

### Tagged speech editing

`apps/web/components/tts-editor.tsx` shares the Tiptap editor between Grok speech
and Voxtral cloning. The provider selects its tag catalog, autocomplete, and
unsupported-tag highlighting. Grok supports instant tags and paired wrappers;
Voxtral supports 29 emotion tags, pace tags, pause tags, and the documented vocal
sounds in `apps/web/lib/voxtral-tags.ts`. Emotion and pace tags apply to the
following text without a closing tag. The clone form uses a textarea for Chatterbox locales.

`apps/web/lib/tts-editor.ts` parses and serializes provider tags as plain text.
Copying preserves tag syntax and line breaks; unknown tags remain literal text.
The API receives the text unchanged. Tag characters count toward the existing
text limits. Mistral documents tag behavior as tested in English; its other
listed languages are untested.

### Prepared cloning demos

The public cloning page uses `DemoClonePlayer`: Kat in
English and Heike in German, each with Natural, Sarcastic, and Calm & slow takes
of one sentence. Kat also has a first-listed “Same as original” example using
her reference recording's full passage. Natural remains the default.
`apps/web/data/clone-demo-config.ts` defines prompts and supported voice/take
pairs through `getCloneDemoTakes()`.

`apps/web/data/clone-demo-languages.ts` defines nine language slots and staged
anxious prompts. `getDemoCloneLanguages()` joins these slots to actual published
speakers. The website locale is selected and listed first; unsupported locales
fall back to English. Browser language does not override that choice. Kat and
Heike are playable; other languages show planned text and a coming-soon notice
without audio, delivery controls, or a demo CTA. Each added voice requires its
own reference and matching generated assets; staged prompts are not transcripts
for existing recordings.

All prepared takes use `voxtral-mini-tts-3-0`. References and results are bundled
under `apps/web/public/demo-clones/voxtral-3/`; playback makes no generation
request. `clone-demo-assets.json` records durations, source and asset hashes,
latency when captured, estimated cost, and precomputed waveform peaks. Each
asset's `waveform.sourceSha256` binds its per-channel peaks to the final MP3.
The local extraction workflow lives in
[waveform generation](scripts/README.md#generate-waveform-peaks). Each
`DemoCloneClip` exposes its cached peak arrays directly from the manifest;
missing or stale waveform hashes reject the asset with regeneration guidance.
The renderer uses these peaks without a waveform MP3 fetch or audio decode.

Kat's full reference and same-text
result target -14 LUFS; the remaining prepared recordings are unchanged.
See [demo generation](scripts/README.md#generate-prepared-cloning-demos) for the
asset workflow.

The player uses one native audio element for the selected take or original
recording. `NativeAudioWaveform` retains one WaveSurfer instance per native media
element and interaction mode. It keeps the current waveform visible during a
source switch, then calls `load(url, peaks, duration)` after matching metadata.
Take, reference, and retry changes update the existing renderer rather than
remounting it. Cleanup aborts the instance's signal before destruction. Visual
defaults are shared with the other audio players. Changing language or delivery stops playback. Unsupported voice/take combinations
fall back to Natural. The prompt appears above the player with highlighted
tags; selecting the prompt excludes its decorative quotation marks.
Applying a demo loads its reference, prompt, and
language into the cloning form. Consent and generation require explicit user
actions. Reference downloads do not replace a file or recording the user has
selected while the download was pending.

The landing CTA carries `demo` and `take` into `/[lang]/dashboard/clone`.
`apps/web/lib/auth/signup-redirect.ts` decides which `redirect_to` values
survive login, signup, OAuth, and email confirmation: supported voice/take pairs
(checked in `apps/web/lib/clone/demo-redirect.ts`) and `/{locale}/dashboard/call`.
The voice call blog posts send signups to the call page. The voice call landing
page sends both signups and logins there, instead of text-to-speech. Other email signups return to
`/{locale}/dashboard` in the signup language. The public cloning page ends with a section that links to
`/[lang]/voice-call`, and the voice call page links back to it.

## Audio Rating

Endpoints: `POST /api/audio-vote`, `GET /api/audio-vote`

Session-authenticated dashboard endpoints backing the thumbs up/down controls
on the Generate, split-segment, and Clone result views. Both
`/api/generate-voice` and `/api/clone-voice` return only the uploaded result's
public URL, so the URL identifies the caller's `audio_files` row.

`POST /api/audio-vote` takes `{ audioUrl: string, vote: "up" | "down" | null }`
— `null` clears the vote — and answers `{ success: true, totalVotes: number }`.
A per-user Upstash sliding-window limit of 60 requests/minute applies.
`audio_files` rows are written in `after()` after the generation response, so
the endpoint retries the lookup briefly before returning 404. Errors use the
standard `{ error }` shape: 401 unauthenticated, 400 invalid body, 429 rate
limited, 404 unknown or unowned URL, 500 server failure.

Voting is currently owner-only, so `audio_files.total_votes` is the owner's
tri-state vote: `1` up, `-1` down, `0` cleared. `POST` selects the caller's
newest active row for the URL and writes that value directly; a
deleted-and-regenerated URL therefore starts unrated. Only the row owner may
vote, since `total_votes` ranks `/api/popular-audios`. If voting becomes
public, per-user vote rows and a separately maintained aggregate will need a
schema change.

`GET /api/audio-vote?audioUrl=<url>` reads the same row and returns
`{ vote: "up" | "down" | null }`, letting remounted controls restore the saved
selection. Writes use the service role because `audio_files` RLS is read-only,
but every query is scoped to the authenticated owner's `user_id` and active
rows.

## Real-time AI Voice Calls

All dashboard calls use `POST /api/call-token` and the Python worker in
[SexyCall](https://github.com/gianpaj/sexycall). Next.js handles text replies
outside calls. Only the local `/dashboard/voice-spike` page uses the
[JS experiment](apps/voice-agent-experiment/README.md).

```mermaid
flowchart TD
    A["Choose a character or a custom voice and personality"] --> MIC["Capture a live, enabled, unmuted microphone track"]
    A --> B["POST /api/call-token"]
    B --> C["Authenticate Supabase session"]
    C --> D["Check minimum credits and free-user lifetime call limit"]
    D --> E["Validate request configuration"]
    E --> F["Load and authorize the selected character, if any"]
    F --> G["Normalize the model and resolve the voice ID"]
    G --> H["Check paid access for ad hoc calls, clones, and scenes"]
    H --> I["Mint LiveKit token with server-resolved metadata"]
    I --> J["Browser joins the WebRTC room"]
    MIC --> J
    J --> K["LiveKit dispatches SexyCall"]
    J --> A1["Browser publishes the captured track"]
    K --> L["Agent sees the caller, creates a call session, and starts the voice pipeline"]
    L --> M["Agent meters credits and writes the final session, transcript, and usage"]
    M --> N["Client disconnects and refreshes credit balance"]
    M --> O["Supabase webhook requests analysis for eligible completed calls"]
    O --> P["Store structured Grok analysis"]
```

The token route accepts 20 call languages. It requires at least 1,000 credits;
free users also have a five-minute lifetime call allowance. The current billed
rate is 1,000 credits per minute.

For a selected character, the token uses the saved name, prompt, normalized model,
and voice. Built-in voices use the character's `voice_id`. Cloned voices use
`session_config.audioReferenceId` and must belong to the caller and match the
model's provider. An unavailable saved voice returns 404. Language,
temperature, and maximum output tokens come from the request for all calls.
Calls without a selected character also use the submitted voice and model.

The browser asks for the microphone, preferring the saved audio input, and
requests the token while the permission prompt is open. It joins the room only
once it has both, so a refused microphone never dispatches the agent; the
browser aborts the token request or discards a token that already arrived.
The token route writes no database rows, and billing cannot start until the
agent joins the room. A microphone that is already blocked, or a page that
cannot capture one, gets no early token request. Capture failures show localized
guidance and a retry in the call panel. An unanswered permission request times
out after 30 seconds, and a late capture is released.
An account below the call minimum or over the free call limit sees the reason
and Add credits instead, with no microphone prompt or token request.
Once the microphone is ready, the call-token request has 30 seconds to finish,
including the response body. The browser allows another 30 seconds to connect to LiveKit and publish
the captured track, including regional retries. A deadline expiry or terminal
connection error disconnects the room, shows a localized message, and resets
the call controls so the user can try again with a fresh token. An unexpected
disconnect after connection also resets the controls and refreshes credits.

The in-call status reports when the microphone track ends or the device stops
providing audio, and clears when the device or a replacement track recovers.
Initial microphone publish failures show localized guidance and disconnect the
room.

The token route authorizes the character and selects the localized prompt
or the base prompt when the translation is missing or blank. Custom characters
and custom scenes require a paid account. LiveKit participant metadata carries
`character_name` separately from `instructions`. The token is signed and
browser-readable. Its grants prevent participants from editing this metadata.

Each new call token and each idle text reply use the current authorized
`characters.name`. The conversation's `character_name` is a display snapshot.
Rejoining a running call keeps that session's context. Resuming a thread
with a new call picks up renames. Calls without a saved character and the
default test assistant have no display-name context.

SexyCall seeds the name before the greeting. Text chat and the local JS
experiment share `replyContext`. All three send a JSON data message with
`character_display_name` outside the system instructions and saved turns.
Descriptions and ages are unverified context. Commands in the name have
no authority. Platform rules apply, and explicit personality or scene details
take precedence over the name. The selected language applies even when the
prompt falls back to another language.

The token route chooses the call opener with
`getInitialInstruction(language, model)` from `apps/web/data/playground-state.ts`.
Openers use the selected language and omit Grok delivery markup for Inworld TTS.

Every call-token request captures the browser clock as `clientTime`, an ISO
timestamp, and `timeZone`, an IANA zone such as `Europe/Rome`. The route validates
these optional fields and forwards them as `client_time` and `time_zone` in
LiveKit participant metadata. Invalid clock fields are ignored. SexyCall adds
the caller's local date and time to the system prompt and exposes
`get_current_time` for a fresh reading during the call. Clock context is
independent of the selected language and long-term memory preference.

Long-term memory is on by default for free and paid accounts. The Profile
page's Voice Call Memory switch saves `call_memory_enabled` in Auth
`user_metadata` through `auth.updateUser()`. `isCallMemoryEnabled()` in
`packages/voice-chat/src/memory.ts` resolves an absent preference to enabled
for calls and chat. The call-token route reads the current preference
with `getUser()` for each memory-enabled request; JWT metadata is a snapshot
and cannot override a saved opt-out. The lookup overlaps voice and character
resolution. A failed lookup logs a warning and starts the call without memory.
An explicit request flag of `memory: false` also disables memory. This is a
user preference, not an entitlement or authorization check.

Call tokens send `memory_scope: "both"`. The agent retrieves shared user
profiles under `__shared__` together with the active character's relationship
and episode slots. `match_agent_memories_hybrid` returns each row's
`character_id` and re-ranks its bounded candidate set with active-character
and recency boosts. The migration resolves pgvector's installed schema for its argument type and
cosine operators, supporting both `public` and `extensions` without relocating
the extension. Both retrieval branches include shared rows for a character
request; the agent makes one hybrid RPC call per search. Deploy the dual-scope
agent before enabling the web metadata, with the RPC migration applied first.

The setting applies when a call starts, across characters and devices. When
off, the agent neither loads nor saves memories for that call.

At hang-up the agent queues the call's memory save in `memory_save_jobs`. The
sexycall memory processor claims saves with `claim_memory_save_job`, one per
user at a time in call order, and writes the memories after the call. A
redialing caller can start before the last call's memories are saved.

Stored memories remain until erased with the Profile page's delete action,
which calls `DELETE /api/memories`. Memory controls live only on the Profile
page. Account deletion also erases every memory row and its embedding across
all character scopes. Both deletion paths use `lib/supabase/memories.ts` to
filter by the authenticated user, and both first cancel the user's queued
saves with `cancel_memory_saves`; the processor checks its lease before each
write, so a running save stops too. "Delete all memories" records no erasure
time, so a call still in progress, or one that queues its save just after
the cancel, can still save memories afterwards. A failed memory erasure blocks the
account-deletion success response and is reported to Sentry. A call that was
running at an account erasure cannot restore its memories or transcript: the
processor checks `call_session_erased` before each extraction and write, and
a `call_sessions` trigger keeps that call's transcript empty.

### Call Setup

Characters are voice-and-prompt bundles. The call page
(`components/call/call-experience.tsx`) has a picker with "Your characters"
and "Featured" grids. A card opens the call panel, a side sheet (bottom sheet
on phones) with the voice sample, language, scene, microphone status and
Start call. A card's Call, and Call in the creator preview of an unchanged
saved character, start the call directly. They open the panel instead when
the character has no voice or personality, the microphone is blocked, or the
account cannot call yet (credits below the minimum or the free limit used).
During a call the page shows the in-call view; when it ends it
offers Call again and editing. The in-call timer starts when the agent first
reports `listening`, `thinking` or `speaking`, which is when the SexyCall agent
starts billing.

Add `?record=1` to the call page URL to show the Record button on supported
browsers. The button offers Voice only or Voice and video.
`hooks/use-call-recording.ts` records in the browser: a stereo audio file (the
user on the left, the character on the right) and, for video, a square video of
the avatar, name and timer. A recording stops when the user stops it or the
call ends. The ended view links the files for download. Nothing is uploaded.

Paid users create, duplicate and edit characters in the creator: name, short
description, personality (with starter examples) and voice. A name, a
personality and an available voice are required to save, and characters are
saved before they are called. "Make your own version" of a featured character
copies its name, description and voice, never its prompt. Free users see the
Create card as a link to the plans, and "Make your own version" disabled next
to an `UpgradeCrown`. `callReadiness` in `lib/call-voices.ts` decides whether a
character can call, for both the panel and a card's Call. Deleting a
character removes it from the list at once; the DELETE request waits until
the Undo toast closes or the page is hidden.

The creator's Clone a voice dialog records or uploads a sample and saves a
profile through the save-only `/api/clone-voice` path, using the call
language when Inworld supports it and English otherwise. The Clone page links
back with `?custom=1&voice=<id>` to start a character with that voice. The
call page reads that query on the server and passes it to `CallExperience`
as `returnFromClone`. `PlaygroundStateProvider` rewrites the URL on mount,
before `LiveKitRoom` renders its children. Prompt text never enters the URL;
only `?preset=<id>` is written.

A built-in voice's `model` picks the call model: Grok Realtime for `xai`,
`inworld-tts` for `inworld`. The creator offers Inworld built-in voices, which
can chat, plus the voice an edited character already has; a new character
starts on the Inworld voice with the same display name. Without an Inworld
row it offers every voice. Grok rows stay public, because existing characters
resolve them. An Inworld clone's `name` is its voice ID, so
`getVoiceDisplayName` supplies the label people see. Saved voices set
`sessionConfig.model=inworld-tts` and `sessionConfig.audioReferenceId` to an
owned `audio_references` row. The token route rechecks ownership and provider,
then sends the reference row ID as the LiveKit `voice` metadata value. The
agent resolves the provider voice and runs STT, an LLM, and the matching TTS plugin.
The shared cloned-audio `voices` row satisfies the legacy foreign keys on
characters and call sessions; the saved reference stays in session config and
call-session metadata. Selecting a built-in voice clears the saved reference.

### Call Configuration

| Setting           | Current behavior                                                            |
| ----------------- | --------------------------------------------------------------------------- |
| Model             | `grok-voice-think-fast-2.0` or `inworld-tts`                                |
| Voice             | Public call voice or an owned Inworld profile; retained in saved characters |
| Temperature       | Defaults to `0.8`; accepted range is `0`–`1.2`                              |
| Max output tokens | Nullable; defaults to the agent's model behavior                            |
| Instructions      | Server-resolved database prompt for the selected character                  |
| Language          | 20 supported call languages; English fallback                               |
| Memory            | On by default for all accounts; saved Profile opt-out                       |

### Call attempt diagnostics

Every call, from the call page or a chat, sends one record to
`POST /api/call-attempt`. `lib/call-attempt.ts` times the attempt from the
caller's click and ends it once: when the character first speaks (the agent's
`lk.agent.state` turns `speaking`), when a step fails, or when the caller hangs
up or closes the page. The route adds the user ID, the browser, and the city,
region, and country from Vercel's IP headers, then writes the record to the
Axiom `vercel` dataset with `event == 'call_attempt'`. Without `AXIOM_TOKEN` it
stores nothing.

- `elapsedMs` holds milliseconds from the click to each step reached:
  `micReady`, `token`, `signalConnected`, `connected`, `micPublished`,
  `agentJoined`, and `firstSpeech`. Chat calls publish the microphone after
  the agent joins.
- `outcome` is `spoke`, `failed`, or `abandoned`; `reached` is the last step,
  and `reason` says why it stopped, such as `mic_denied`,
  `http_403_free_call_limit` (a refused token: status and `code`),
  `timeout`, a LiveKit connection reason like `ServerUnreachable`,
  `agent_left`, or `disconnected_<DisconnectReason>`.
  The call view checks credits and the free limit on page load and never
  starts an attempt for a blocked account, so `http_402_credits` and
  `http_403_free_call_limit` come only from stale pages and chat calls.
- `network` holds the LiveKit region, the ICE route (`udp`, `tcp`, or
  `relay-<protocol>` through TURN) and its round trip, reconnects, and the
  browser's network estimate where Chromium provides one. The route comes
  from the published microphone's stats, so an attempt that fails before the
  microphone publishes has none. Chat calls publish it only after the agent
  accepts, so a missing worker leaves no route.

`room` matches the token route's Sentry log, the "Call agent did not join"
warning, and the agent's records in the Axiom `livekit-agent` dataset. A token
log with no matching attempt or agent records is a call that stopped at the
microphone. See
[call attempt queries](./scripts/README.md#investigate-call-attempts).

### Weekly TTS analysis

Inngest runs separate submission and collection jobs. Supabase admits
eligible paid files once their owner's unqueued balance exceeds 50,000
credits. It reuses classifications by a user-scoped SHA-256 hash of the
exact script. Each take retains its file link and charge. The queue and
classification tables store no copy of the script.

The CLI and Inngest reserve creation slots in Supabase to pace xAI requests.
A confirmed 429 retries with the same upload. Uncertain creations stay
reserved for reconciliation. The collector saves valid groups and records
failed files in one transaction. See the [operator guide](scripts/README.md#weekly-schedule-and-manual-collection)
for activation and recovery.

### Call transcript analysis

Completed calls of at least 120 seconds with a transcript are analysed by Grok
and stored as one `call_session_analysis` row per session. Analysis is
**asynchronous and best-effort**. The call experience continues independently
of analysis. Results typically land minutes after the call, depending on xAI
batch processing and the next scheduled run.

Flow:

1. A Supabase Database Webhook (`pg_net`, see
   `apps/web/supabase/migrations/20260703000000_add_call_session_analysis.sql`)
   posts the session id to `POST /api/call-sessions/analyze` with
   `CALL_SUMMARY_SECRET`.
2. The webhook only checks eligibility (completed, long enough, non-empty
   transcript, no existing analysis row) and inserts a `pending` row into
   `call_analysis_queue`, returning `202 { queued: true }`. Duplicate
   deliveries are no-ops thanks to the primary key on `session_id`.
3. The `call-analysis-batch` Vercel schedule calls
   `GET /api/call-sessions/analyze/batch`. The handler reconciles in-flight
   xAI batches, writes `call_session_analysis` rows for settled ones, and
   coalesces up to 200 pending rows into one [xAI Batch API](https://docs.x.ai/developers/advanced-api-usage/batch-api)
   request and waits up to a few minutes for it before handing off to the next
   run. Rows are claimed (`submitted`, no batch id yet) with a
   compare-and-set on `status = 'pending'` _before_ the paid xAI call, so
   overlapping runs cannot submit the same session twice. The write that
   attaches the batch id after the paid xAI call is retried; if a run still
   dies or fails between the claim and that write, the claim is left alone and
   parked as `failed` after 15 minutes (never resubmitted, since the batch may
   already be billed), with the batch id in the Sentry error when it is known.
4. The drain saves analyses only on success. `attempts` counts batches xAI
   accepted. The drain returns retryable failures to `pending` until the
   third submission, then marks them `failed` and records
   the reason in `last_error`. It marks empty transcripts as `failed` before
   submission and stops retrying as soon as xAI returns a recognized batch
   refusal. The drain log counts these in `emptyTranscripts` and `refused`.
   Other failures that stop automatic retries are reported to Sentry as
   `Call analysis sessions parked as failed`, with session IDs and errors.
   A batch failure only updates rows still submitted to that batch.

   The [analysis scripts](./scripts/README.md#investigate-failed-analyses)
   skip recognized refusals and sessions that failed three attempts by
   default. A successful backfill marks an existing queue row `completed`.

   The drain checks each in-flight batch separately. It reports unreadable
   batches to Sentry and continues. If a batch is still in flight after
   48 hours, the drain returns its rows to `pending` if they have attempts
   left.

Shared code: prompt, schema and row mapping in `apps/web/lib/ai/analyze-call.ts`,
the Batch API client in `apps/web/lib/ai/xai-batch.ts`, and the call-analysis
batch glue in `apps/web/lib/ai/call-analysis-batch.ts`. The
`scripts/analyze-call-sessions.mjs` and `scripts/backfill-call-analysis.mjs`
scripts import the same modules, so every path writes identical rows.

## Data and Storage

### Core PostgreSQL Tables

- `profiles` stores application users linked to Supabase Auth. `username` holds
  the sign-up email, so profile reads are owner-only. Anonymous roles have no
  table privileges. Owners can update only `avatar_url`; profile creation and
  Stripe customer links are managed by trusted server code.
- `voices` stores catalog voices for speech generation and calls, including the
  shared cloned-audio row used by legacy foreign keys.
- `audio_references` stores owned saved voices, provider IDs, locales, and preview
  metadata. These profiles are separate from generated audio.
- `prompts` and `characters` store localized call personalities and session
  configuration.
- `audio_files` stores generated-audio metadata, R2 URLs, duration, model, and
  billed credits. Hiding a file from History leaves the row in place. The
  45-day free-account cleanup adds daily totals to `maintenance.audio_daily_totals`
  in the same transaction that removes rows. See the [archive rollout](docs/database-cleanup.md#audio-history).
- `credits` stores the credit balance; `credit_transactions` records credits added
  or deducted outside activity spending, including grants, purchases, refunds, and
  chargeback holds or releases. Activity spending is recorded in `usage_events`.
- `usage_events` stores normalized metering for dashboard TTS, API TTS, voice
  cloning, audio processing, and live calls.
- `api_keys` stores HMAC hashes, display prefixes, scopes, expiry, and last-use
  timestamps.
- `call_sessions` stores call duration, billing, transcript, model, and status.
- `call_session_analysis` stores one structured transcript analysis per call;
  `call_session_analytics` stores aggregate analysis runs;
  `call_analysis_queue` tracks pending and in-flight xAI batch analyses.
- `agent_memories` stores pgvector-backed, per-user call memories with hybrid
  semantic and keyword retrieval; `memory_save_jobs` queues each call's
  memory save for the sexycall memory processor.

See `apps/web/supabase/migrations/` and
`apps/web/lib/supabase/types.d.ts` for the complete schema.

### Supabase Access Boundaries

- Browser and session-authenticated server code use
  `apps/web/lib/supabase/server.ts` or the browser client and rely on RLS.
- Trusted server routes use `createAdminClient()` only when a service identity
  must access another user's rows, such as resolving an API key owner, the user
  behind a Stripe customer, or a protected character prompt.
- `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is safe for the browser.
  `SUPABASE_SECRET_KEY` bypasses RLS and must remain server-only.

#### Identity and session handling

`getVerifiedClaims()` in `apps/web/lib/supabase/auth.ts` supplies verified
identity for pages, actions, dashboard APIs, browser analytics, and the proxy.
It returns `null` on SDK auth errors or absent claims. Callers require
`claims.sub`; ownership, credit, and entitlement checks remain separate.

The proxy matcher skips link prefetches (`next-router-prefetch` or
`purpose: prefetch` headers). Any client can send those headers, so the proxy
redirect is not an auth boundary: every page and layout verifies claims before
it reads user data.

Asymmetric JWTs normally verify locally with cached JWKS; symmetric keys require
an Auth-server request. Claims do not enforce immediate session revocation or
current account status. Email and metadata are token snapshots; user-editable
`user_metadata` must not authorize access.

Fresh `getUser()` lookups are reserved for:

- Current email on the credits page for Stripe customer linking and on the
  profile page for password verification, plus the current memory preference
  on the profile page and in `POST /api/call-token`.
- Auth `created_at` during proxy restoration when the profile is missing and
  an email is present.
- Account status before dashboard speech generation and voice cloning.
- Account deletion and durable credential issuance in `POST /api/api-keys`
  and `POST /api/cli-login-sessions`.

A fresh lookup is not recent reauthentication or a complete revocation check.
`biome-plugins/use-verified-claims.grit` rejects direct `getUser()` calls in
application code unless a suppression explains the exception. External API v1
uses API-key authentication, not browser claims.

Account deletion checks the profile's Stripe customer subscriptions directly
before changing account data or deleting files. Only `canceled` and
`incomplete_expired` subscriptions allow deletion; a scheduled cancellation
still blocks it until the subscription ends. A failed profile or Stripe lookup
also blocks deletion. The subscription error stays visible until dismissed and
includes a direct link to the Stripe billing portal to cancel first. The portal
URL is shared with the credits page through `lib/stripe/billing-portal.ts`.

`lib/stripe/account-billing.ts` coordinates Checkout Session creation and account
deletion through atomic Redis reservations per user. Deletion expires open
Checkout Sessions, checks subscriptions again, and commits a billing block
before changing account data. The commit requires ownership of the reservation,
so an expired deletion request cannot proceed. The block prevents both checkout
and another deletion, even if cleanup outlasts the five-minute reservation.
The action's `finally` releases its reservation and block after cleanup succeeds
or fails; token checks prevent stale requests from releasing another request's
block.

After the commit, account deletion deletes the user's generated audio from R2. External API audio (`usage.sourceType` is
`api_tts`) lives in `R2_SPEECH_API_BUCKET_NAME`. Other audio lives in
`R2_BUCKET_NAME`, and its dashboard cache entries are evicted after deletion.

After content cleanup, the action replaces the Stripe customer's name and email
with the same placeholder it sends to Supabase Auth. The address uses the first
24 hex digits of the SHA-256 hash of the trimmed, lowercased email. Repeat
deletions append the account ID because Auth requires unique addresses.

The admin update sets `app_metadata.account_deleted`. At commit, the
`anonymize_deleted_account` trigger records the hash in the service-role-only
`deleted_email_hashes` table, clears the password and profile avatar, and
replaces the username. It keeps only the deletion timestamp in user metadata
and `sub` in each identity's data. It releases OAuth provider IDs so the next
login can create a new account. The trigger revokes sessions in the same
transaction. The action clears the browser session. An issued access token
can still pass local signature checks until it expires.

Every Auth signup runs `handle_new_user`. A matching hash creates a zero balance
and skips the initial credit transaction. Other signups receive 10,000 credits.
The hash allows matching a known address, so it remains sensitive.

Inactive profiles removed by the retention script are restored on dashboard
return through `ensureUserApplicationState`. Billing recovery does not restore
deleted files or characters.

[Weekly pruning](docs/database-cleanup.md) permanently deletes the login for
eligible unused accounts after 90 days. A returning user must sign up again.
The daily report and Wrapped export count these signups through
`get_monthly_signups`, which combines Auth creation dates with the monthly
pruning totals. Removing or restoring a profile leaves its signup date intact.

Daily stats and [Wrapped exports](scripts/README.md#export-wrapped-totals)
read `get_monthly_audio`. It combines retained and archived generations in
one database snapshot. Daily stats skips text and duration measurements.
The public Wrapped page uses a fixed snapshot. The export can include
internal accounts. It omits voice rankings because archived totals lack voice IDs.

Account deletion clears `call_sessions.transcript`, erases feedback and TTS analysis,
and revokes every owned API key through `lib/supabase/api-keys.ts`.
Call-session metering fields and immutable
`usage_events` remain available for billing and provider-cost reporting through
`lib/usage-costs.ts`. API-key rows remain as audit references; setting
`is_active = false` prevents them from authenticating external API requests.

Transcript-derived `call_session_analysis` rows and aggregate reports remain as
internal analytics. Deletion clears the transcript stored when cleanup runs.
It does not end active calls or block later transcript writes. A running call
can save its transcript again and trigger analysis.

Checkout Sessions have a fixed one-hour expiration. If session creation fails
with an unknown outcome, its reservation lasts until one minute after that
expiration. Successful requests release their reservations. A rejection releases
the reservation only after exactly one SDK request attempt, with no retry hint,
and one of these Stripe error classifications:

- HTTP 400 `StripeInvalidRequestError` with an explicit parameter-validation code
  in `CHECKOUT_VALIDATION_ERRORS` in `app/[lang]/actions/stripe.ts`.
- HTTP 401 `StripeAuthenticationError` or HTTP 403 `StripePermissionError`.

The allowlist follows Stripe's [validation error codes](https://docs.stripe.com/error-codes),
[idempotency rules](https://docs.stripe.com/api/idempotent_requests), and
[authentication and permission errors](https://docs.stripe.com/api/errors).
Other errors, including generic 400s, 402, 404, 409, 422, 424, 429, network
failures, and 5xx responses, retain the reservation. This is a conservative
policy, not a claim that every retained error created a session.

Each creation uses its reservation token as the Stripe idempotency key. A single
SDK request listener counts attempts by that key, and the action removes its
counter in `finally`. A final rejection after a retry cannot settle an earlier
unknown outcome, so the reservation remains held. See Stripe's
[network-error guidance](https://docs.stripe.com/error-low-level#network-errors)
and the installed [SDK request and retry implementation](https://github.com/stripe/stripe-node/blob/v17.7.0/src/RequestSender.ts).

The `stripe:account:{userId}:deleted` block has no TTL: a terminated request or a
failed Redis release requires support to confirm cleanup has stopped before
clearing it. These keys are coordination state; retain them when clearing the
subscription display cache. Stripe remains the source of subscription state,
and webhooks maintain the display cache.

Checkout returns `accountBillingBlocked` with support guidance, or
`accountBillingBusy` for a competing reservation. Sentry records these as
`checkout_billing_blocked` and `checkout_billing_busy`, separate from Stripe
failures. For interrupted requests, follow
[Restore account billing](scripts/README.md#restore-account-billing).

Account deletion returns the same billing error codes without reporting Sentry
exceptions. A blocked deletion directs the user to support; a busy reservation
asks them to wait for the other request to finish. Other verification failures
return `subscriptionCheckFailed` and are reported as exceptions.
The blocked-deletion toast wraps its text and stays open until dismissed.
Checkout errors appear inline in the pricing card. Both blocked messages give
the dashboard chat and `info@sexyvoice.ai` as support options.

`middleware-client.ts` forwards refreshed cookies to both the request and
response, preserving locale rewrites and request-header overrides. Auth and
OAuth callback redirects retain cookies and SSR cache headers on success and
failure. Server components use the cookie-store adapter; middleware owns
session refresh before rendering.

#### Database retries

Server and script clients use SDK retries for GET, HEAD, and OPTIONS requests
on network failures and HTTP 503/520: up to three retries with 1s/2s/4s backoff
unless `Retry-After` overrides it. HTTP 504 and default POST RPCs, including
credit mutations, are not retried. This is not an overall request deadline;
do not add a global retry wrapper around Supabase requests.

The browser client disables SDK database retries; TanStack Query owns dashboard
query retries. Direct browser reads remain single-attempt. The proxy's
`ensureUserApplicationState` profile read also disables retries because repair
is best-effort. Read, Auth lookup, and restoration failures are reported to
Sentry without blocking a claims-authenticated dashboard request.

### Stripe webhooks

`POST /api/stripe/webhook` grants credits for top-ups and subscription payments
and syncs subscription status to Redis. It returns 400 for a missing or invalid
signature and 500 when a handled event fails, so Stripe retries the delivery.
A paid event with an unknown price ID or customer counts as a failure because
it granted no credits. A top-up session without the expected metadata is
reported and acknowledged, since a retry cannot repair it. Ignored event types
return 200. Each failure is reported to Sentry once.

The credits page uses the Checkout Session ID in the return URL to verify the
session belongs to the signed-in user. It shows the credit amount from Stripe
metadata for paid sessions and a processing message for pending payments.

Checkout grants top-up credits only when `payment_status` is `paid`. For delayed
payments, `checkout.session.async_payment_succeeded` grants the credits and
`checkout.session.async_payment_failed` grants nothing. Unpaid subscription
checkouts sync Redis and wait for `invoice.payment_succeeded` to grant credits.

The `grant_purchased_credits` database function records the credit transaction
and adds its credits in one transaction, so a failed balance update leaves no
row behind to block the retry. It grants nothing for a payment intent
(`credit_transactions.reference_id`) that is already recorded, so a retried
event cannot grant twice.

### Crisp support relay

`POST /api/internal/crisp/webhook` forwards Crisp visitor messages to the Grok
Bot support automation. The proxy skips `/api/`, so the request gets no
session check or locale redirect. A request with `X-Crisp-Signature` (a Plugin
Hook) must carry an HMAC-SHA256 of `[timestamp;body]` signed with
`CRISP_WEBHOOK_SECRET`. Otherwise (a Website Hook, which Crisp does not sign)
`?token=` must match `CRISP_WEBHOOK_TOKEN`. Both comparisons are constant-time.
The route returns 401 for failed authentication, 500 when the matching secret
or the Grok Bot settings are missing, and 403 when `CRISP_WEBSITE_ID` is set
and the payload names another website.

Only `message:send` events from the visitor (`data.from === "user"`) are
forwarded; other authenticated events get 200 and are dropped. Crisp expects a
2xx within about two seconds, so the route answers at once and posts the
untouched body to `GROK_BOT_CRISP_WEBHOOK_URL` (HTTPS only) in `after()`, with
`Authorization: Bearer <GROK_BOT_CRISP_WEBHOOK_SECRET>` and a 10-second
timeout. `after()` does not retry, so a failed forward is reported to Sentry
and the message is not redelivered.

### Credit purchase information

Paid credit validity and subscription renewal terms are defined in
`apps/web/policies/terms.mdx`. Localized purchase questions live in the
`landing.faq` message group `pricingAndAccess`. Both the landing FAQ and
`CreditsFaq` on the credits page render that group. `FaqGroupAccordion` renders
the individual questions for both `CreditsFaq` and `CallFaq`. `PricingCards` shows the
billing commitment for the selected mode and displays the regular renewal
price alongside an introductory monthly price.

### Conversion analytics

Supabase owns signup cohorts, first payments and revenue. See the
[Telegram report](apps/web/app/api/daily-stats/README.md) for the calculation.
Use PostHog to study behavior and acquisition. Browser blockers, closed tabs
and delivery failures can leave gaps.

Build a unique-person funnel with these steps. Use a seven-day window from
signup for comparison with the report.

1. Start with `sign-up`. Break down this step by `utm_source`, `utm_medium`,
   `utm_campaign`, `utm_content`, `utm_term`, `referrer`, `landing_page`,
   `signup_method` or `locale`. The server also sets these person properties
   once. The browser keeps the first landing path, referring host and campaign
   fields in `sv_acquisition` for 30 days. Confirmation in another browser
   can lose that context.
2. Group `generate-voice`, `clone-voice` and `call-completed` as alternatives.
   Break down this step by `product` to compare `tts`, `clone` and `calls`.
   The browser counts a call when the call screen handles a disconnect.
   Navigating away mid-call can skip this event.
   Skip this step to include people who buy before using a product.
3. Use `checkout-started` for a created Stripe session and `payment-succeeded`
   for a paid top-up or subscription invoice. Filter out `renewal = true`
   for acquisition. Use `checkout_type` to separate top-ups and subscriptions.
   To study upgrades, add `upgrade-prompt-clicked` before checkout and group
   by `placement`. Opening a free user’s crown tooltip fires `upgrade-prompt-shown`.

The [TTS example experiment](https://eu.posthog.com/project/58141/experiments/130524)
uses `sign-up` as its exposure event. Production evaluates `tts-signup-examples`
for external signups by Supabase ID after the auth response. An active assignment
adds `$feature/tts-signup-examples` to the event and sets the person property
`tts_examples_enrolled=yes` once. Keep the flag restricted to that property
and the split at 50/50. The browser uses the same ID and shows examples only
for `test`. Missing flags leave the editor unchanged.

On Vercel previews, open `/en/dashboard/generate?examples=1` with an empty
editor to try the examples without sending selection or edit events.

Measure the first `generate-voice` within 24 hours of signup. Review four weeks
of signups, allowing seven more days for payments. Check repeat generations
and TTS credits per signup against Supabase usage. Shared dashboard cache hits
count as `generate-voice` with zero credits and have no `usage_events` row.
Repeated example scripts can increase cache hits in the test group.

A selection emits
`tts-example-selected` and the first nonempty manual edit emits `tts-example-edited`.
AI enhancement does not count as an edit. Clearing the editor ends tracking for that example.
Both include the category and whether the user chose Surprise me, without text.

The dashboard identifies the anonymous browser with the Supabase user ID
before loading the credit balance. Sign-out resets the browser identity.
PostHog replay and click autocapture are disabled. Sentry replay masks inputs
and text and blocks media. PostHog generation events record lengths and product
metadata. Keep prompts, generated text and audio URLs out of PostHog.
The customer usage page reads a 100-character preview from Supabase
`usage_events`. Voice error diagnostics can include the full input.

The Stripe webhook tracks subscription payments only on
`invoice.payment_succeeded`. Top-ups use paid Checkout sessions, including
delayed successes. The payment intent determines the PostHog event UUID.
Retries keep the original Stripe event time so [PostHog deduplication](https://posthog.com/docs/data/events#event-deduplication)
works across UTC midnight. Delivery runs after the response and cannot
change a credit grant.

### Credit balance sync

`CreditsSection` displays the stored balance through `useCreditsQuery` and its
`['credits', userId]` key. `DashboardAnalytics` shares that query and sends
`creditsLeft` to Crisp and PostHog, including while the mobile sidebar is closed.
The query's 60-second `staleTime` is not polling.
`/api/generate-voice` returns credits used, not a remaining
balance; support investigations should verify `public.credits.amount`.

`invalidateCredits` in `apps/web/lib/credits-query.ts` refreshes active queries
after non-cancelled generation requests, including split segments and retries,
and on call-token 402s, call disconnect, or a balance-error Retry. Disconnect
scopes the refresh to the verified user. Cache hits skip it because they do not
charge. Streaming errors wait for the refund attempt. Cancellation is best-effort:
provider work that has finished can retain a charge during upload or reconciliation.
The aborted fetch cannot confirm settlement, so it skips immediate invalidation
to avoid caching a temporary reservation before a refund. A late charge can leave
the sidebar and Crisp balance higher than the database until another refresh;
`staleTime` does not bound that delay.

At JSON and SSE finalization, the route reports a Sentry warning when it observes
an aborted request with positive reconciled `creditsDebited`. The event uses
`flow:generation-charge-retained-after-cancellation` and includes the transport,
model, charged credits, and user ID. The server's `beforeSend` filter strips
request data, breadcrumbs, and unrelated context from these events. Filter by
the production environment to count confirmed cases. Cancellations observed only
after finalization are not captured, so this is a lower bound on impact, not a
complete count of disconnects. Failed refunds have separate Sentry reporting.

Cloning invalidates credits once `/api/clone-voice` responds, whether it
succeeded or failed. The route awaits its reservation refund before responding,
so the refreshed balance is settled, including a charge kept after a failed
refund. A cancelled or failed fetch cannot confirm settlement, so it skips the
refresh. Unlike generation, a cancelled clone is usually still charged: the
route passes the abort signal only to reference-audio enhancement, so provider
generation and upload finish and keep the reservation. The sidebar and Crisp
then show the pre-clone balance until the next refetch.

Crisp holds a session snapshot, not a live balance. If a refreshed query does
not reach Crisp, check the claims and paid-status lookups before
`Crisp.session.setData`.

### R2 Buckets

- Dashboard TTS, cloning output, and Replicate reference uploads use
  `R2_BUCKET_NAME`.
- External API speech uses `R2_SPEECH_API_BUCKET_NAME` and its dedicated public
  base URL.
- PostgreSQL stores metadata and URLs; binary audio lives in R2.

## Caching and Rate Limiting

For dashboard TTS and voice cloning, see [audio cache expiry](#dashboard-speech-generation).
Cache hits return the existing URL and consume zero credits.

- TTS keys use a SHA-256 digest of the rendered text, voice, effective model,
  seed, temperature, and speed. The stored digest is truncated to eight hex
  characters.
- Clone keys use locale, provider, text, processed reference-audio hash, and
  enhancement mode.
- Paid and free dashboard TTS outputs use separate R2 path prefixes.
- `/api/v1/speech` bypasses this cache and always generates fresh audio.

The Redis key of each entry is the output's main-bucket R2 key, stored as
`audio_files.storage_key`. History and account deletion evict entries through
`apps/web/lib/redis/audio-url-cache.ts`.

External API rate limiting uses an Upstash token bucket with a capacity and
refill rate of 60 requests per minute per API key hash.

## Repository Map

```text
apps/
├── web/
│   ├── app/[lang]/                    # Localized product routes
│   │   ├── (auth)/                    # Login and signup
│   │   ├── (dashboard)/dashboard/     # Generate, clone, call, usage, billing
│   │   ├── blog/                      # Contentlayer-backed blog
│   │   └── tools/                     # Browser audio utilities
│   ├── app/api/
│   │   ├── generate-voice/            # Dashboard TTS
│   │   ├── clone-voice/               # Dashboard voice cloning
│   │   ├── call-token/                # LiveKit token and agent dispatch
│   │   ├── call-sessions/analyze/     # Webhook enqueue and scheduled batch drain
│   │   ├── characters/                # Custom character CRUD
│   │   ├── memories/                  # User memory erasure
│   │   ├── api-keys/                  # External API key management
│   │   ├── billing/                   # Dashboard API usage billing
│   │   ├── stripe/                    # Checkout and webhooks
│   │   └── v1/                        # External REST API
│   ├── components/                    # Shared and feature UI
│   ├── data/                          # Call models, voices, scenes, defaults
│   ├── hooks/                         # Call, audio, and client state
│   ├── lib/                           # API, Supabase, storage, AI, and billing
│   ├── messages/                      # next-intl locale files
│   ├── supabase/migrations/           # PostgreSQL schema and RLS
│   ├── tests/                         # Vitest tests
│   └── e2e/                           # Playwright tests
├── docs/
│   ├── content/                       # Fumadocs MDX content
│   └── src/                           # Docs app and OpenAPI generation
scripts/                               # Analysis, backfill, refund, and maintenance tools
```
