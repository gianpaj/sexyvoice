const GEMINI_38_DISPLAY_NAMES: Record<string, string> = {
  'es-419-advisor-4': 'Mariana',
  'es-419-assistant-9': 'Diego',
  'es-419-commercial-1': 'Santiago',
  'es-419-concierge-5': 'Renata',
  'es-419-csagent-8': 'Alex',
  'es-419-podcaster-1': 'Emiliano',
  'es-419-training-8': 'Camila',
  'es-419-tutor-3': 'Ximena',
  'es-es-advisor-8': 'Clara',
  'es-es-assistant-3': 'Hugo',
  'es-es-commercial-7': 'Valeria',
  'es-es-concierge-3': 'Inés',
  'es-es-csagent-6': 'Elena',
  'es-es-podcaster-7': 'Mateo',
  'es-es-techagent-5': 'Lucía',
  'es-es-training-12': 'Alba',
  'es-es-tutor-12': 'Sofía',
  voice_1n3ne2q96iaf: 'Vivienne',
};

/** Workspace clones of Grok voices; Inworld derives their IDs. */
const INWORLD_DISPLAY_NAMES: Record<string, string> = {
  'default-g16raugwkppmeeuex7qjla__sexyvoice_ara': 'Ara',
  'default-g16raugwkppmeeuex7qjla__sexyvoice_carina_b': 'Carina',
  'default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d': 'Eve',
  'default-g16raugwkppmeeuex7qjla__sexyvoice_leo_b': 'Leo',
  'default-g16raugwkppmeeuex7qjla__sexyvoice_rex': 'Rex',
  'default-g16raugwkppmeeuex7qjla__sexyvoice_sal_b': 'Sal',
};

const DISPLAY_NAMES: Record<string, Record<string, string>> = {
  gpro38: GEMINI_38_DISPLAY_NAMES,
  inworld: INWORLD_DISPLAY_NAMES,
};

/** Display labels only. Keep the stored name for provider requests and API identifiers. */
export function getVoiceDisplayName(voice: {
  model: string;
  name: string;
}): string {
  const names = DISPLAY_NAMES[voice.model];
  if (names && Object.hasOwn(names, voice.name)) return names[voice.name];
  return voice.name.charAt(0).toUpperCase() + voice.name.slice(1);
}
