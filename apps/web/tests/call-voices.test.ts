import { beforeEach, describe, expect, it, vi } from 'vitest';

const { maybeSingle, eq, getCallVoice, select, providerFilter } = vi.hoisted(
  () => ({
    maybeSingle: vi.fn(),
    eq: vi.fn(),
    select: vi.fn(),
    getCallVoice: vi.fn(),
    providerFilter: vi.fn(),
  }),
);
vi.mock('@/lib/supabase/server', () => ({
  createClient: () => ({ from: () => ({ select }) }),
}));
vi.mock('@/lib/supabase/queries', () => ({ getCallVoice }));

import { defaultSessionConfig } from '@/data/default-config';
import { ModelId } from '@/data/models';
import {
  callReadiness,
  callVoiceLabel,
  canChat,
  findCallVoice,
  offeredCallVoices,
  savedVoiceUsers,
  usesCallVoice,
  withCallVoice,
  withOfferedCallVoice,
} from '@/lib/call-voices';
import {
  getOwnedCallVoice,
  resolveCallVoice,
} from '@/lib/supabase/call-voices';

beforeEach(() => {
  vi.clearAllMocks();
  select.mockReturnValue({ eq });
  eq.mockReturnValue({ eq, in: providerFilter, maybeSingle });
  providerFilter.mockReturnValue({ maybeSingle });
  maybeSingle.mockResolvedValue({ data: null, error: null });
});

describe('call voice resolution', () => {
  it('allows the owner to delete a legacy profile', async () => {
    const legacy = { id: 'legacy', provider: 'mistral', voice_id: 'mi-voice' };
    maybeSingle.mockResolvedValueOnce({ data: legacy, error: null });
    expect(await getOwnedCallVoice('legacy', 'owner', 'delete')).toEqual(
      legacy,
    );
    expect(eq.mock.calls).toEqual([
      ['id', 'legacy'],
      ['user_id', 'owner'],
    ]);
    expect(providerFilter).toHaveBeenCalledWith('provider', [
      'inworld',
      'mistral',
    ]);
  });

  it('rejects a saved voice for Grok', async () => {
    expect(
      await resolveCallVoice(
        {
          model: 'grok-voice-think-fast-1.0',
          voice: 'Ara',
          audioReferenceId: 'reference',
        },
        'owner',
      ),
    ).toBeNull();
    expect(getCallVoice).not.toHaveBeenCalled();
    expect(select).not.toHaveBeenCalled();
  });

  it('resolves only the requested owner and Inworld provider', async () => {
    const provider = 'inworld';
    maybeSingle.mockResolvedValue({
      data: {
        id: 'reference',
        name: 'My voice',
        voice_id: 'provider-id',
        provider,
      },
      error: null,
    });
    expect(
      await resolveCallVoice(
        {
          model: `${provider}-tts`,
          voice: 'My voice',
          audioReferenceId: 'reference',
        },
        'owner',
      ),
    ).toEqual({ id: 'reference', name: 'My voice' });
    expect(eq.mock.calls).toEqual([
      ['id', 'reference'],
      ['user_id', 'owner'],
      ['provider', provider],
    ]);
  });

  it('never speaks a saved voice through Gemini Live', async () => {
    expect(
      await resolveCallVoice(
        {
          model: 'gemini-live-1',
          voice: 'My voice',
          audioReferenceId: 'reference',
        },
        'owner',
      ),
    ).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it('points a Gemini Live voice at the Gemini Live model', () => {
    expect(
      withCallVoice(defaultSessionConfig, {
        name: 'Sulafat',
        provider: 'gemini-live',
      }),
    ).toMatchObject({
      audioReferenceId: undefined,
      model: 'gemini-live-1',
      voice: 'Sulafat',
    });
  });

  it('rejects retired Mistral profiles before lookup', async () => {
    expect(
      await resolveCallVoice(
        {
          model: 'mistral-tts',
          voice: 'My voice',
          audioReferenceId: 'reference',
        },
        'owner',
      ),
    ).toBeNull();
    expect(select).not.toHaveBeenCalled();
  });

  it('selects a saved Inworld profile', () => {
    const provider = 'inworld';
    expect(
      withCallVoice(defaultSessionConfig, {
        name: 'My voice',
        savedId: 'reference',
        provider,
      }),
    ).toMatchObject({
      model: `${provider}-tts`,
      audioReferenceId: 'reference',
    });
  });

  it('rejects unavailable or inaccessible profiles', async () => {
    expect(
      await resolveCallVoice(
        {
          model: 'inworld-tts',
          voice: 'My voice',
          audioReferenceId: 'reference',
        },
        'other-user',
      ),
    ).toBeNull();
  });

  it.each([
    ['grok-voice-think-fast-2.0', 'xai'],
    ['inworld-tts', 'inworld'],
    ['gemini-live-1', 'gemini-live'],
  ])(
    'looks up a built-in voice of the %s provider without a reference',
    async (model, provider) => {
      getCallVoice.mockResolvedValue({ id: 'builtin', name: 'Ara' });
      expect(
        await resolveCallVoice({ model, voice: { id: 'builtin' } }, 'caller'),
      ).toEqual({ id: 'builtin', name: 'Ara' });
      expect(getCallVoice).toHaveBeenCalledWith({ id: 'builtin' }, provider);
      expect(select).not.toHaveBeenCalled();
    },
  );
});

describe('savedVoiceUsers', () => {
  it('groups character names by the saved voice they use', () => {
    expect(
      savedVoiceUsers([
        { name: 'Max', session_config: { audioReferenceId: 'a' } },
        { name: 'Lily', session_config: { audioReferenceId: 'a' } },
        { name: 'Marco', session_config: { voice: 'Rex' } },
        { name: 'Nina', session_config: null },
      ]),
    ).toEqual({ a: ['Max', 'Lily'] });
  });
});

describe('built-in call voices', () => {
  const ashley = { name: 'Ashley', provider: 'inworld' };

  it('derives the model from the voice provider', () => {
    expect(withCallVoice(defaultSessionConfig, ashley)).toMatchObject({
      audioReferenceId: undefined,
      model: ModelId.INWORLD_TTS,
      voice: 'Ashley',
    });
  });

  it('tells apart same-named voices of different providers', () => {
    const config = withCallVoice(defaultSessionConfig, ashley);
    expect(usesCallVoice(config, ashley)).toBe(true);
    expect(usesCallVoice(config, { ...ashley, provider: 'xai' })).toBe(false);
  });

  it('labels a cloned Inworld voice by name, not by its voice ID', () => {
    const eve = {
      model: 'inworld',
      name: 'default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d',
    };
    const config = withCallVoice(defaultSessionConfig, {
      name: eve.name,
      provider: eve.model,
    });
    const builtInVoice = findCallVoice(config, [
      { model: 'xai', name: eve.name },
      eve,
    ]);

    expect(builtInVoice).toBe(eve);
    expect(callVoiceLabel(config, builtInVoice)).toBe('Eve');
  });

  it('labels a saved voice with the name its owner chose', () => {
    const config = withCallVoice(defaultSessionConfig, {
      name: 'my voice',
      provider: 'inworld',
      savedId: 'saved-1',
    });

    expect(
      findCallVoice(config, [{ model: 'inworld', name: 'my voice' }]),
    ).toBe(undefined);
    expect(callVoiceLabel(config)).toBe('my voice');
  });
});

describe('offered call voices', () => {
  const grokAra = { model: 'xai', name: 'Ara', type: 'Female' };
  const grokRex = { model: 'xai', name: 'Rex', type: 'Male' };
  const grokLeo = { model: 'xai', name: 'Leo', type: 'Male' };
  const grokSal = { model: 'xai', name: 'Sal', type: 'Neutral' };
  const inworldEve = {
    model: 'inworld',
    name: 'default-g16raugwkppmeeuex7qjla__sexyvoice_eve_d',
    type: 'Female',
  };
  const inworldAra = {
    model: 'inworld',
    name: 'default-g16raugwkppmeeuex7qjla__sexyvoice_ara',
    type: 'Female',
  };
  const inworldRex = {
    model: 'inworld',
    name: 'default-g16raugwkppmeeuex7qjla__sexyvoice_rex',
    type: 'Male',
  };
  const voices = [
    grokAra,
    grokRex,
    grokLeo,
    grokSal,
    inworldEve,
    inworldAra,
    inworldRex,
  ];
  const grokConfig = (name: string) =>
    withCallVoice(defaultSessionConfig, { name, provider: 'xai' });

  it('offers only Inworld voices', () => {
    expect(offeredCallVoices(voices)).toEqual([
      inworldEve,
      inworldAra,
      inworldRex,
    ]);
  });

  it("keeps an edited character's Grok voice", () => {
    expect(offeredCallVoices(voices, grokConfig('Rex'))).toEqual([
      grokRex,
      inworldEve,
      inworldAra,
      inworldRex,
    ]);
  });

  it('offers Gemini Live voices, which have no Inworld clone', () => {
    const sulafat = { model: 'gemini-live', name: 'Sulafat', type: 'Female' };

    expect(offeredCallVoices([grokAra, inworldAra, sulafat])).toEqual([
      inworldAra,
      sulafat,
    ]);
    const config = withCallVoice(defaultSessionConfig, {
      name: 'Sulafat',
      provider: 'gemini-live',
    });
    expect(withOfferedCallVoice(config, [...voices, sulafat])).toBe(config);
  });

  it('offers every voice until an Inworld voice exists', () => {
    expect(offeredCallVoices([grokAra, grokRex])).toEqual([grokAra, grokRex]);
  });

  it('starts a new character on the Inworld voice with the same name', () => {
    expect(withOfferedCallVoice(defaultSessionConfig, voices)).toMatchObject({
      model: ModelId.INWORLD_TTS,
      voice: inworldAra.name,
    });
  });

  it('starts on an Inworld voice of the same type when none shares the name', () => {
    expect(withOfferedCallVoice(grokConfig('Leo'), voices)).toMatchObject({
      model: ModelId.INWORLD_TTS,
      voice: inworldRex.name,
    });
  });

  it('starts on the first Inworld voice when none shares the name or type', () => {
    expect(withOfferedCallVoice(grokConfig('Sal'), voices)).toMatchObject({
      model: ModelId.INWORLD_TTS,
      voice: inworldEve.name,
    });
  });

  it('keeps offered and saved voices, and every voice without Inworld', () => {
    const inworld = withCallVoice(defaultSessionConfig, {
      name: inworldEve.name,
      provider: 'inworld',
    });
    const saved = withCallVoice(defaultSessionConfig, {
      name: 'my voice',
      provider: 'inworld',
      savedId: 'saved-1',
    });

    expect(withOfferedCallVoice(inworld, voices)).toBe(inworld);
    expect(withOfferedCallVoice(saved, voices)).toBe(saved);
    expect(withOfferedCallVoice(defaultSessionConfig, [grokAra])).toBe(
      defaultSessionConfig,
    );
  });
});

describe('callReadiness', () => {
  const voice = { id: 'saved-voice', provider: 'inworld' };
  const own = (audioReferenceId?: string) => ({
    isPublic: false,
    sessionConfig: {
      ...defaultSessionConfig,
      model: ModelId.INWORLD_TTS,
      audioReferenceId,
    },
  });

  it('lets a character with a voice and a personality call', () => {
    expect(
      callReadiness(own('saved-voice'), 'You are Marco.', [voice]),
    ).toEqual({
      canCall: true,
      personalityMissing: false,
      voiceMissing: false,
    });
  });

  it('reports both a deleted voice and a missing personality', () => {
    expect(callReadiness(own('deleted-voice'), '  ', [voice])).toEqual({
      canCall: false,
      personalityMissing: true,
      voiceMissing: true,
    });
  });

  it("treats another provider's saved voice as missing", () => {
    expect(
      callReadiness(own('saved-voice'), 'You are Marco.', [
        { ...voice, provider: 'mistral' },
      ]).voiceMissing,
    ).toBe(true);
  });

  it('never asks a public character for a personality', () => {
    expect(
      callReadiness({ ...own(), isPublic: true }, '', [voice]).canCall,
    ).toBe(true);
  });
});

describe('canChat', () => {
  const inworld = (audioReferenceId?: string) => ({
    ...defaultSessionConfig,
    model: ModelId.INWORLD_TTS,
    audioReferenceId,
  });
  const voices = [
    { id: 'inworld-voice', provider: 'inworld' },
    { id: 'mistral-voice', provider: 'mistral' },
  ];

  it.each([
    ['a public Inworld character', true, '', inworld(), true],
    ['a public Grok character', true, '', defaultSessionConfig, false],
    [
      'a custom character on a saved Inworld voice',
      false,
      'You are Mira.',
      inworld('inworld-voice'),
      true,
    ],
    [
      'a custom character on a built-in Inworld voice',
      false,
      'You are Mira.',
      inworld(),
      true,
    ],
    [
      'a custom character without a personality',
      false,
      ' ',
      inworld('inworld-voice'),
      false,
    ],
    [
      'a custom character on a Mistral voice',
      false,
      'You are Mira.',
      inworld('mistral-voice'),
      false,
    ],
    [
      'a custom character on a deleted voice',
      false,
      'You are Mira.',
      inworld('deleted'),
      false,
    ],
  ])('%s', (_, isPublic, instructions, sessionConfig, expected) => {
    expect(canChat({ instructions, isPublic, sessionConfig }, voices)).toBe(
      expected,
    );
  });
});
