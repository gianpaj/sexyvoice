# Agent Note: Saved character voice in call tokens

Status: implemented — selected character calls use the saved voice and model.

## Problem

An open call tab can hold an older character configuration after a save in
another tab. Combining that voice with the current prompt can give a character
the wrong voice or provider.

## Decision

`/api/call-token` resolves the voice and normalized model from the same
character read that supplies the prompt. The built-in voice comes from
`characters.voice_id`. A clone uses the saved audio reference and must match
the caller and the saved model's provider.

## Alternatives considered

- Refresh the character before starting the call. A save between that fetch
  and token creation would still leave two snapshots in play.
- Read only `characters.voice_id`. Clones share that foreign key and need
  their individual audio reference and model.

## Consequences

The token uses the prompt, voice, and model saved when the route reads the
character. A deleted or inaccessible saved voice blocks the call until the
character has a usable voice. Language, temperature, and maximum output
tokens come from the request. Ad hoc calls also use the submitted voice and
model.
