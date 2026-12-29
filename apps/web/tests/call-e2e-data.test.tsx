import { captureException } from '@sentry/nextjs';
import { prefetchQuery } from '@supabase-cache-helpers/postgrest-react-query';
import { cookies } from 'next/headers';
import type { ComponentProps, ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import CallLayout from '@/app/[lang]/(dashboard)/dashboard/call/layout';
import CallPage from '@/app/[lang]/(dashboard)/dashboard/call/page';
import DashboardUI from '@/app/[lang]/(dashboard)/dashboard.ui';
import DashboardLayout from '@/app/[lang]/(dashboard)/layout';
import { CallExperience } from '@/components/call/call-experience';
import CreditsSection from '@/components/credits-section';
import { PlaygroundStateProvider } from '@/hooks/use-playground-state';
import { getE2ECallUser } from '@/lib/e2e-call-user';
import {
  E2E_CALL_VOICES,
  E2E_CREDIT_TRANSACTIONS,
  E2E_PUBLIC_CALL_CHARACTERS,
  E2E_SAVED_CALL_VOICES,
  isE2E,
} from '@/lib/e2e-mocks';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getCallBlock } from '@/lib/supabase/call-block';
import {
  getCallVoices,
  getCreditTransactionAmounts,
  getPublicCallCharacterPrompts,
  getPublicCallCharacters,
  getUserCallCharacters,
  hasUserPaid,
} from '@/lib/supabase/queries';
import { getCreditsQuery } from '@/lib/supabase/queries.client';
import { createClient } from '@/lib/supabase/server';

vi.mock('server-only', () => ({}));
vi.mock('@sentry/nextjs', () => ({
  captureException: vi.fn(),
  captureMessage: vi.fn(),
}));
vi.mock('@livekit/components-styles', () => ({}));
vi.mock('next/headers', () => ({ cookies: vi.fn() }));
vi.mock('@supabase-cache-helpers/postgrest-react-query', () => ({
  prefetchQuery: vi.fn(),
}));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-query')>()),
  HydrationBoundary: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/react-query-client-provider', () => ({
  ReactQueryClientProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/app/[lang]/(dashboard)/dashboard.ui', () => ({
  default: vi.fn(({ children }: { children: ReactNode }) => children),
}));
vi.mock('@/lib/banners/resolve-banner', () => ({
  resolveActiveBanners: vi.fn(() => []),
}));
vi.mock('@/lib/supabase/queries.client', () => ({
  getCreditsQuery: vi.fn(),
}));
vi.mock('next-intl/server', () => ({
  getMessages: async () => ({}),
  getTranslations: async () => (key: string) => key,
}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/call-voices', () => ({
  getSavedCallVoices: vi.fn(async () => []),
}));
vi.mock('@/lib/supabase/auth', () => ({ getVerifiedClaims: vi.fn() }));
vi.mock('@/lib/supabase/call-block', () => ({ getCallBlock: vi.fn() }));
vi.mock('@/lib/supabase/queries', () => ({
  getCallVoices: vi.fn(),
  getCreditTransactionAmounts: vi.fn(),
  getPublicCallCharacters: vi.fn(),
  getPublicCallCharacterPrompts: vi.fn(),
  getUserCallCharacters: vi.fn(),
  hasUserPaid: vi.fn(),
}));
vi.mock('@/hooks/use-playground-state', () => ({
  PlaygroundStateProvider: vi.fn(
    ({ children }: { children: ReactNode }) => children,
  ),
}));
vi.mock('@/hooks/use-connection', () => ({
  ConnectionProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/call/room-wrapper', () => ({
  RoomWrapper: ({ children }: { children: ReactNode }) => children,
}));
vi.mock('@/components/call/call-experience', () => ({
  CallExperience: vi.fn(
    ({
      children,
      e2eFixtures,
      mobileCredits,
    }: {
      children?: ReactNode;
      e2eFixtures?: boolean;
      mobileCredits?: ReactNode;
    }) => (
      <div data-e2e-call-fixtures={e2eFixtures ? '' : undefined}>
        {mobileCredits}
        {children}
      </div>
    ),
  ),
}));
vi.mock('@/components/credits-section', () => ({ default: vi.fn(() => null) }));
vi.mock('@/components/call/call-faq', () => ({ CallFaq: () => null }));

const userId = 'verified-call-user';
const params = () => Promise.resolve({ lang: 'de' as const });
const liveCredits = [{ amount: 321 }];
const cookieStore = {
  get: vi.fn(),
  getAll: vi.fn(() => []),
};

function setCallUserCookie(value: string | undefined) {
  cookieStore.get.mockImplementation((name: string) =>
    name === 'e2e-call-user' && value !== undefined
      ? { name, value }
      : undefined,
  );
}
const supabase = {} as unknown as Awaited<ReturnType<typeof createClient>>;

function providerProps() {
  expect(PlaygroundStateProvider).toHaveBeenCalledOnce();
  return vi.mocked(PlaygroundStateProvider).mock.calls[0][0];
}

function expectAuthenticated() {
  expect(createClient).toHaveBeenCalledOnce();
  expect(getVerifiedClaims).toHaveBeenCalledExactlyOnceWith(supabase);
}

function expectNoDataCalls() {
  for (const mock of [
    getCallVoices,
    getPublicCallCharacters,
    getPublicCallCharacterPrompts,
    getUserCallCharacters,
    hasUserPaid,
    getCallBlock,
    getCreditTransactionAmounts,
    getCreditsQuery,
    prefetchQuery,
  ]) {
    expect(mock).not.toHaveBeenCalled();
  }
}

function expectPageProps(
  creditTransactions: ComponentProps<
    typeof CreditsSection
  >['creditTransactions'],
  callVoices: ComponentProps<typeof CallExperience>['callVoices'],
  isPaidUser: boolean,
  savedVoices: ComponentProps<typeof CallExperience>['savedVoices'] = [],
) {
  expect(CreditsSection).toHaveBeenCalledOnce();
  expect(vi.mocked(CreditsSection).mock.calls[0][0]).toEqual({
    creditTransactions,
    doNotToggleSidebar: true,
    showMinutes: true,
    userId,
  });
  expect(CallExperience).toHaveBeenCalledOnce();
  expect(vi.mocked(CallExperience).mock.calls[0][0]).toEqual(
    expect.objectContaining({ callVoices, isPaidUser, savedVoices }),
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('E2E_TEST_MODE', 'true');
  vi.stubEnv('VERCEL_ENV', 'preview');
  setCallUserCookie(undefined);
  vi.mocked(cookies).mockResolvedValue(
    cookieStore as unknown as Awaited<ReturnType<typeof cookies>>,
  );
  vi.mocked(getCreditTransactionAmounts).mockResolvedValue(liveCredits);
  vi.mocked(createClient).mockResolvedValue(supabase);
  vi.mocked(getVerifiedClaims).mockResolvedValue({ sub: userId } as NonNullable<
    Awaited<ReturnType<typeof getVerifiedClaims>>
  >);
  vi.mocked(hasUserPaid).mockResolvedValue(true);
  vi.mocked(getCallBlock).mockResolvedValue(null);
  vi.mocked(getPublicCallCharacters).mockResolvedValue([]);
  vi.mocked(getPublicCallCharacterPrompts).mockResolvedValue([]);
  vi.mocked(getUserCallCharacters).mockResolvedValue([]);
  vi.mocked(getCallVoices).mockResolvedValue([]);
});

afterEach(() => vi.unstubAllEnvs());

describe('call E2E data', () => {
  it.each([
    ['free', false, null],
    ['paid', true, null],
    ['free-limit', false, 'free_call_limit'],
    [undefined, false, null],
    ['invalid', false, null],
  ] as const)(
    'resolves cookie=%s to paid=%s, block=%s',
    async (cookie, isPaidUser, callBlock) => {
      setCallUserCookie(cookie);

      await expect(getE2ECallUser()).resolves.toEqual({
        callBlock,
        isPaidUser,
      });
      expect(cookies).toHaveBeenCalledOnce();
      expect(cookieStore.get).toHaveBeenCalledExactlyOnceWith('e2e-call-user');
      expectNoDataCalls();
    },
  );

  it.each([
    ['free', false],
    ['paid', true],
    [undefined, false],
    ['invalid', false],
  ] as const)(
    'shares cookie=%s entitlement across the page and dashboard without live data calls',
    async (cookie, isPaidUser) => {
      setCallUserCookie(cookie);
      vi.mocked(hasUserPaid).mockResolvedValue(!isPaidUser);

      const page = await CallPage({
        params: params(),
        searchParams: Promise.resolve({}),
      });
      const call = CallLayout({ children: page });
      const html = renderToStaticMarkup(
        await DashboardLayout({ children: call, params: params() }),
      );

      expect(html).toContain('data-e2e-call-fixtures=""');
      expectPageProps(
        E2E_CREDIT_TRANSACTIONS,
        E2E_CALL_VOICES,
        isPaidUser,
        isPaidUser ? E2E_SAVED_CALL_VOICES : [],
      );
      expect(DashboardUI).toHaveBeenCalledOnce();
      expect(vi.mocked(DashboardUI).mock.calls[0][0]).toMatchObject({
        creditTransactions: E2E_CREDIT_TRANSACTIONS,
        isPaidUser,
        lang: 'de',
        userId,
      });
      expect(providerProps().initialCustomCharacters).toEqual([]);
      expect(providerProps().defaultPresets?.[0]).toMatchObject(
        isPaidUser
          ? {
              instructions: 'You are Lily, a warm conversation partner.',
              localizedInstructions: {
                de: 'Du bist Lily, eine freundliche Gesprächspartnerin.',
              },
            }
          : { instructions: '', localizedInstructions: {} },
      );
      expect(createClient).toHaveBeenCalledTimes(2);
      expect(getVerifiedClaims).toHaveBeenCalledTimes(2);
      expectNoDataCalls();
    },
  );
  it.each([
    ['true', 'preview', true],
    ['true', undefined, true],
    ['true', 'production', false],
    ['false', 'preview', false],
    [undefined, 'preview', false],
    ['TRUE', 'preview', false],
  ] as const)(
    'gates real isE2E with flag=%s and deployment=%s',
    (flag, env, expected) => {
      vi.stubEnv('E2E_TEST_MODE', flag);
      vi.stubEnv('VERCEL_ENV', env);
      expect(isE2E()).toBe(expected);
    },
  );

  it('maps deterministic public presets in order without fetching live data', async () => {
    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expectAuthenticated();
    expectNoDataCalls();
    const props = providerProps();
    expect(props.initialCustomCharacters).toEqual([]);
    expect(props.defaultPresets?.map((preset) => preset.name)).toEqual([
      'Lily',
      'Ramona',
      'Rafal',
    ]);
    expect(props.defaultPresets?.map((preset) => preset.id)).toEqual(
      E2E_PUBLIC_CALL_CHARACTERS.map((character) => character.id),
    );
    expect(props.defaultPresets?.map((preset) => preset.voiceName)).toEqual([
      'Ara',
      'Eve',
      'Rex',
    ]);
    for (const character of E2E_PUBLIC_CALL_CHARACTERS) {
      expect(character.prompts).toEqual({ type: 'call' });
      expect(character).not.toHaveProperty('user_id');
      expect(
        E2E_CALL_VOICES.find((voice) => voice.id === character.voice_id),
      ).toMatchObject(character.voices);
    }
    expect(props.defaultPresets?.map((preset) => preset.instructions)).toEqual([
      '',
      '',
      '',
    ]);
    expect(props.initialState).toEqual({
      language: 'de',
      selectedPresetId: E2E_PUBLIC_CALL_CHARACTERS[0].id,
    });
  });

  it('hands a return from the Clone page to the experience', async () => {
    renderToStaticMarkup(
      await CallPage({
        params: params(),
        searchParams: Promise.resolve({ custom: '1', voice: 'voice-id' }),
      }),
    );

    expect(
      vi.mocked(CallExperience).mock.lastCall?.[0].returnFromClone,
    ).toEqual({ voiceId: 'voice-id' });
  });

  it.each([
    [undefined, false],
    ['0', false],
    ['1', true],
  ] as const)('sets recording for record=%s to %s', async (record, enabled) => {
    renderToStaticMarkup(
      await CallPage({
        params: params(),
        searchParams: Promise.resolve({ record }),
      }),
    );

    expect(vi.mocked(CallExperience).mock.lastCall?.[0].recordingEnabled).toBe(
      enabled,
    );
  });

  it('passes fixture credits and voices with unpaid entitlement to the page', async () => {
    const html = renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );
    expect(html).toContain('data-e2e-call-fixtures=""');

    expectAuthenticated();
    expectNoDataCalls();
    expectPageProps(E2E_CREDIT_TRANSACTIONS, E2E_CALL_VOICES, false);
  });

  it.each(['preview', 'production'])(
    'checks page authentication before data in %s',
    async (env) => {
      vi.stubEnv('VERCEL_ENV', env);
      vi.mocked(getVerifiedClaims).mockResolvedValue(null);

      const html = renderToStaticMarkup(
        await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
      );

      expect(html).toContain('notLoggedIn');
      expectAuthenticated();
      expectNoDataCalls();
      expect(CreditsSection).not.toHaveBeenCalled();
      expect(CallExperience).not.toHaveBeenCalled();
    },
  );
});

describe.each([
  ['normal mode', 'false', 'preview'],
  ['production with the E2E flag enabled', 'true', 'production'],
])('call live data in %s', (_label, flag, env) => {
  beforeEach(() => {
    vi.stubEnv('E2E_TEST_MODE', flag);
    vi.stubEnv('VERCEL_ENV', env);
  });

  it('ignores a paid fixture cookie in the resolver', async () => {
    setCallUserCookie('paid');

    await expect(getE2ECallUser()).resolves.toBeNull();
    expect(cookies).not.toHaveBeenCalled();
    expect(cookieStore.get).not.toHaveBeenCalled();
  });

  it('uses unpaid database entitlement across the page and dashboard despite a paid cookie', async () => {
    setCallUserCookie('paid');
    vi.mocked(hasUserPaid).mockResolvedValue(false);

    const page = await CallPage({
      params: params(),
      searchParams: Promise.resolve({}),
    });
    const call = CallLayout({ children: page });
    const html = renderToStaticMarkup(
      await DashboardLayout({ children: call, params: params() }),
    );

    expect(html).not.toContain('data-e2e-call-fixtures');
    expectPageProps(liveCredits, [], false);
    expect(DashboardUI).toHaveBeenCalledOnce();
    expect(vi.mocked(DashboardUI).mock.calls[0][0]).toMatchObject({
      creditTransactions: liveCredits,
      isPaidUser: false,
      lang: 'de',
      userId,
    });
    expect(hasUserPaid).toHaveBeenCalledTimes(2);
    for (const args of vi.mocked(hasUserPaid).mock.calls) {
      expect(args).toEqual([userId]);
    }
    // React cache() shares this query across the page and layout per request;
    // the test renders outside a request, so each one calls the mock.
    expect(getCreditTransactionAmounts).toHaveBeenCalledTimes(2);
    expect(getCreditsQuery).toHaveBeenCalledExactlyOnceWith(supabase, userId);
    expect(prefetchQuery).toHaveBeenCalledOnce();
    expect(getPublicCallCharacters).toHaveBeenCalledOnce();
    expect(getCallVoices).toHaveBeenCalledOnce();
    expect(getUserCallCharacters).not.toHaveBeenCalled();
    expect(providerProps().initialCustomCharacters).toEqual([]);
    expect(cookieStore.get).not.toHaveBeenCalled();
  });

  it('loads and maps public and paid custom characters with live instructions', async () => {
    const prompts = {
      localized_prompts: { de: 'Lokalisierte Anweisung' },
      prompt: 'Public prompt',
    };
    const publicCharacter = {
      ...E2E_PUBLIC_CALL_CHARACTERS[0],
      id: 'live-public',
      localized_descriptions: { de: 'Beschreibung', invalid: 42 },
      name: 'Live public',
      prompts: {
        type: 'call' as const,
      },
      session_config: {
        max_output_tokens: 256,
        temperature: 0.4,
        voice: 'Rex',
      },
      voices: { name: 'Ara', sample_url: 'https://example.com/ara.mp3' },
    };
    const customCharacter = {
      ...publicCharacter,
      id: 'live-custom',
      is_public: false,
      name: 'Paid custom',
      prompts,
      session_config: {},
    };
    vi.mocked(getPublicCallCharacters).mockResolvedValue([publicCharacter]);
    vi.mocked(getPublicCallCharacterPrompts).mockResolvedValue([
      { id: publicCharacter.id, prompts },
    ]);
    vi.mocked(getUserCallCharacters).mockResolvedValue([customCharacter]);

    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expectAuthenticated();
    expect(getPublicCallCharacters).toHaveBeenCalledOnce();
    expect(hasUserPaid).toHaveBeenCalledExactlyOnceWith(userId);
    expect(getUserCallCharacters).toHaveBeenCalledExactlyOnceWith(userId);
    expect(getPublicCallCharacterPrompts).toHaveBeenCalledOnce();
    const props = providerProps();
    expect(props.defaultPresets).toHaveLength(1);
    expect(props.defaultPresets?.[0]).toMatchObject({
      id: 'live-public',
      instructions: 'Public prompt',
      isPublic: publicCharacter.is_public,
      localizedDescriptions: { de: 'Beschreibung' },
      localizedInstructions: { de: 'Lokalisierte Anweisung' },
      name: 'Live public',
      promptType: 'call',
      sessionConfig: { maxOutputTokens: 256, temperature: 0.4, voice: 'Rex' },
      voiceName: 'Ara',
      voiceSampleUrl: 'https://example.com/ara.mp3',
    });
    expect(props.initialCustomCharacters).toHaveLength(1);
    expect(props.initialCustomCharacters?.[0]).toMatchObject({
      id: 'live-custom',
      instructions: 'Public prompt',
      isPublic: false,
      name: 'Paid custom',
      sessionConfig: { maxOutputTokens: null, temperature: 0.8, voice: 'Ara' },
    });
    expect(props.initialState).toEqual({
      language: 'de',
      selectedPresetId: 'live-public',
    });
  });

  it('loads the call page when optional public prompt prefills fail', async () => {
    const error = new Error('Public prompts unavailable');
    vi.mocked(getPublicCallCharacterPrompts).mockRejectedValueOnce(error);
    vi.mocked(getPublicCallCharacters).mockResolvedValue([
      E2E_PUBLIC_CALL_CHARACTERS[0],
    ]);

    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expectPageProps(liveCredits, [], true);
    expect(getUserCallCharacters).toHaveBeenCalledExactlyOnceWith(userId);
    expect(providerProps().defaultPresets?.[0]).toMatchObject({
      id: E2E_PUBLIC_CALL_CHARACTERS[0].id,
      instructions: '',
      localizedInstructions: {},
    });
    expect(captureException).toHaveBeenCalledExactlyOnceWith(error, {
      tags: { area: 'call-character-prefill' },
    });
  });

  it('keeps public prompt text out of free-user presets', async () => {
    vi.mocked(hasUserPaid).mockResolvedValue(false);
    vi.mocked(getPublicCallCharacters).mockResolvedValue([
      { ...E2E_PUBLIC_CALL_CHARACTERS[0], id: 'live-public' },
    ]);

    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expect(getPublicCallCharacterPrompts).not.toHaveBeenCalled();
    expect(providerProps().defaultPresets?.[0]).toMatchObject({
      instructions: '',
      localizedInstructions: {},
    });
  });

  it('skips custom characters for unpaid users and handles empty public presets', async () => {
    vi.mocked(hasUserPaid).mockResolvedValue(false);
    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expect(hasUserPaid).toHaveBeenCalledExactlyOnceWith(userId);
    expect(getUserCallCharacters).not.toHaveBeenCalled();
    expect(getPublicCallCharacterPrompts).not.toHaveBeenCalled();
    expect(providerProps()).toMatchObject({
      defaultPresets: [],
      initialCustomCharacters: [],
      initialState: { selectedPresetId: null },
    });
  });

  it('queries live page data scoped to the verified user', async () => {
    const voices = [
      { ...E2E_CALL_VOICES[0], id: 'live-voice', name: 'Live voice' },
    ];
    vi.mocked(getCallVoices).mockResolvedValue(voices);

    const html = renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );
    expect(html).not.toContain('data-e2e-call-fixtures');

    expectAuthenticated();
    expect(getCreditTransactionAmounts).toHaveBeenCalledExactlyOnceWith(userId);
    expect(hasUserPaid).toHaveBeenCalledExactlyOnceWith(userId);
    expect(getCallBlock).toHaveBeenCalledExactlyOnceWith(userId);
    expect(getCallVoices).toHaveBeenCalledOnce();
    expectPageProps(liveCredits, voices, true);
  });

  it('shows Call when the call block check fails', async () => {
    const error = new Error('Credits unavailable');
    vi.mocked(getCallBlock).mockRejectedValue(error);

    renderToStaticMarkup(
      await CallPage({ params: params(), searchParams: Promise.resolve({}) }),
    );

    expect(vi.mocked(CallExperience).mock.calls[0][0].callBlock).toBeNull();
    expect(captureException).toHaveBeenCalledWith(error, {
      extra: { context: 'getCallBlock' },
    });
  });
});
