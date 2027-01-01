# Gemini Live 1 calls

Add Google's `gemini-live-1` as a third call model next to Grok Realtime and
Inworld. Callers pick a built-in Gemini Live voice; the voice decides the
model, as it does today. Gemini Live never speaks saved (cloned) voices.

## Decisions

- Customers pay the flat 1,000 credits per minute, as for every model.
- Three voices: Sulafat (female, warm), Achernar (female, soft) and Enceladus
  (male, breathy). Their descriptions end in "(Gemini Live)"; so will the
  Gemini Live character's name.
- Free users can call a public Gemini Live character with credits, within
  their five-minute limit, like any public character.
- The call page offers Brazilian Portuguese (`pt`) and European Portuguese
  (`pt-PT`). `pt-PT` uses a character's `pt` prompt and intro until it has its
  own.
- The Google account is on paid Tier 3.

## What Gemini Live 1 does that shapes the code

Verified against the live API and `livekit-plugins-google` 1.9.5.

1. **No opening history.** Live 1 drops the first chat context. SexyCall seeds
   the character display-name JSON and the caller's preloaded memories as
   chat history, so for Gemini both go in the instructions instead.
2. **Instructions are fixed per session.** LiveKit sends them before the first
   connect, so they apply; later changes would not.
3. **Long calls.** Audio sessions stop at 15 minutes without context
   compression, and Google forces a reconnect about every hour. SexyCall
   compresses past 32k tokens and resumes the session across reconnects.
4. **Every reply bills the whole context.** Measured: `prompt_token_count`
   grows each turn and includes earlier replies as audio tokens.
5. **Thinking tokens.** Even at the minimal level, a reply's total exceeds
   input plus output (177 of 342 tokens on one reply). LiveKit's usage summary
   leaves them out, so SexyCall adds them up from realtime metrics and prices
   them as text output.
6. **Languages.** All 21 call-page codes are accepted. The code sets the
   accent; the reply language follows the prompt, which already names it.
   SexyCall sends `en-US` for `en` and `pt-BR` for `pt`.
7. **API version.** Live is served on `v1beta`. The plugin uses it by default;
   the bare `google-genai` SDK does not.

## Cost per minute

Grok costs us $0.08 per connected minute. A minute costs the caller 1,000
credits, which bring in $0.50 on the starter pack, $0.40 on standard, $0.25 on
pro and about $0.22 on a pro subscription, less with promos. Gemini's audio
alone is about $0.023/min, and context re-reads add more. Estimate, assuming
about 3,000 tokens of conversation and 6 replies per minute:

| Call   | Context capped at 32k, 95% cached | No cache hits   |
| ------ | --------------------------------- | --------------- |
| 10 min | about $0.05/min                   | about $0.31/min |
| 60 min | about $0.07/min                   | about $0.54/min |

Without cache hits, Gemini loses money on pro credits, and on every package
past an hour. SexyCall records the real cost per call in
`usage_events.dollar_amount`, with the breakdown, cached tokens included, in
`metadata.provider_cost` (`strategy = gemini_live_usage`). Daily Stats does not
split call cost by model, so query those rows.

## Built

**SexyCall** (branch `feat/gemini-live-calls`):

- LiveKit 1.9.5 for every plugin, plus `livekit-plugins-google`. This
  supersedes Renovate's open LiveKit 1.9.2 update.
- `gemini-live-1` selector; voices from public `voices` rows with
  `model = 'gemini-live'`.
- Character data and memories in the instructions for Gemini.
- Token pricing with cache and thinking tokens; Gemini responses no longer
  land in the xAI correlation IDs.
- Docs, `.env.example` (`GOOGLE_API_KEY`) and tests.

**SexyVoice** (branch `t3/add-gemini-live-calls`):

- `gemini-live-1` model and `gemini-live` voice provider.
- Openers drop Grok's `<breathy>` markup for every model except Grok.
- `pt-PT` call language with its own opener, and a base-language fallback for
  prompts and intros.
- Local seed voices, an e2e mock voice, ARCHITECTURE.md and devops docs.

## Left to do

1. Your Gemini Live character prompt. It goes in a migration with its prompt
   row and `session_config.model = 'gemini-live-1'`, named "… (Gemini Live)".
2. The samples are on R2 at `files.sexyvoice.ai/gemini-live/<name>.mp3`.
   They sit in a folder because `sulafat.mp3` at the root is the Gemini TTS
   voice's sample.
3. `GOOGLE_API_KEY` is staged on the SexyCall Fly app; the next deploy
   applies it.
4. Test a real call from a local worker with its own `LIVEKIT_AGENT_NAME`:
   a Gemini call past 15 minutes, a muted mic for 3 minutes, and a returning
   caller with memories. Check the long call's cached share in its
   `usage_events` row before step 5.
5. Deploy SexyCall, then merge SexyVoice, then insert the voice rows. They
   take their owner from the Ara call voice:

```sql
insert into public.voices
  (user_id, name, language, model, feature, is_public, type, description,
   sample_url, sort_order)
select ara.user_id, v.name, 'multiple', 'gemini-live', 'call', true,
       v.type, v.description, v.sample_url, v.sort_order
from (select user_id from public.voices
      where model = 'xai' and feature = 'call' and name = 'Ara' limit 1) ara
cross join (values
  ('Sulafat',   'Female', 'Warm and inviting (Gemini Live)',
   'https://files.sexyvoice.ai/gemini-live/sulafat.mp3', 11),
  ('Achernar',  'Female', 'Soft and soothing (Gemini Live)',
   'https://files.sexyvoice.ai/gemini-live/achernar.mp3', 12),
  ('Enceladus', 'Male',   'Breathy and intimate (Gemini Live)',
   'https://files.sexyvoice.ai/gemini-live/enceladus.mp3', 13)
) as v(name, type, description, sample_url, sort_order);
```

Once public, the voices are open to every paid user's custom characters, not
only the curated one. To take them down, hide them; SexyCall and the web app
only use public rows:

```sql
update public.voices set is_public = false where model = 'gemini-live';
```

## Risks

- **Explicit content.** Google's usage policy bans sexually explicit output,
  and the account also serves production TTS. Custom characters can carry
  explicit prompts onto Gemini Live voices. Untested; the existing explicit
  prompts were deliberately not sent to Gemini.
- **PR #809.** Once merged, its `offeredCallVoices` offers new characters only
  Inworld voices. It must keep `gemini-live` voices too.
