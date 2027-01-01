# Scripts

## Running operator commands

Run `pnpm <command> --help` from the repository root for options and defaults.
The root aliases delegate to `scripts/package.json`. Explicit path arguments
resolve from the directory you ran the command in; default report outputs
remain under `scripts/` when using the aliases.

Migrated commands look for env files in this order: `scripts/.env.local`,
`apps/web/.env.local`, the root `.env.local`, `scripts/.env`, `apps/web/.env`,
then the root `.env`. The first value wins, and the shell takes precedence
over every file. A command that accepts `--env-file` loads only the requested
files and fails if any is missing.

Migrated Supabase commands print the host, LOCAL or PRODUCTION, and the
access mode before the first request. Reports and dry runs that query
Supabase use a client that rejects writes before they leave the process.
Check the target before confirming a write. The call-analysis scripts retain
the invocation rules documented below.

## Export Wrapped totals

Run the read-only export from the repository root. Supply the year, the
exclusive UTC end date and the audience. This example includes December 15.

```sh
pnpm export-wrapped --year 2027 --before 2027-12-16 --audience all
```

Use `external` to match daily stats or `all` to include internal accounts.
For a full year use January 1 of the following year. The script reads
`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` from the script environment
or `--env-file`. Check the target on stderr. Save the JSON on stdout before
signup pruning combines the cutoff month.

The export includes monthly and year-to-date signups, generated files,
clones, known seconds and text lengths. Check the measured file counts
before quoting totals or averages. Older file counts are lower bounds.
The archive lacks voice IDs, so it cannot establish historical rankings
or distinct voice counts. Use separate evidence for those figures, calls
and paying users. The command leaves the published snapshot untouched.

## Recover historical audio totals

The database owner runs this once in the SQL editor as `postgres`. Follow
the [cleanup runbook](../docs/database-cleanup.md#audio-history) to pause the hard-delete
job before deploying the archive. Wait for any running deletion to finish.

1. Run the entire [recovery script](../apps/web/supabase/recovery/recover-audio-history.sql)
   before the first archived deletion. It creates session-only helpers and
   previews the results without changing stored data. Compare UTC months and
   internal traffic separately.
   `matched` and `file_only` already count through the file table, including
   hidden audio. Only `recoverable` contributes to the backfill. Sum its
   records and review the missing measurement counts.
2. Investigate `conflict` rows with inconsistent owners or source types,
   `duplicate` events, `missing_id` events and `excluded` operations.
   The preview considers speech and voice cloning events only. Samples,
   processing, chat and calls contribute no generations. Events with no
   reliable evidence of generated audio stay out of the totals.
3. If the preview has recoverable files, uncomment the last line and rerun
   the entire script in one request. Compare `newly_recovered_files` with
   the preview total. Reconcile fixed periods with `maintenance.audio_history()`
   before resuming cleanup. Recovered rows make retries return zero. If the
   first archived deletion happened before recovery, the script refuses to
   apply because unmatched IDs can include archived files.

For duration and text averages use the corresponding measured file count.
The result is a lower bound when files and their usage evidence are both gone.

## Generate prepared cloning demos

The voices, delivery prompts, and supported voice/take pairs live in
`apps/web/data/clone-demo-config.ts`. Supply authorized, complete reference
recordings as `kat-reference.mp3` and `heike-reference.mp3` in a local directory.
Use the intended source version; the bundled reference can differ from the R2
objects `clone-demos/kat-reference.mp3` and `clone-demos/heike-reference.mp3`.

Frontend-only language slots and translated draft prompts live separately in
`apps/web/data/clone-demo-languages.ts`. They do not enable generation or imply
that recordings exist. To publish a language, configure its actual voice with
its own authorized reference and matching prompt in `clone-demo-config.ts`,
then publish the corresponding MP3s and manifest entries together. Do not attach
a draft prompt to an existing recording with different text.

Generate all supported pairs with:

```bash
pnpm generate-clone-demos \
  --reference-dir /absolute/path/references \
  --output-dir /absolute/path/new-demo-run
```

To generate one take, add `--voice kat --take sameOriginal` or
`--voice kat --take calmSlow`. `sameOriginal` is available only for Kat. Copy only
the intended result MP3 and its matching request and asset metadata into
`apps/web/data/clone-demo-assets.json`. Replace a reference preview and its
metadata only when intentionally publishing a reference change. Keep unrelated
recordings unchanged.

Requires `MISTRAL_API_KEY`, `ffmpeg`, and `ffprobe`. Optional `--env-file` flags
load explicit environment files. The script preserves the complete reference;
it converts a separate copy to mono, 24 kHz WAV for Mistral. Kat has four
supported takes; Heike has three. Raw generated WAVs remain in the run directory.

Reference playback previews and generated results use 128 kbps MP3. Shared
normalization in `lib/clone-demo-audio.mts` targets -14 LUFS and limits true peaks
to -1.5 dBTP. It measures the decoded MP3 and permits up to four encodes from the
original input to achieve the target within 0.5 LUFS. It never overwrites a source
or existing output. Failure publishes no output MP3.

`generation.json` records input hashes per request, prompts, full-response
latency, estimated provider cost, output durations, and MP3 hashes. Request
metadata is saved before MP3 encoding, so an encoding failure does not require
another provider request. Recover from the retained WAV rather than generating
paid audio again. An unrecorded latency is `null`, not an estimate.

Review the clips and confirm that each take speaks the complete prompt before
publishing assets under `apps/web/public/demo-clones/voxtral-3/`. Merge the
matching report entries into `apps/web/data/clone-demo-assets.json`; preserve
per-request source hashes when changing a voice's reference. The web tests
check asset hashes and prompt consistency. The script does not upload files or
change database rows.

## Generate waveform peaks

Analyze the final, normalized MP3s before uploading those exact files to R2:

```bash
pnpm generate-audio-waveforms
```

The command processes every asset listed in
`apps/web/data/clone-demo-assets.json`, using local files from
`apps/web/public/demo-clones/voxtral-3/`. It preserves the other manifest fields
and adds `waveform: { sourceSha256, peaks }` to each asset. `peaks` contains one
array per audio channel, with 256 signed, normalized amplitudes per channel,
rounded to four decimal places. This is ordinary JSON data, not a WaveSurfer
binary or version-specific format.

For future speaker takes, pass the final local files explicitly:

```bash
pnpm generate-audio-waveforms path/to/italian-anxious.mp3 path/to/spanish-anxious.mp3
```

Explicit files add or update manifest entries keyed by filename. Duplicate
filenames from different directories are rejected. Existing request metadata
and unrelated assets remain unchanged. Adding waveform metadata does not
publish a voice or connect a pending language to an existing reference.

Options:

- `--audio-dir <dir>` changes where manifest-listed files are read. Use a local
  directory of final MP3s or downloads of the exact R2 objects; the script does
  not fetch remote audio.
- `--manifest <file>` selects another existing JSON manifest with an `assets`
  object.
- `--points <number>` selects 1–4096 peaks per channel; the default is 256.
- `--force` recomputes matching entries.

FFmpeg and FFprobe are required only for files needing extraction. The script
skips entries whose audio hash, waveform source hash, and peak count match.
Changing a recording or the requested resolution triggers regeneration. It
updates the manifest atomically after all selected files succeed and checks
for concurrent manifest edits before writing. Audio files are read-only; the command
makes no provider calls or uploads.

The demo reads these peaks from the bundled manifest. Take and reference changes
reuse the waveform renderer instead of fetching and decoding MP3s to draw them.
The native audio element still loads each recording for playback. Missing or
stale waveform hashes fail with a command to regenerate the data.

## Upload files to R2

`upload-r2-files.mts` uploads any file type, including multiple files selected
with a shell glob. From the repository root, upload all prepared clone
demo MP3s with one command:

```bash
pnpm upload-r2-files --bucket sv-audio-files \
  --prefix demo-clones/voxtral-3 --content-type audio/mpeg \
  --public-url https://files.sexyvoice.ai \
  --env-file apps/web/.env.local \
  apps/web/public/demo-clones/voxtral-3/*.mp3
```

Files keep their basenames under the destination prefix. `--bucket` is required;
`--prefix` defaults to the bucket root. `--content-type` applies to the whole
batch and defaults to `application/octet-stream`. Paths are relative to the
working directory. No generation manifest is required.

The command uploads by default. Add `--dry-run` to validate files and print
all destinations without credentials or network requests. Uploads require
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, and `R2_ENDPOINT`; repeat
`--env-file` to load multiple environment files.

The generic command and speech-sample uploader share conditional-write and
verification logic. They refuse to overwrite different objects and verify R2
size, content type, and SHA-256 metadata. `--public-url` additionally checks
public download hashes and content types; omit it for private buckets.
Failures are printed and produce a nonzero exit status while other files
continue uploading. Public verification does not test browser CORS; verify
reference fetching from production and preview origins before switching runtime
URLs. Uploading does not change runtime URLs, delete local files, or write
database rows.

## Restore account billing

Account deletion blocks checkout during cleanup and releases its block when the
request finishes, including handled failures. Users can sign in again only if
the request failed before the Auth update. Restoring billing does not reopen a
closed account. A terminated request or failed Redis release can block
checkout and further deletion requests. Both return `accountBillingBlocked`
with support guidance. A competing reservation returns `accountBillingBusy`
and asks the user to wait. Deletion returns these errors without reporting
Sentry exceptions.
The coordination rules live in
[Architecture](../ARCHITECTURE.md#identity-and-session-handling).

Support can clear the block so the user can keep the account or finish deleting
it:

1. Identify the exact Supabase Auth user ID and verify that their profile exists.
   Review the failed deletion and any partial cleanup with the user; restoring
   billing does not restore deleted files or characters.
2. Confirm in request logs that every deletion request for this user has finished
   or terminated. Ask the user to stop retrying deletion during recovery. An
   expired Redis reservation alone does not prove the cleanup process stopped.
3. Run the command below with the intended environment's `apps/web/.env.local`.
   It uses the existing Upstash environment variables.
   Replace the placeholder with the verified UUID.

```bash
pnpm --filter @sexyvoice/scripts run restore-account-billing -- \
  --env-file apps/web/.env.local \
  --user-id 'verified-auth-user-uuid' \
  --cleanup-stopped
```

`restore-account-billing.mts` validates the UUID and requires `--cleanup-stopped`
after the log checks above. It loads environment files with `loadScriptEnv()`
and calls the shared `restoreAccountBilling` helper.

The helper atomically refuses recovery while a billing or deletion reservation
exists. It deletes only `stripe:account:{userId}:deleted`. It also handles legacy
blocks whose value is `1`. Do not force-delete an operation key to bypass this
check. If it reports `accountBillingBusy`, wait for the request to finish and
its reservation to clear, then repeat the log checks before retrying.

Have the user retry checkout or deletion and record the recovery in the support ticket.
Blocked and busy checkout attempts use the Sentry event types
`checkout_billing_blocked` and `checkout_billing_busy`; Stripe failures use
`checkout_session_creation_error`.

## R2 audio backup

This command copies missing R2 objects to a local drive. It never deletes R2
objects or local files, and it never overwrites an existing local path.

A normal run requires the exact download directory to exist with write and
traversal access. Mount the external volume and create the backup directory
before running the command. The startup check happens before R2 listing, so a
missing volume cannot become a directory on the internal disk. A dry run does
not create or require the download directory.

Back up both complete configured buckets:

```bash
pnpm backup-r2-audio -- \
  --download-dir /Volumes/ExternalHD/sexyvoice-r2-bucket
```

Limit the scan to one or more exact bucket prefixes:

```bash
pnpm backup-r2-audio -- \
  --download-dir /Volumes/ExternalHD/sexyvoice-r2-bucket \
  --source sv-audio-files/generated-audio/,sv-api-speech-audio-files
```

Use `--dry-run` to list, compare, and report without downloading. Use
`--max-download-size 20GB` to cap new transfers. The command selects missing
objects from oldest to newest and can fit a later small object when an older
object exceeds the remaining cap.

The package command sets `NODE_ENV=production` before loading Ink. React's
development reconciler retains performance measurements on every Ink render and
can exhaust the V8 heap during long transfers.

Files keep their full bucket and key under the destination. Existing files with
a simple ETag receive size and MD5 verification. Files with opaque or multipart
ETags receive size-only verification. A mismatch is reported and left untouched.

The command writes `scripts/backups/r2-audio-backup-<timestamp>.json`. It
requires `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`. Default
sources also require `R2_BUCKET_NAME` and `R2_SPEECH_API_BUCKET_NAME`. The R2
credentials need list and read access.

## R2 orphan audio cleanup

This command inventories free-user audio objects that are at least 45 days old
and have no matching `audio_files.storage_key`. It scans only the configured
`generated-audio-free/` and `cloned-audio-free/` locations.

Create an inventory manifest first:

```bash
pnpm cleanup-orphaned-r2-audio
```

Review the JSON under `scripts/backups/` without editing it. The action command
validates the candidate list and all derived totals, so use the manifest as
generated or reject the run. The inventory reports total objects and bytes for
each configured bucket. It also reports scanned objects, objects younger than 45
days, old objects still referenced by the database, and orphan candidates for
every allowed cleanup prefix.

R2 has no aggregate bucket-size response. Inventory paginates all object metadata
to calculate bucket totals. It does not download object contents, and objects
outside the cleanup prefixes can never become candidates.

A cleanup action with `--download` requires the exact download directory to
exist with write and traversal access. Mount the external volume and prepare
that directory before running the action. Cleanup checks it before reading the
manifest or touching R2, so a missing volume cannot become a backup on the
internal disk.

Download one bounded batch to an external drive with:

```bash
pnpm cleanup-orphaned-r2-audio -- \
  --manifest scripts/backups/r2-orphan-candidates-<timestamp>.json \
  --download \
  --download-dir /Volumes/ExternalHD/sexyvoice-r2-bucket \
  --max-download-size 20GB
```

Add `--delete --yes` to delete only objects with verified local copies. To
delete without downloading, use `--delete --force --yes`. `--force` skips only
the local backup check. The command still validates the manifest, checks the
allowlist, refetches database keys, and compares live R2 metadata. Soft-deleted
`audio_files` rows intentionally remain references and continue to protect their
R2 objects.

The command requires:

- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `R2_ENDPOINT`
- `R2_ACCESS_KEY_ID`
- `R2_SECRET_ACCESS_KEY`
- `R2_BUCKET_NAME`
- `R2_SPEECH_API_BUCKET_NAME`
- `KV_REST_API_URL` (deletion mode)
- `KV_REST_API_TOKEN` (deletion mode)

R2 credentials need list, read, and head access. Deletion mode also needs delete
access and refuses to mix a local Supabase URL with a remote R2 endpoint or vice
versa. The destructive loop rechecks and deletes one object at a time to keep
the gap between the final database check and deletion small. After deleting an
object from the main dashboard bucket, the command evicts the matching Redis URL
cache entry.

## Writing a maintenance command

- Use `parseCliArgs`, `inputPath`, `loadScriptEnv` and `runScript` from
  `lib/cli.mts`. The parser strips one leading `--` and rejects unknown
  options; the entry guard reports thrown errors with exit code 1.
- Use `createScriptAdminClient()` from `lib/supabase.mts`, setting
  `readOnly: true` for reports and dry runs. Keep command-specific warnings
  and confirmation policy in the command.
- Use `lib/ledger.mts` for credit reads and adjustments. An adjustment inserts
  its ledger row before changing the balance. A 4xx rejection or a guarded reset
  that matches no balance removes that row. If the server returns 5xx or does
  not respond, the row stays: verify the actual balance before retrying.
- Use `lib/files.mts` for checksums and JSON output, `lib/csv.mts` for CSV,
  `lib/ffmpeg.mts` for ffmpeg and ffprobe, and `lib/r2-keys.mts` for object
  keys and public URLs.
- Register maintained commands in `scripts/package.json` and alias them in
  the root `package.json` as `pnpm --filter @sexyvoice/scripts <command>`.

## Gemini 3.8 voice samples

`gemini-38-catalog.json` contains 28 additive entries: 11 existing Gemini identities,
nine Spain Spanish voices, and eight Mexican Spanish voices. The 2026-09-23
Supabase CLI inventory covers all 36 TTS rows. Its 14 non-Gemini identities are
listed as unsupported in the catalog; they cannot be recreated by selecting their
names in Gemini. Mexican provider IDs use `es-419` with the `Mexico Spanish`
accent; catalog labels use `es-MX`. Catalan is excluded.

Run these commands from `scripts/`. Use `pnpm run <command> --` when passing
`--env-file`, so pnpm forwards the flag to the script. Environment loading uses
`loadScriptEnv()`; `--env-file` accepts an explicit dotenv path and can be repeated.
Existing process variables take precedence. Keep credentials out of arguments and
Git.

```bash
# Validate prompts and output paths without calling Google
pnpm run generate-gemini-speech-samples -- \
  --catalog gemini-38-catalog.json --out generated-speech/gemini-38 --dry-run

# Generate local MP3s directly through Google; requires ffmpeg
pnpm run generate-gemini-speech-samples -- \
  --catalog gemini-38-catalog.json --out generated-speech/gemini-38 \
  --env-file /absolute/path/to/.env.local
```

The generator requires `GOOGLE_GENERATIVE_AI_API_KEY`. It sends the transcript as
text and the delivery direction as speech metadata through the shared web-app
helpers. The 3.8 model receives the exact regional provider ID. Each output uses
`<provider-name>-gpro38-preview.mp3`, matching the live catalog's root-level,
model-suffixed preview convention.

`manifest.json` records catalog IDs, transcripts, directions, file hashes, token
usage, and provider costs. `listen.html` provides local audio controls for the
batch. Open it in a browser and listen before uploading. `--keep-wav` retains the
intermediate audio. Rerunning the same command verifies and skips completed MP3s;
it does not regenerate them. For changed prompts, use a new output directory.
Move any untracked partial output aside before retrying a failed conversion.

### Upload reviewed samples

The separate uploader requires a directory containing `manifest.json`. It accepts
any destination bucket and folder, with `--folder .` selecting the bucket root.
The live catalog uses `sv-audio-files` and `https://files.sexyvoice.ai`.

```bash
pnpm run upload-speech-samples -- \
  --path generated-speech/gemini-38 --bucket sv-audio-files \
  --folder . --public-url https://files.sexyvoice.ai --dry-run

# After listening, explicitly upload the reviewed batch
pnpm run upload-speech-samples -- \
  --path generated-speech/gemini-38 --bucket sv-audio-files \
  --folder . --public-url https://files.sexyvoice.ai \
  --env-file /absolute/path/to/.env.local --upload
```

The default is a dry run with no network requests. `--voices <uuid,uuid>` selects
reviewed catalog entries from the generation manifest. Uploads use the shared R2
client and `R2_ENDPOINT`, `R2_ACCESS_KEY_ID`, and `R2_SECRET_ACCESS_KEY`.
Conditional puts refuse overwrites. A retry can verify an identical existing
object. A different object fails without changing it.

`uploads.json` records the current batch's verified URLs and failures. Verification
checks R2 metadata and the SHA-256 of the public MP3. If a public URL is unavailable,
rerun after it becomes accessible. Final SQL requires the full catalog, so rerun
with all reviewed IDs after any partial batches; identical objects are only
verified again.

### Prepare additive SQL

The checked-in `add-gemini-38-voices.sql` contains the verified 28-row catalog,
with `is_public = false`. It preserves existing rows and skips existing `gpro38`
identities on reruns. Use `--draft` to prepare guarded SQL before upload; after
verification, prepare executable SQL locally:

```bash
pnpm run prepare-gemini-voice-sql -- \
  --catalog gemini-38-catalog.json --samples generated-speech/gemini-38 \
  --out generated-speech/gemini-38/add-voices.sql
```

Friendly labels come from `apps/web/lib/voice-names.ts`. Selectors and the
local listening page show these names; database names, API identifiers, provider
requests, filenames, and cache identities retain the provider IDs.

This command validates catalog, generation, local file hashes, and verified upload
records. It writes SQL without executing it. Deploy `gpro38` support before using
these voices for generation. Database writes follow the
[database rules](../AGENTS.md#mandatory-rules) unless the user explicitly
authorizes an exception.

### Custom Gemini 3.8 voices

Voices designed or replicated in AI Studio have IDs such as
`voice_1n3ne2q96iaf` (Vivienne, created 2026-11-04). Unlike shared library IDs,
a stored voice belongs to the Google project that created it, so
`GOOGLE_GENERATIVE_AI_API_KEY` must come from that project; any other key gets
`404 NOT_FOUND`. Google caps stored voices at 200 per project and gives them a
[1-year TTL](https://aistudio.google.com/docs/voice-design). Recreate the voice
before it expires; a new ID needs a new `voices` row and display label.

Generate a custom voice sample from its own one-voice catalog and output
directory, so the 28-voice batch stays unchanged.

## Clone Grok call voices into Inworld

A built-in Inworld call voice can be a clone of a Grok voice. Generate the
reference with xAI TTS (`XAI_API_KEY`), then clone it in the Inworld workspace
the SexyCall agent uses (`INWORLD_API_KEY` from Vercel production).

1. Generate a 20–25 second reference with `POST https://api.x.ai/v1/tts`,
   using `voice_id` (such as `eve`), `language: 'en'`, and
   `output_format: { codec: 'wav', sample_rate: 44100 }`. Inworld accepts up
   to 30 seconds, and similarity improves with length.
2. Write the text as a call: short lines with Grok tags such as `[pause]`,
   `[sigh]`, `[inhale]`, `[chuckle]`, `<soft>`, `<whisper>`, and `<emphasis>`.
   Grok has no `<gasp>`; use `[inhale]`. Flat narration loses the character's
   delivery in the clone.
3. Clone with `POST https://api.inworld.ai/voices/v1/voices:clone`. Set
   `languageCode: 'en-US'`, since a bare `en` gave Eve an English accent. Send
   the spoken words, with the tags removed, as the sample's `transcription`.
   Set `removeBackgroundNoise: false` for clean TTS audio.
4. Listen to a preview from `POST /tts/v1/voice` (`modelId: 'inworld-tts-2'`)
   beside the Grok reference. Delete rejected clones with
   `DELETE /voices/v1/voices/<id>`.

Inworld allows two clones per minute. The voice ID comes from the display
name: `SexyVoice Eve d` becomes `default-<workspace>__sexyvoice_eve_d`. The
call voice picker would show that ID, so map it to a name in
`INWORLD_DISPLAY_NAMES` in `apps/web/lib/voice-names.ts`. To offer a clone
for custom characters, add a public `voices` row as described in
[public Inworld voices](../docs/devops.md#python-calls-and-nextjs-chat).
`add-inworld-call-voices.sql` adds the rows below, with samples uploaded by
`upload-r2-files`.

| Grok voice | Inworld voice ID                                     |
| ---------- | ---------------------------------------------------- |
| Ara        | `default-g16raugwkppmeeuex7qjla__sexyvoice_ara`      |
| Carina     | `default-g16raugwkppmeeuex7qjla__sexyvoice_carina_b` |
| Rex        | `default-g16raugwkppmeeuex7qjla__sexyvoice_rex`      |
| Sal        | `default-g16raugwkppmeeuex7qjla__sexyvoice_sal_b`    |
| Eve        | `default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d`    |
| Leo        | `default-g16raugwkppmeeuex7qjla__sexyvoice_leo_b`    |

## Audio cleanup comparison

`compare-audio-cleanup.mts` runs local audio through fal cleanup models and
writes a side-by-side listening page. It compares `fal-ai/deepfilternet3`, the
model behind clone reference audio enhancement, with
[`veed/clean-audio`](https://fal.ai/models/veed/clean-audio). Inputs
are trimmed to 60 seconds to match the clone route. Existing outputs are reused.

```bash
# List inputs and estimated cost without calling fal
pnpm compare-audio-cleanup --dry-run ~/samples/cloning

# Clean every file and open generated-speech/audio-cleanup/listen.html
pnpm run compare-audio-cleanup -- --env-file apps/web/.env.local ~/samples/cloning
```

Requires `FAL_KEY`, `ffmpeg`, and `ffprobe`.

VEED Clean Audio is not better than DeepFilterNet3. On 2026-09-30, 44 cloning
samples showed no consistent quality gain; VEED sounded worse on some clips.
VEED costs less on clips longer than 12.5 seconds ($0.0125 per started minute
versus $0.001 per second), but it averaged 12.5 seconds per clip against 6.7
seconds for DeepFilterNet3. Clone enhancement stays on DeepFilterNet3.

## Reset Freeloader Credits Script

Node.js/TypeScript script to reset credits to 0 for users who exploited a bug that prevented credit deduction.

### Quick Start

```bash
# Show help
pnpm reset-freeloader-credits --help

# Test with dry-run flag (no changes made)
pnpm reset-freeloader-credits --dryrun freeloaders.csv

# Test with limited records
pnpm reset-freeloader-credits --dryrun --limit 10 freeloaders.csv

# Run for real (will prompt for confirmation)
pnpm reset-freeloader-credits freeloaders.csv
```

### CLI Options

- `--dryrun` - Run in dry-run mode (no database changes)
- `-l, --limit <number>` - Limit number of records to process
- `-h, --help` - Show help message

### CSV Format

```csv
id,username,created_at,total_credits_received,total_credits_used,current_credits,usage_percentage
26fb4371-...,user@email.com,2025-11-26 16:11:36.930227+00,10000,11856,2464,118.56
```

### Features

- Skips users who have ever paid and balances under 50 without writing ledger rows.
- **CLI options**: `--dryrun`, `--limit`, `--help` flags
- Dry-run mode for safe testing
- UUID validation
- Environment detection (local vs production)
- Individual error handling per user
- Optional audit trail transaction logging
- Detailed progress reporting

### Performance

- 50 users: ~10 seconds (vs ~50 seconds sequential)
- 100 users: ~10 seconds (vs ~100 seconds sequential)
- Processes 10 users per database query

### Documentation

- [RESET_CREDITS_GUIDE.md](./RESET_CREDITS_GUIDE.md) - Complete guide with examples
- [QUICKREF.md](./QUICKREF.md) - Quick reference card
- [identify-freeloaders.sql](./identify-freeloaders.sql) - SQL to find freeloaders

---

## Audit Unexplained Credits Script

Read-only Node.js/TypeScript audit that finds recently changed balances that
cannot be explained by recorded credit transactions and usage events.

### Quick Start

```bash
# Scan users whose balance changed in the last 3 days
pnpm audit-unexplained-credits --days 3

# Raise the reporting threshold (default: 50 credits)
pnpm audit-unexplained-credits --days 7 --min-credits 100

# Limit candidates while testing
pnpm audit-unexplained-credits --days 1 --limit 25
```

### CLI Options

- `--days <number>` - Required lookback window for `credits.updated_at`
- `--min-credits <number>` - Minimum unexplained grant to report; defaults to `50`
- `-l, --limit <number>` - Limit recently changed balances scanned
- `-o, --output <path>` - Set the CSV report path
- `-h, --help` - Show help

### How it works

1. Sets a fixed audit cutoff with a five-minute safety lag.
2. Finds balances updated during the requested window using stable keyset
   pagination.
3. Fetches those users' recorded transaction and customer usage history up to the
   cutoff. Provider attempts do not count toward usage events or last usage time.
4. Rechecks balances and skips any account that changed during the audit.
5. Compares stable balances with the balance explained by the recorded ledger.
6. Prints a summary and, when it flags users, writes a permission-restricted CSV
   report.

### Output columns

The console uses short `snake_case` labels. The CSV uses the corresponding
`camelCase` names and includes additional timestamps and record counts. The
console's `(index)` column is only a display row number.

| Console column     | CSV column               | Meaning                                                                                                                     |
| ------------------ | ------------------------ | --------------------------------------------------------------------------------------------------------------------------- |
| `classification`   | `classification`         | How the unexplained credits appear to have been used.                                                                       |
| `net_ledger`       | `netLedgerCredits`       | Sum of `credit_transactions.amount` through the audit cutoff, including negative adjustments.                               |
| `recorded_usage`   | `recordedUsage`          | Sum of `usage_events.credits_used` through the cutoff. This may exclude older usage recorded before `usage_events` existed. |
| `expected`         | `expectedBalance`        | Balance supported by the ledger after subtracting recorded usage.                                                           |
| `current`          | `currentBalance`         | User's complete balance in `credits.amount`; this is not the suspicious amount.                                             |
| `unexplained`      | `unexplainedGrants`      | Credits in the accounting difference between the current and expected balances.                                             |
| `minimum_used`     | `minimumUnexplainedUsed` | Conservative lower bound for unexplained credits already consumed.                                                          |
| `remaining`        | `unexplainedRemaining`   | Unexplained credits that may remain in the current balance.                                                                 |
| `history_coverage` | `historyCoverage`        | Whether `usage_events` likely covers the account's full history.                                                            |
| `user_id`          | `userId`                 | Supabase user UUID.                                                                                                         |
| `username`         | `username`               | Profile username or email.                                                                                                  |

The reconciliation uses these formulas:

```text
expected = max(0, net_ledger - recorded_usage)
unexplained = max(0, current + recorded_usage - net_ledger)
remaining = min(current, unexplained)
minimum_used = max(0, unexplained - remaining)
```

For example, a user with `600,000` net ledger credits, `17,500` recorded usage,
and a `582,704` current balance has an expected balance of `582,500`. Only the
`204`-credit difference is unexplained; the full `582,704` balance is not
suspicious.

Classifications have these meanings:

- `unspent` - All unexplained credits may remain in the current balance.
- `used` - All unexplained credits must have been consumed.
- `used_and_remaining` - Some unexplained credits must have been consumed, and
  some may remain.
- `invalid_balance` - The current balance is negative and violates the expected
  balance invariant.

`history_coverage` has two values:

- `recorded_events_only` - The account was created after usage event tracking
  began, so recorded usage should cover its full history.
- `partial_pre_usage_events` - The account predates usage event tracking, so the
  audit may omit older usage.

These classifications provide conservative accounting estimates. Credits are
fungible, so the audit cannot identify which specific credits a user consumed.

The script enforces read-only access by rejecting every HTTP method except `GET`
and `HEAD` before it reaches Supabase. It requires
`NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Environment files are
loaded in this order: `scripts/.env.local`, `apps/web/.env.local`, the root
`.env.local`, `scripts/.env`, `apps/web/.env`, then the root `.env`.

The report is an accounting anomaly report, **not proof of abuse and not safe to
use for automatic enforcement**. Historical under-debits and missing opening
balances can also produce residuals. Missing usage events lower the residual
instead, so rows for accounts created before the `usage_events` migration,
marked as partial history, can understate unexplained credits. The audit also
cannot detect forged matching ledger rows.

---

## Backfill Free Call Script

Retroactively sets the `free_call` column on `call_sessions` by checking whether the
user had a paid transaction (`purchase` or `topup`) before the call started.

### Quick Start

```bash
# Show help
pnpm backfill-free-call --help

# Dry-run to preview changes
pnpm backfill-free-call --dryrun

# Dry-run first 50 records
pnpm backfill-free-call --dryrun --limit 50

# Apply changes (prompts for confirmation)
pnpm backfill-free-call
```

### CLI Options

- `--dryrun` - Run in dry-run mode (no database changes)
- `-l, --limit <number>` - Limit number of call sessions to process
- `-h, --help` - Show help message

### What it does

- Fetches `call_sessions` in batches of 1000
- Fetches paid credit transactions in batches of 50 users
- Sets `free_call = true` if the user had **no** paid transaction before the call
- Sets `free_call = false` if the user **had** paid before the call
- Applies updates in batches of 100

### Notes

- Requires `.env` or `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`
- Output timestamps are normalized to second precision

---

## Analyze paid text-to-speech usage

```bash
pnpm analyze-tts
pnpm analyze-tts --user-id <uuid>
pnpm analyze-tts --submit --user-id <uuid>
pnpm analyze-tts --submit --all-users
```

The preview lists each eligible user ID, file count and credit total using
only Supabase metadata. It needs `NEXT_PUBLIC_SUPABASE_URL` and
`SUPABASE_SECRET_KEY`. To select an environment, run
`pnpm run analyze-tts -- --env-file <path>`. The preview is read-only.

The start date is fixed at 30 days before the migration, or the imported
checkpoint date. Smaller balances accumulate across weeks. Each user qualifies once their
unanalyzed dashboard and API speech files total **more than 50,000 credits**.
The script counts the final charge on each active, undeleted file with text
and a paid flag at generation time. It excludes clones and free cache hits.
Use `--user-id` to check one account after a successful generation.

Only use `--all-users` if every eligible account is approved for this analysis.
For individual approvals, submit with `--user-id`. Submission sends the
original text and numbered voice aliases to the xAI Batch API and incurs
provider charges. Text can contain personal details. It uses `XAI_API_KEY`
and the call analysis model, configurable with `XAI_SUMMARY_MODEL`.
Within each selection, the script sends identical text once per user, with
take counts by voice. Case and whitespace matter. Each request covers one
user and up to 100 distinct scripts or 60,000 characters in order of first
use. Project groups apply within a request. Each take keeps its own file
link, credit charge and character count. The script deletes the
xAI input file after saving results or confirming a rejection. Batch input
files expire after 48 hours if cleanup fails or the script stops.

Supabase stores a user-scoped SHA-256 hash on each `tts_analysis_files`
link. A match reuses the most recent classification for that user and exact
text. The new group counts only the new files. The preview includes cache
hits because it reads metadata only. See `tts_analysis` for groups and
`tts_analytics` for the overall summary.

### Weekly schedule and manual collection

The migration leaves scheduling off so you can transfer any outstanding
local work first. Wait for the old writer to exit. If a lock remains, verify
its PID before removing a stale lock. Import the private checkpoint once
from its original worktree. Skip import for a fresh installation.

```bash
pnpm analyze-tts --import-report
pnpm analyze-tts --collect
pnpm analyze-tts --enable-schedule --all-users
```

Import reads `scripts/tts-analysis.json` or `--report <path>`. It transfers
pending requests, remaining file IDs and failures to an empty Supabase queue,
then renames the local checkpoint with an `.imported.json` suffix. Keep this
backup private. Retire the old writer after import.

If `pending.batchId` is missing, keep a private copy and look up
`pending.name` in xAI. If the batch exists, set `pending.batchId` to its
provider ID before importing. If creation is uncertain, leave the checkpoint
intact. Only after confirming that xAI never created the batch, append every
`pending.contexts[].files[].id` to `remaining`, remove `pending`, and import.

In production, Inngest submits on Monday at 03:00 UTC and checks for results
every 15 minutes. Use `--disable-schedule` to pause both jobs. Manual
`--submit` sends batches in parallel and exits after recording their IDs.
Manual `--collect` checks all outstanding batches once, including imported
ones. It never submits new requests. Run `--submit --all-users` after import
to send any remaining work before Monday.

Collection reports each batch separately. For `collection failed`, the CLI
and Inngest report the failed stage and any xAI HTTP status. The next
sweep retries that batch. After 24 hours, an unfinished batch shows as
`overdue` and Inngest logs a warning. Check xAI before releasing any files.
After 48 hours the collector tries to save available results even if the
counters are incomplete. Missing results and expired responses with HTTP
404 or 410 become `missing_result`. Other read errors leave the reservation
in place for the next sweep.

Check `tts_analysis_queue.failure` for provider errors, missing results or
invalid responses. An imported failure with no recorded reason is
`legacy`. Preview retries with `--retry-failed`, then add
`--submit --user-id <uuid>` to retry even below the threshold. Scheduled
runs leave failures for review.

If a batch stays in `check creation`, verify the submitter has exited.
Look up `tts-analysis-<id>` in xAI using the `tts_analysis_batches` row ID.
Record its `provider_id` if it exists. Only after confirming xAI never
created it, delete that unresolved batch row to release the files. The next
submission picks them up.

## Call Transcript Analysis Scripts

Analyze `call_sessions` transcripts with xAI Grok and write one rich row per call
to `call_session_analysis` (language, topic, engagement, sentiment, key requests,
AI issues, etc.), plus an aggregate row to `call_session_analytics`. There are two
entry points that share a single engine (`analyze-call-sessions.mjs`). The
prompt, analysis schema, transcript extraction and xAI Batch API client are
imported from the web app (`apps/web/lib/ai/analyze-call.ts`,
`apps/web/lib/ai/call-analysis-batch.ts`, `apps/web/lib/ai/xai-batch.ts`) via
Node's native type stripping, so the scripts and the scheduled batch drain
write identical rows.

- **`analyze-call-sessions`** - recent / daily-cron run over calls started in the
  last N hours.
- **`backfill-call-analysis`** - one-off catch-up over **all** completed,
  unanalyzed calls (paginated), with model and duration filters.

The live path (not a script) is asynchronous: the `POST /api/call-sessions/analyze`
webhook fired when a call completes only enqueues the session, and the
`call-analysis-batch` Vercel schedule drains the queue through the xAI
Batch API. See the [deployment guide](../docs/devops.md#call-transcript-analysis).

The scripts save successful analyses and count failures in
`call_analysis_queue.attempts`. Both skip sessions with an analysis row and
default to calls of at least 120 seconds.

### Quick Start

```bash
# Show help
pnpm analyze-call-sessions --help
pnpm backfill-call-analysis --help

# Analyze calls from the last 12h (default: 24h)
pnpm analyze-call-sessions --hours=12

# Dry-run: analyze but write CSV + insights instead of the database
pnpm analyze-call-sessions --dry-run

# First real Batch API run is cheapest to validate with a tiny sample
pnpm backfill-call-analysis --limit=2 --debug

# Backfill everything (all completed, unanalyzed calls)
pnpm backfill-call-analysis
```

### Investigate failed analyses

Check queue counts and ages without writing to the database.

```sql
select status, count(*), min(queued_at), max(submitted_at)
from public.call_analysis_queue
group by status;
```

Find sessions whose batch requests xAI declined.

```sql
select session_id
from public.call_analysis_queue
where status = 'failed'
  and last_error = 'Provider declined transcript analysis';
```

After fixing the cause, run `pnpm backfill-call-analysis --retry-failed` to
include recognized batch refusals and sessions that failed three attempts.
Pass `--debug-session=UUID` to analyze one session.

### Engine: xAI Batch API

Both scripts default to the [xAI Batch API](https://docs.x.ai/developers/advanced-api-usage/batch-api):
requests are uploaded as a JSONL batch, then the script block-polls until the
batch completes before writing results. It is discounted and has no per-request
rate limits, at the cost of async latency — best suited to the large backfill.
Use `--realtime` to fall back to synchronous per-call generation (the AI SDK
`generateObject` path) instead.

### CLI Options

Shared by both scripts:

- `--dry-run` - Analyze but write CSV + insights instead of the database
- `--limit=N` - Limit the number of calls to analyze
- `--realtime` (alias `--no-batch`) - Use synchronous xAI calls instead of the Batch API
- `--batch-timeout=N` - Minutes to wait for the batch to finish (default: 60)
- `--debug` - Verbose logging
- `--debug-session=UUID` - Only analyze/debug a specific session id
- `--smoke-test` - Run a tiny xAI request first to validate the model id
- `-h, --help` - Show help message

`analyze-call-sessions` only:

- `--hours=N` - Analyze calls started in the last N hours (default: 24)

`backfill-call-analysis` only:

- `--min-duration=N` - Minimum call duration in seconds (default: 120)
- `--models=a,b,c` - Only analyze these call models

### Environment

Requires `.env` or `.env.local` with:

- `NEXT_PUBLIC_SUPABASE_URL`
- `SUPABASE_SECRET_KEY`
- `XAI_API_KEY`
- `XAI_SUMMARY_MODEL` (optional; defaults to `grok-4.3`)
- `XAI_API_BASE_URL` (optional; defaults to `https://api.x.ai`)

---

## Sentry issue triage

Use this read-only procedure for issue-level crashes and browser/device details.
For handled generation failures and credit complaints, use the
[Gemini application-log investigation](#2-correlate-sentry-application-logs).

Verify the existing CLI authentication and list issues:

```bash
sentry-cli info
sentry-cli issues --org sexyvoiceai --project sexyvoice-ai list
```

The numeric issue ID is in the issue's dashboard URL or the first column of the
CLI issue list. A short ID such as `SEXYVOICE-AI-6C` is not an API issue ID.

To fetch full events, use a token with `event:read` from `SENTRY_AUTH_TOKEN` or
`~/.sentryclirc`. This keeps the token out of command arguments and output:

```bash
python3 - '<numeric-issue-id>' <<'PY'
import configparser
import json
import os
from pathlib import Path
import sys
from urllib.request import Request, urlopen

issue_id = sys.argv[1]
if not issue_id.isdecimal():
    raise SystemExit("Replace <numeric-issue-id> with the issue's numeric ID")
config = configparser.ConfigParser(interpolation=None)
config.read(Path.home() / ".sentryclirc")
token = os.environ.get("SENTRY_AUTH_TOKEN") or config.get("auth", "token", fallback=None)
if not token:
    raise SystemExit("Configure SENTRY_AUTH_TOKEN or ~/.sentryclirc first")
url = f"https://sentry.io/api/0/organizations/sexyvoiceai/issues/{issue_id}/events/?full=true&per_page=10"
request = Request(url, headers={"Authorization": f"Bearer {token}"})
with urlopen(request, timeout=30) as response:
    print(json.dumps(json.load(response), indent=2))
    print("Pagination:", response.headers.get("Link", "none"), file=sys.stderr)
PY
```

The [issue events API](https://docs.sentry.io/api/events/list-an-issues-events/)
caps full-event pages at 10. Follow its `Link` header's next cursor when
`results="true"`; one page is not the complete incident history. Inspect
`dateCreated`, `tags`, `contexts.device`, `contexts.browser`, `contexts.os`, and
`entries` for breadcrumbs, exceptions, and request details. Event contents may
include customer data: keep exports out of the repository and shared reports.
Resolving or muting an issue is a separate action, not part of diagnosis.

## Investigate call attempts

Browser call attempts are in the Axiom `vercel` dataset; the
[architecture overview](../ARCHITECTURE.md#call-attempt-diagnostics) describes
the fields. Run these read-only APL queries in Axiom.

Where calls stop, and why:

```kusto
['vercel']
| where event == 'call_attempt' and _time > ago(7d)
| summarize attempts = count() by outcome, reached, reason
| order by attempts desc
```

Time to first speech and failure rate by country and ICE route:

```kusto
['vercel']
| where event == 'call_attempt' and _time > ago(7d)
| summarize attempts = count(),
    failed = countif(outcome == 'failed'),
    p50 = percentile(['elapsedMs.firstSpeech'], 50),
    p95 = percentile(['elapsedMs.firstSpeech'], 95)
  by ['geo.country'], ['network.ice']
| order by attempts desc
```

An attempt has a `room` only once `/api/call-token` returns one. Failures
without a room stopped in the browser or at the token route, such as
`mic_denied` or `http_403_free_call_limit`, so no agent could join them. Split
failures there first:

```kusto
['vercel']
| where event == 'call_attempt' and _time > ago(7d)
| summarize attempts = count(), failed = countif(outcome == 'failed')
  by view, stage = iff(isempty(room), 'before room', 'after room')
| order by failed desc
```

For attempts with a room, check that the agent received the job. Use
`received job request`, not `reply_latency`: the agent logs `reply_latency`
only for replies to caller speech, so a call that ends after the greeting has
none. LiveKit dispatches the agent when the browser joins the room, so an
attempt that stopped at `token` has no job either. Only `noJob` on rows that
reached `signalConnected` or later points at the agent.

```kusto
let agentJobs = ['livekit-agent']
  | where message == 'received job request' and _time > ago(7d)
  | summarize jobRequests = count() by room;
['vercel']
| where event == 'call_attempt' and _time > ago(7d) and isnotempty(room)
| join kind=leftouter agentJobs on room
| summarize attempts = count(), noJob = countif(isnull(jobRequests))
  by view, outcome, reached
```

For one failed attempt, look up the agent's side by its `room`:

```kusto
['livekit-agent']
| where room == '<room>'
| order by _time asc
```

## Investigate Gemini TTS Errors and Credit Charges

Use this runbook when a user reports that Gemini speech requests failed,
returned defective audio, or consumed credits unexpectedly. It is the canonical
workflow for humans and coding agents. The companion agent instructions are the
`investigate-gemini-tts-credit-report` skill in
[gianpaj/sexyvoice-tools](https://github.com/gianpaj/sexyvoice-tools).

The investigation is read-only. Do not run refund scripts, database mutations,
Supabase RPCs, or any other production write while following it. A refund is a
separate action that requires explicit human approval after the evidence and
amount have been reviewed.

### Inputs and scope

Collect:

- the user's UUID;
- the start and end timestamps in UTC, including enough buffer to catch retries;
- any generation IDs, request IDs, filenames, screenshots, or exact error text;
- whether the complaint concerns an error response, the delivered audio, or
  both.

Do not infer a narrow time window from the report when one can be obtained from
the user or production records. State any assumed window in the final report.
Use a temporary directory outside the repository for logs, downloaded audio,
environment files, and generated reports. These artifacts may contain user text,
email addresses, signed URLs, or other production data.

### Provider attempt evidence

Within the user's UTC window, read `usage_events` for both `customer_usage` and
`provider_attempt` events. Correlate attempts and customer charges by `request_id`;
fallback attempts retain their actual model. Provider rows hold numeric token
counts, estimated `dollar_amount`, and outcome metadata even when no audio file
exists. They consume zero customer credits. NULL tokens or cost mean unknown,
and an estimate does not prove an invoice charge. See
[Gemini provider usage](../ARCHITECTURE.md#gemini-provider-usage) for recording rules.

### 1. Establish the ledger baseline

Run the read-only dispute evidence script to reconcile the complete account
ledger:

```bash
pnpm --filter @sexyvoice/scripts compile-dispute-evidence -- <user-id>
```

The expected balance is:

```text
purchased + freemium + refund adjustments - usage = expected balance
current balance - expected balance = unexplained delta
```

A zero delta means the stored credit balance agrees with the stored ledger. It
does not prove that every delivered artifact was usable. A non-zero delta is a
billing-integrity finding that must be explained before considering any refund.

The script writes a Markdown report containing production account data. Move it
to the temporary investigation directory and remove it after the investigation.
Do not paste irrelevant PII into tickets or the final report.

If the script does not expose a required detail, use the configured Supabase CLI
or database client only for scoped `SELECT`/read-only queries. Inspect the query
before execution. Never use `INSERT`, `UPDATE`, `DELETE`, DDL, RPC calls, or a
script with a write mode during an investigation.

### 2. Correlate Sentry application logs

Use Sentry as the primary source for application errors and handled Gemini
failures. Query the production project across the exact UTC window:

```bash
sentry-cli logs list \
  --org sexyvoiceai \
  --project 4509116876193872 \
  --max-rows 1000 \
  --query 'timestamp:>=<start-iso> timestamp:<=<end-iso> user.id:<user-id>'
```

Start without a level filter. The generation route records several handled
Gemini failures as `warn`, including provider unavailability, rejected input,
quota exhaustion, and responses with no audio. Add terms to `--query` to refine
the results by `level`, message, model, provider response ID, or refund context.
Useful messages include:

- `Gemini voice generation succeeded`;
- `Gemini voice generation returned no audio data`;
- `Gemini voice generation failed`;
- `Gemini provider temporarily unavailable`;
- `Gemini rejected TTS request`;
- `Failed to restore reserved credits`;
- `Failed to refund unused reserved credits`.

`--log-level` controls `sentry-cli`'s own output verbosity; it does not filter
the returned application logs. Filter application levels inside `--query`, such
as `level:error` or `level:warn`.

The `sentry-cli logs` command is beta and may change. Confirm the installed
syntax before adapting a command:

```bash
sentry-cli logs list --org sexyvoiceai --project 4509116876193872 --help
```

Use an existing authenticated CLI configuration with read access to the project;
do not put an auth token in commands, reports, or shared notes. If the first
query returns no rows, keep the same UTC window and broaden the Sentry search by
removing `user.id` and using a supplied response ID, known message, or model.
Narrow busy windows instead of assuming that the 1000-row result cap contains
every matching attempt.

Correlate attempts by `user.id`, timestamp, message, model, response ID,
artifact ID, and credit reservation or refund context. Read the current
generation route before relying on historical message names or refund behavior.

### Vercel fallback

Use Vercel only when Sentry has no matching evidence, the request may have
failed before application logging, or platform HTTP/request metadata is needed:

```bash
vercel logs --environment production --since <start-iso> --until <end-iso> --limit 1000 --json
vercel logs --environment production --since <start-iso> --until <end-iso> --query '<user-id>' --json
vercel logs --environment production --request-id <request-id> --json
```

Label Vercel-only timestamp correlations as inferences unless a request ID,
response ID, or artifact ID joins them to Sentry or database evidence.

Classify each relevant attempt as one of:

- failed before delivery and refunded;
- failed before delivery with no matching refund evidence;
- successful with a persisted delivered artifact;
- successful but the delivered artifact is disputed;
- inconclusive because the log or database evidence is incomplete.

Do not equate an error log or HTTP status with a credit loss, or a success log
with usable audio.

### 3. Inspect delivered Gemini 3.1 artifacts

Run the transcript-duration detector for the exact UTC window:

```bash
pnpm --filter @sexyvoice/scripts find-truncated-gemini31-tts -- \
  --user <user-id> \
  --since <start-iso> \
  --until <end-iso> \
  --out <temporary-directory>/truncation-candidates.json
```

The detector produces short-output candidates and review-only long-output
anomalies, not confirmed defects. Long-output anomalies must not enter refund
calculations. For each disputed or flagged artifact, compare its database
status, credits, model, transcript, duration, provider token metadata, storage
object, and the matching request log. Download audio only when necessary and
keep it in the temporary directory.

Confirm a delivered-audio defect with independent evidence such as listening to
the complete artifact, verifying that transcript content is missing, or finding
that the file is empty, corrupt, or materially shorter than its transcript can
support. One heuristic alone must not determine a refund.

### Audio energy and “silence”

`ffmpeg`'s `silencedetect` filter finds intervals below a selected amplitude
threshold for a minimum duration. It does not prove that those intervals are
inaudible. Quiet speech, room tone, compression artifacts, fades, and poor
recording levels can all fall below the threshold while remaining audible.

For example:

```bash
ffmpeg -i <audio-file> -af silencedetect=noise=-40dB:d=0.5 -f null -
```

Report this result as “approximately N seconds below -40 dBFS for at least 0.5
seconds,” not “N seconds of silence.” Always state the threshold and minimum
duration. Do not use low-energy duration by itself to classify audio as broken
or to calculate a refund.

### 4. Separate findings from hypotheses

Use these evidence classes:

- **Proven billing defect:** a debit or usage charge lacks the expected delivery
  or refund and creates an explainable credit shortfall.
- **Confirmed delivered-audio defect:** the artifact was billed and delivered,
  but independent inspection confirms missing, corrupt, or unusable output.
- **Suspected quality defect:** a heuristic or subjective review raises concern,
  but the expected content may still be audible or present.
- **No discrepancy found:** the ledger reconciles, failures were refunded, and
  no delivered artifact was independently confirmed defective.
- **Inconclusive:** required logs or artifacts are unavailable.

Keep these claims separate. In particular, a reconciled ledger rules out an
unexplained balance mismatch, but it does not rule out compensation for a
confirmed defective artifact.

### 5. Report and clean up

Return:

1. user ID and UTC investigation window;
2. data sources and exact commands used;
3. ledger equation, current balance, expected balance, and delta;
4. request counts by outcome, with request IDs when available;
5. delivered artifacts reviewed and their evidence;
6. proven findings, suspected issues, and confidence labels;
7. proposed credit adjustment, if supported, without executing it;
8. missing evidence and recommended next action.

Before finishing, remove or move to the system Trash all temporary environment
files, logs, reports, signed URLs, and downloaded user audio. State what was
cleaned up and whether anything remains recoverable in Trash.

---

## Find Truncated Gemini 3.1 Flash TTS Script

Read-only Node.js script that flags `gemini-3.1-flash-tts-preview`
`audio_files` whose measured duration is unusually short or long for the stored
transcript. Use it as one signal in the broader
[Gemini TTS investigation](#investigate-gemini-tts-errors-and-credit-charges),
not as proof of truncation or authorization for a refund.

### Why truncation can cause an overcharge

Gemini TTS credits are `ceil(totalTokenCount * 1.1 * multiplier)` where
`totalTokenCount = promptTokenCount + candidatesTokenCount` (see
`apps/web/lib/utils.ts` → `calculateCreditsFromTokens`). If the model reads a
long prompt but produces only part of the requested speech, the prompt tokens
can still contribute to the charge.

### Detection signal and limits

The transcript stored in `audio_files.text_content` (everything after the
`## TRANSCRIPT` marker, see `apps/web/lib/tts/gemini-prompt.ts`) is the text that
should have been spoken. Dividing its character count by `duration` gives
characters per second. An extreme mismatch is a useful truncation signal:

- strong candidate: `~2400 spoken chars / 7.08s ≈ 340 cps`;
- typical example: `~1050 spoken chars / 70.24s ≈ 15 cps`.

Speech rate and stored prompt structure vary. The detector does not verify the
spoken words, audio quality, low-energy passages, or whether the user considers
the artifact usable. Rows with `duration = -1` (the “couldn't measure” sentinel)
are listed as `unknown-duration` and are not judged.

The detector also reports review-only long outputs when:

```text
actual duration > expected duration * long factor
expected duration = spoken characters / normal cps
```

The default long factor is `2`. The check applies only when the transcript meets
`--min-chars`. It records the actual-to-expected duration ratio for review.
Long-output anomalies are quality signals; they do not contribute to candidate
credit exposure or refund commands.

### Quick Start

```bash
# Scan one user in an exact UTC window
pnpm --filter @sexyvoice/scripts find-truncated-gemini31-tts -- \
  --user <user-id> --since <start-iso> --until <end-iso>

# Use a stricter long-output review threshold
pnpm --filter @sexyvoice/scripts find-truncated-gemini31-tts -- \
  --user <user-id> --long-factor 2.5

# Scan the user's complete history for this model
pnpm --filter @sexyvoice/scripts find-truncated-gemini31-tts -- --user <user-id>

# Scan all users
pnpm --filter @sexyvoice/scripts find-truncated-gemini31-tts
```

### CLI Options

- `--user <uuid>` — only scan this `user_id` (default: all users)
- `--threshold <cps>` — flag when spoken characters per second exceed this
  heuristic threshold (default: `30`)
- `--min-chars <n>` — ignore clips whose transcript is shorter than this
  (default: `150`)
- `--normal-cps <cps>` — comparison rate used to estimate duration and the
  “delivered %” column (default: `15`); this is not measured transcript coverage
- `--long-factor <n>` — report output longer than expected by this factor
  (default: `2`; must be greater than `1`)
- `--active-only` — skip soft-deleted rows (`deleted_at` not null)
- `--since <date>` — only scan files created on or after this ISO date/timestamp
- `--until <date>` — only scan files created on or before this ISO date/timestamp
- `--paid-only` — only scan users with a `purchase` or `topup` transaction
- `--out <path>` — JSON report path (default: `./truncated-gemini31-tts.json`)
- `--reason <text>` — reason included in conditional refund instructions

### Output

- A candidate table with characters per second, duration, transcript length,
  estimated delivered percentage, credits, and output/input token ratio.
- A separate `REVIEW-ONLY LONG OUTPUTS` table with actual duration, expected
  duration, and the actual-to-expected ratio. These rows never enter refund
  exposure or refund commands.
- Candidate credit exposure by user. This is not a confirmed refund amount.
- Conditional refund commands retained for a human-approved follow-up. Never
  run them based only on this detector.
- A JSON report with `candidates`, `abnormallyLong`, `unknownDuration`, the
  `summary.abnormallyLong` count, time bounds, thresholds, and explicit
  heuristic/approval warnings.

Independently inspect every candidate and reconcile the account ledger before
proposing a refund. See [Refund Credits Script](#refund-credits-script) only
after a human has approved a confirmed amount.

### Requirements

- `.env` or `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and
  `SUPABASE_SECRET_KEY` (read-only usage).

---

## Refund Credits Script

Interactive Node.js/TypeScript script to process credit refunds for users.

### Features

- Calculates maximum refundable amount based on credits purchased vs. used
- Prevents refunds for freemium-only users
- Links refund to original payment intent
- Optional Stripe charge ID tracking
- Interactive prompts with confirmation
- Smart dollar amount suggestions (uses exact transaction amount when refunding full transaction)
- Shows the ledger reconciliation before processing
- Automatically updates the `credits` table to reflect the refunded amount

### Usage

```bash
# Run with user ID as argument
pnpm refund-credits -- <user-id>

# Or run interactively (will prompt for user ID)
pnpm refund-credits
```

### What it does

1. Fetches all credit transactions for the user
2. Calculates total credits purchased (from `purchase` and `topup` transactions)
3. Calculates total credits used (from `usage_events.credits_used`)
4. Calculates total credits already refunded (from `refund` transactions)
5. Fetches user's credit balance from `credits` table
6. Compares the ledger-derived balance to the actual balance
7. Caps cash refunds at the current balance and purchased credits not already removed by negative adjustments
8. Calculates USD refund amount based on credit rate
9. Prompts for credit amount to refund and which transaction to refund against
10. **Suggests dollar amount**: If refunding full transaction, suggests exact transaction amount; otherwise uses credit rate calculation
11. Prompts for USD amount to refund (can accept suggestion or enter custom amount)
12. Optionally records Stripe charge ID (`ch_...`)
13. Inserts negative credit transaction with `refund` type
14. Updates the `credits` table by calling `decrement_user_credits` function

### Requirements

- `.env` or `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`
- User must have `purchase` or `topup` transactions with `metadata.dollarAmount`
- Freemium-only users cannot be refunded

### Example Output

```
Processing refund for user: xxx-xxx-xxx

=== Credit Refund Calculation ===
Total Credits Purchased: 5000
Total Credits Used: 1200
Total Credits Refunded: 0
Available Credits: 3800
Total Spent: $50.00
Credit Rate: $0.0100 per credit

Max Refundable Credits: 3800
Max Refund Amount: $38.00
```

### How It Works

The script prevents duplicate refunds by tracking all previous refunds and automatically updates the user's credit balance:

**Available Credits Formula:**

```
Available Credits = (Purchased + Topup + Freemium) - Used - Refunded
```

**Maximum Refundable Credits Formula:**

```
Max Refundable = Total Purchased - Total Used - Total Already Refunded
```

**Example scenario:**

- User purchased 5000 credits for $50.00
- User used 1200 credits
- User previously received a refund of 500 credits
- Maximum refundable now: 5000 - 1200 - 500 = **3300 credits** ($33.00)

This ensures:

- Users can't be refunded more than they paid
- Users can't get refunds for credits they've already used
- Users can't receive multiple refunds for the same credits
- Data integrity is validated before processing (calculated vs actual balance)
- The `credits` table accurately reflects the user's remaining credits after refund
- Smart dollar amount suggestions prevent rounding errors on full transaction refunds

### Data Integrity Check

The expected balance is the net sum of ledger amounts (including signed
adjustments) minus recorded usage. Investigate any mismatch before refunding.
In-progress `voice_chat_runs` deduct reserved credits before writing a
`usage_events` row at settlement, so "still owed" can be overstated while a
run is in progress. Wait for it to settle and rerun before acting on the estimate.

### Smart Dollar Amount Suggestions

When you select a transaction to refund:

**If refunding the full transaction amount:**

```
💡 Note: Refunding full transaction amount. Suggested refund: $10.00
Enter USD amount to refund [suggested: $10.00]:
```

The script suggests the exact dollar amount from that transaction's metadata, preventing rounding errors.

**If refunding a partial amount:**

```
Calculated refund based on credit rate: $7.50
Enter USD amount to refund [suggested: $7.50]:
```

The script calculates the amount based on the credit rate (total spent / total credits).

You can press Enter to accept the suggestion, or enter a custom amount.

---

## Batch Refund Credits Script

Processes platform-bug credit refunds in bulk from a CSV of duplicate usage events. Adds credits back to affected users (no USD refund) one by one, with a single confirmation prompt before starting.

### Usage

```bash
# Dry run first to verify CSV parsing and row count
pnpm batch-refund-credits -- dupes.csv --dry-run

# Apply refunds (prompts for confirmation)
pnpm batch-refund-credits -- dupes.csv
```

### CSV Format

Export the duplicate sessions query result as CSV:

```csv
source_id,user_id,event_count,first_event_at,last_event_at,duplicate_credits,duplicate_dollars,end_reasons
38ae34f3-f7fd-48ec-88dc-0955f0722812,8c56bc8d-b16f-4de3-acf7-2f58313b209b,19,2026-05-15 16:45:07+00,2026-05-15 16:47:46+00,72000,null,"[""credit_limit""]"
```

Only `source_id`, `user_id`, and `duplicate_credits` are used. Rows with `duplicate_credits` ≤ 0 or null are skipped automatically.

### SQL to identify duplicate sessions

```sql
WITH dupes AS (
    SELECT
        source_id,
        user_id,
        COUNT(*)                                  AS event_count,
        MIN(occurred_at)                          AS first_event_at,
        MAX(occurred_at)                          AS last_event_at,
        SUM(credits_used)   - MAX(credits_used)   AS duplicate_credits,
        SUM(dollar_amount)  - MAX(dollar_amount)  AS duplicate_dollars,
        ARRAY_AGG(DISTINCT metadata ->> 'end_reason') AS end_reasons
    FROM usage_events
    WHERE source_type = 'live_call'
    GROUP BY source_id, user_id
    HAVING COUNT(*) > 1
)
SELECT * FROM dupes
ORDER BY event_count DESC, last_event_at DESC;
```

### What it does

1. Parses the CSV (handles quoted fields)
2. Shows total rows and total credits to restore, then asks for confirmation
3. Skips calls that already have a matching refund row, reporting its ID. A row
   is not proof that the balance moved; reconcile it if a prior balance update
   failed. Otherwise, inserts a positive `refund` row and calls
   `increment_user_credits`.
4. Continues on per-row errors — failed rows are listed in the summary
5. Exits with code 1 if any rows failed

Each refund transaction is recorded with:

- `type: 'refund'`
- `description: "Refund - Double billing (voice call <source_id_prefix>)"`
- `metadata.reason: "Double billing - voice call"`
- `metadata.sourceId`: the full source_id for traceability

### Requirements

- `.env` or `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`

---

## Compile Dispute Evidence Script

Read-only Node.js/TypeScript script (`compile-dispute-evidence.mts`) that compiles
a single user's complete account data to respond to a Stripe payment dispute
(chargeback). It makes **no** database writes and **no** Stripe API calls — it
only reads from Supabase, so it's safe to run against production.

The output serves two audiences at once: a human-readable summary for deciding
whether to contest or refund the dispute, and a Stripe-ready evidence record
proving the user signed up, paid, and actually used the service.

### Usage

```bash
# Run with user ID as argument
pnpm compile-dispute-evidence -- <user-id>

# Or run interactively (will prompt for user ID)
pnpm compile-dispute-evidence
```

The script prints the report to the console **and** writes a Markdown file to
the current directory: `dispute-<user_id>-<YYYY-MM-DD>.md`, which you can attach
to the Stripe dispute response.

### What it gathers (all scoped to the one user)

1. **Account** — `profiles`: email (`username`), Stripe customer ID
   (`stripe_id`), and signup date. Proves identity and when they joined.
2. **Payments** — `credit_transactions` of type `purchase` / `topup` / `refund`:
   date, credits, USD (`metadata.dollarAmount`), Stripe **Payment Intent**
   (`reference_id`) and **subscription** (`subscription_id`). Links each charge
   to Stripe.
3. **Usage** — `usage_events` aggregated by `source_type` (`tts`,
   `voice_cloning`, `live_call`, API…): event count, total quantity, credits
   used, and first/last `occurred_at`. This append-only audit log is the
   strongest proof the service was used.
4. **Delivered artifacts** (metadata only — no `text_content`, no URLs):
   - `audio_files`: count, total duration, models, and the **first/last paid**
     and **first free** generation dates. Paid/free reflects whether the user
     was a paying customer when the file was generated (`usage.userHasPaid`,
     with the `generated-audio/` vs `generated-audio-free/` `storage_key` folder
     as a fallback) — **not** `credits_used`, which is set for free users too.
   - `voices`: count of voice clones created.
   - `call_sessions`: count, billed minutes, duration, credits used.
5. **Totals & reconciliation** — total paid, credits purchased / freemium /
   used / refunded, current balance vs. expected balance, and the delta
   (`✅` when it reconciles).

### Deciding how much to refund

The reconciliation makes it easy to size a fair refund: refund only the **cash
value of the credits from the disputed charge that haven't been consumed yet**,
at that charge's own rate (`dollarAmount / credits`). Credits the user already
turned into delivered audio represent value delivered and shouldn't be refunded
as cash. When the usage profile looks like abuse (new account, large usage, then
chargeback), the `usage_events` + `audio_files` data is strong evidence to
**contest** the dispute instead.

### Requirements

- `.env` or `.env.local` with `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY`

---

## Check Disposable Emails Script

Node.js script (`check-disposable-emails.mjs`) that fetches the most recently
created `profiles` and checks how many `username` values (which are actually the
user's email) belong to a disposable / temporary email provider. It can
optionally reset the flagged users' credits to 0.

Two independent sources are cross-checked:

1. The `disposable-email-domains-js` npm package (the same one used by the web
   app's signup route, `apps/web/app/auth/signup/route.ts`).
2. The committed `apps/web/lib/disposable-email/deny-domains.json` list from
   [amieiro/disposable-email-domains](https://github.com/amieiro/disposable-email-domains).
   Run `pnpm sync-deny-domains` first if you need to refresh it.

### Quick Start

```bash
# Check the last 10000 profiles (default) and write a summary + CSV
pnpm check-disposable-emails

# Check the last 3000 profiles (paginates past Supabase's 1000-row cap)
pnpm check-disposable-emails -- --limit 3000

# Only profiles created in the last 14 days
pnpm check-disposable-emails -- --days 14

# Preview resetting flagged users' credits to 0 (no DB changes)
pnpm check-disposable-emails -- --days 14 --reset-credits --dry-run

# Apply the reset (prompts for a typed "RESET CREDITS" confirmation)
pnpm check-disposable-emails -- --days 14 --reset-credits

# Apply without the prompt (e.g. CI)
pnpm check-disposable-emails -- --days 14 --reset-credits --yes
```

### CLI Options

- `--limit <n>` - Number of most-recent profiles to fetch (default: 10000).
  A full limit inside a `--days` window aborts before any reset.
- `--days <n>` - Only consider profiles created in the last `<n>` days
- `--out <dir>` - Output directory for the summary / CSV (default: cwd)
- `--deny-list <file>` - Check against a different JSON array of domains
- `--reset-credits` - Reset flagged users' credits to 0
- `--dry-run` - With `--reset-credits`, only report what would change
- `--yes` - Skip the interactive confirmation for a live reset

### Output

- `disposable-emails-summary-<timestamp>.txt` - Counts and percentages by
  source, plus the most common disposable domains (also printed to stdout)
- `disposable-emails-<timestamp>.csv` - Every flagged profile with
  `by_package` / `by_amieiro` columns (gitignored)

### Credit reset

When `--reset-credits` is passed, for each flagged user with a **positive**
balance the script resets their credits. Users are **skipped** when they:

- have ever paid — any `purchase` or `topup` `credit_transactions` row;
- have no credits row or a balance of ≤0; or
- have a balance that moved since it was read.

For each user that is reset, the script:

1. Inserts an audit `credit_transactions` row with:
   - `type: 'refund'` — the `credit_transaction_type` enum has no `penalty` /
     `ban` value, so this reuses `'refund'` (as
     `reset-freeloader-credits.mts` does) and records the real reason in the
     description / metadata.
   - `amount: -<previous balance>`
   - `description: "Credits reset to 0 — disposable email signup (<domain>)"`
   - `metadata.reason: "disposable_email"` plus `domain`, `detected_by`,
     `previous_amount`, and a `timestamp`
2. Sets `credits.amount` to 0 only if it still matches the previous amount.

> ⚠️ Detection is **domain-based** and the amieiro list is broad. Spot-check the
> generated CSV before a manual live reset to make sure no legitimate users are
> caught.

The script exits 1 when any reset fails, so a failed reset fails its CI run.

### CI runs

- **Weekly preview.** `.github/workflows/disposable-emails-sync.yml` runs a dry run
  against the fresh amieiro list and puts the output in the deny-list PR body.
  That PR, and so the preview, exists only in weeks the list changes. Otherwise
  the output is only in the Actions log.
- **Live reset on merge.** `.github/workflows/disposable-emails-reset.yml`
  runs when a change to `deny-domains.json` lands on `main`. It checks the
  committed list against signups since the previous list change, plus a day.
  It posts its output as a comment on the merged PR, because run logs expire
  after 90 days. If it fails, GitHub emails the person who merged.

### Requirements

- `NEXT_PUBLIC_SUPABASE_URL` and `SUPABASE_SECRET_KEY` — loaded in the standard
  [operator command order](#running-operator-commands)

---

## Sync Deny Domains Script

`sync-deny-domains.mjs` regenerates the disposable-domain list bundled into the
web app's signup route. It clones/updates
[amieiro/disposable-email-domains](https://github.com/amieiro/disposable-email-domains)
in `scripts/.cache`, normalizes its deny list (trim, lowercase, dedupe, sort)
and writes it to `apps/web/lib/disposable-email/deny-domains.json` as a minified
JSON array, which the web app imports and turns into a `Set`.

The signup route (`apps/web/app/auth/signup/route.ts`) checks this list **in
addition** to the `disposable-email-domains-js` package, which catches far more
disposable signups (~16% vs ~1.6% of recent profiles in production).

```bash
# Refresh the bundled list (run after amieiro publishes updates)
pnpm sync-deny-domains
```

The generated `deny-domains.json` is ~3 MB; it is committed (so deploys don't
need network access) and excluded from the formatter via `.biomeignore` (kept
minified). TypeScript widens the homogeneous array to `string[]`, so importing it
stays cheap to type-check.

---

## Credit Transactions (Supabase)

### 1. Export Transactions

- Display 500 rows
- Export as SQL

<https://supabase.com/dashboard/project/xx/editor/92829?schema=public&sort=created_at%3Adesc&filter=type%3Aneq%3Afreemium>

```bash
export SUPABASE_DB_URL=postgresql://postgres:xxx@db.yyyy.supabase.co:5432/postgres
```

```bash
psql $SUPABASE_DB_URL -c "COPY (select * from public.credit_transactions order by credit_transactions.id asc nulls last) TO STDOUT WITH CSV HEADER DELIMITER ',';" > credit_transactions_rows.csv
```

### 2. Prepare the CSV

Keep only rows whose `type` is `purchase` or `topup`. For Stripe
comparison, extract `metadata.dollarAmount` into a numeric `dollarAmount`
column, leaving it blank when absent. Keep `reference_id` so payments can
be matched. Save the prepared CSV separately from the raw export.

### 3. Visualize

```bash
python scripts/visualize-transactions.py backups/credit_transactions_rows_2025-10-25T15-38_cleaned.csv
Loading CSV file: backups/credit_transactions_rows_2025-10-25T15-38_cleaned.csv
Successfully loaded x rows
Filtered from x to x transactions (purchase/topup only)

Creating visualizations for x credit transactions...
============================================================
Dashboard saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_dashboard.png
Weekly MTD comparison chart saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_weekly_mtd_comparison.png
Hourly heatmap saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_hourly_heatmap.png
Monthly trends chart saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_monthly_trends.png
User behavior charts saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_user_behavior.png
Daily patterns chart saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_daily_patterns.png
Transaction types chart saved to: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_transaction_types.png

All visualizations created! 📊
Files saved with prefix: backups/credit_transactions_rows_2025-10-25T15-38_cleaned_
```

---

## Waveform Video Generator

Modern audio visualizer that turns any ffmpeg-compatible audio file into a
gradient waveform video with multiple style presets.

### Usage

```bash
# Neon gradient at 60fps with a custom title
python scripts/generate_waveform_video.py input.wav output.mp4 --style neon --fps 60 --title "Deep Night Session"

# Light mode preview at 720p
python scripts/generate_waveform_video.py song.mp3 preview.mp4 --style minimal --width 1280 --height 720
```

### Options

- `--style`: `neon` (default), `minimal`, `sunset`, `forest`
- `--fps`: Frames per second (default 30)
- `--width` / `--height`: Output resolution
- `--title`: Optional text rendered above the waveform
- `--preset`: ffmpeg x264 preset passed through MoviePy

## Stripe Payments Comparison and Analysis Scripts

Run `setup-analysis-environment.sh` to install the Python requirements in a
virtual environment. Export Stripe payment intents with
`get-and-clean-stripe-payments.sh` and raw Supabase transactions with
`get-and-clean-transactions.sh`. The Supabase script only exports data. Follow
[Prepare the CSV](#2-prepare-the-csv) to keep only `purchase` and `topup` rows
and extract `dollarAmount` from `metadata` before comparing the exports:

```bash
python compare-payments.py path/to/stripe_cleaned.csv path/to/transactions_prepared.csv
```

## Credit Transaction Analysis Scripts

Python scripts for analyzing credit transaction data from SexyVoice.ai to extract insights about user purchasing behavior and patterns.

### Basic Analysis

```bash
python analyze-credit-transactions.py path/to/credit_transactions.csv
```

### Create Visualizations

```bash
python visualize-transactions.py path/to/credit_transactions.csv
```
