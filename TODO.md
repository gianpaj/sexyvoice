# TODO

- api New Key button: add tooltip and crown showing that's for paid users
- check usage_logs have the correct dollar cost for Grok TTS generate-voice/route.ts
- self-host Sentry on Hetzner machine
- Generate: if a sample contains tags like `<fast>hi</fast>` or `[sigh]`, highlight/style like in the Grok editor itself

## Agents

## Call

- test and implement text interruptions <https://github.com/livekit/agents-js/pull/998>

## Landing

- fix: landing page audios is not stopping if another audio is played - DONE?
- add audio clones demos on landing page
  - Bruce Lee
  - Sophia Loren
  - a famous Arab female actor like Nesreen Tafesh
  - a famous Arab male actor like Ahmed Helmy
  - a famous Indian female actor like Aishwarya Rai
  - a famous Indian male actor like Amitabh Bachchan (<https://www.youtube.com/watch?v=6certbViicw>)
- Translate website to Arabic
- Translate website to Indian

## Generate page

- add duration to generate audios. if there is a high duration and short text, add warning in `usage` JSON col that the audio may be silent for a long time. - DONE?
- share link & page after an audio has been generated
- Add a Share page for individual generated audio files.
  - Allow user to toggle Sharing profile page in Settings.
  - Allow user to upload profile picture? – after `r2` branch is merged
- Add a warning that if using `<emotion>` in GPro voices, these will not be generated as expected

## Cloning

- fix: voice cloning page. audio demo playback should stop if sample Marilyn is playing and then accordion is hidden / unmounted

- Implement `fakefilter` or `mailchecker` npm packages to block disposable or temporary email address registrations <https://github.com/7c/fakefilter> <https://rapidapi.com/Top-Rated/api/e-mail-check-invalid-or-disposable-domain> e.g `fursee.com`
  - `curl -X GET https://api.usercheck.com/domain/fursee.com`

- daily stats:
  - add num of deleted profiles
- Drip marking - i.e. send an email after the first 5000 credits have been used.

## Payments

- add nowpayments.io to support Crypto

## SEO

- Pages to compare with other TTS services
  - Google HD voice: https://cloud.google.com/text-to-speech?hl=en - doesn't support Speech Synthesis Markup Language (SSML) - price: free up to 1 million characters/month , US$30 per 1 million characters (Chirp 3: HD voices)
  - ElevenLabs

## Analytics

- add Posthog on Login and Signup pages

## Features

- Upload pdf to convert to audio. Long-form context requires splitting into chunks. <https://github.com/Saganaki22/OrpheusTTS-WebUI/blob/b807264412b93f55404d2b50dc0ba8f384585828/orpheus.py#L150>
  <https://github.com/isaiahbjork/orpheus-tts-local/pull/23/files>

## Tests

## Security

- Implement rate limiting to prevent abuse.
- Add Cloudflare Captcha protection.
- Add hCaptcha to Login and Registration forms <https://docs.hcaptcha.com>

## Maintenance

- upgrade to "stripe": "^23.0.0",
- add Global error handling <https://nextjs.org/docs/app/api-reference/file-conventions/error>
- Sentry monitoring with Posthog error linking <https://posthog.com/docs/libraries/node#sentry-integration>
- On user deletion (`scripts/inactive-empty-user-profiles-retention.sql`), `credits` row should be automatically must be deleted on foreign key cascade.
- Make the Terms and Conditions pages easy to read. See how the headlines are on the left-hand side. Auto generate from markdown files e.g. apps/web/policies/terms.mdx

## Research

- Automated Dialogue Replacement (ADR) is a post-production process in filmmaking where actors re-record their dialogue in a studio to improve audio quality or make changes to the script. This technique helps to ensure that the final audio matches the visuals and enhances the overall sound of the film.
- Sound effects (SFX): <https://fal.ai/models/fal-ai/stable-audio>

## Emails

- 'Welcome to SexyVoice!' - Glad to have you on board! (in different languages)

## Later

- Multiple API keys functionality. LLM router (<https://github.com/theopenco/llmgateway>, <https://github.com/BerriAI/litellm>)
- Audio wave preview like <https://www.muna.ai/@kitten-ml/kitten-tts> (canvas)
- Voice list search and preview like <https://platform.inworld.ai/v2/workspaces/default-g16raugwkppmeeuex7qjla/tts-playground>
- add a 'Remove background noise' checkbox in the Voice cloning upload step. (Extra 500 credits). 'You can download the cleaned audio after too'.

## Other Voice cloning demos

- <https://archive.org/details/historysgreatest0000unse>
- Theodore Roosevelt
  - Fellow citizens, we stand at the dawn of a new century, and it is ours to shape with courage and resolve. Remember, the only man who never makes mistakes is the man who never does anything.
- Queen Victoria
  - It is my steadfast wish that we move forward with dignity and compassion. May our empire continue to flourish through unity and understanding.
- Winston Churchill
  - We shall go forward together with resolute hearts. Let us face our challenges with the firmness and courage that have always defined our people.
- Schedule on Grok to research every month top Netflix series which are popular. From those, fine female actress which are 'sex' symbols. Could be in English, Spanish, German, Indian, Arab. From those find video clips of these actress in their series being flirty or seductive.

## Indian TTS

- https://timepay.ai/products/tts - has emotion tags
- https://sarvam.ai
