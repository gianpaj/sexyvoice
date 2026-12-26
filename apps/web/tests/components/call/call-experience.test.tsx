// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import type { ComponentProps, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { CallExperience } from '@/components/call/call-experience';
import { defaultSessionConfig } from '@/data/default-config';
import { ModelId } from '@/data/models';
import type { CallLanguage } from '@/data/playground-state';
import type { Preset } from '@/data/presets';
import type { DBVoice } from '@/data/voices';
import { PlaygroundStateProvider } from '@/hooks/use-playground-state';
import type { CallBlock } from '@/lib/call-refusal';
import type { SavedCallVoice } from '@/lib/call-voices';
import type { Locale } from '@/lib/i18n/i18n-config';
import { trackCallCompleted } from '@/lib/posthog-browser';
import messages from '@/messages/en.json';

const connection = vi.hoisted(() => ({
  connect: vi.fn(),
  disconnect: vi.fn(),
  microphoneStatus: 'unknown',
  reportMicrophoneError: vi.fn(),
  shouldConnect: false,
  state: 'disconnected',
}));
const toastMock = vi.hoisted(() =>
  Object.assign(vi.fn(), {
    dismiss: vi.fn(),
    error: vi.fn(),
    success: vi.fn(),
  }),
);
const routerPush = vi.hoisted(() => vi.fn());
const routerRefresh = vi.hoisted(() => vi.fn());
const handOff = vi.hoisted(() => vi.fn());
const prepareCall = vi.hoisted(() => vi.fn());
vi.mock('@/components/call/voice-chat-room', () => ({
  prepareCallFromCard: prepareCall,
}));
const convertAudio = vi.hoisted(() => vi.fn());

vi.mock('@livekit/components-react', () => ({
  useConnectionState: () => connection.state,
}));
vi.mock('livekit-client', () => ({
  ConnectionState: {
    Connected: 'connected',
    Connecting: 'connecting',
    Disconnected: 'disconnected',
  },
}));
vi.mock('@/hooks/use-connection', () => ({
  useConnection: () => ({
    connect: connection.connect,
    disconnect: connection.disconnect,
    microphoneStatus: connection.microphoneStatus,
    reportMicrophoneError: connection.reportMicrophoneError,
    shouldConnect: connection.shouldConnect,
  }),
}));
vi.mock('@/hooks/use-call-recording', () => ({
  useCallRecording: () => ({
    files: {},
    mode: null,
    start: vi.fn(),
    stop: vi.fn(),
  }),
}));
vi.mock('@/hooks/use-call-timer', () => ({
  useCallTimer: () => ({ formattedTime: '01:42' }),
}));
vi.mock('@/hooks/use-mobile', () => ({ useIsMobile: () => false }));
vi.mock('next/dynamic', () => ({
  default: () =>
    function InCallView({ preset }: { preset: Preset }) {
      return <div data-testid="in-call-view">{preset.name}</div>;
    },
}));
vi.mock('next/image', () => ({
  default: ({ src }: { src: string }) => (
    // biome-ignore lint/performance/noImgElement: test double for next/image
    <img alt="" height={56} src={src} width={56} />
  ),
}));
vi.mock('sonner', () => ({ toast: toastMock }));
vi.mock('@/app/[lang]/tools/audio-converter/hooks/use-ffmpeg', () => ({
  useFFmpeg: () => ({ convert: convertAudio, ensureLoaded: vi.fn() }),
}));
vi.mock('@/lib/i18n/navigation', () => ({
  Link: ({
    children,
    href,
    ...props
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
  useRouter: () => ({ push: routerPush, refresh: routerRefresh }),
}));

const featured: Preset = {
  id: '6f1d9c2a-0000-4000-8000-000000000001',
  image: 'lily.webp',
  instructions: '',
  isPublic: true,
  localizedDescriptions: { en: 'Shy, warm, and playful.' },
  localizedInstructions: {
    en: 'You are Lily, a warm conversation partner.',
    es: 'Eres Lily, una compañera de conversación amable.',
  },
  name: 'Lily',
  sessionConfig: { ...defaultSessionConfig, voice: 'Ara' },
  voiceName: 'Ara',
  voiceSampleUrl: 'https://cdn.example.com/ara.mp3',
};

const own: Preset = {
  id: '6f1d9c2a-0000-4000-8000-000000000002',
  instructions: 'You are Marco, a patient Italian tutor.',
  isPublic: false,
  localizedDescriptions: { en: 'Patient Italian tutor' },
  localizedInstructions: { en: 'You are Marco, a patient Italian tutor.' },
  name: 'Marco',
  sessionConfig: { ...defaultSessionConfig, voice: 'Rex' },
  voiceName: 'Rex',
};

const callVoices = ['Ara', 'Rex'].map(
  (name, index): DBVoice => ({
    description: `${name} description`,
    feature: 'call',
    id: `voice-${name}`,
    language: 'en',
    model: 'grok',
    name,
    sample_url: `https://cdn.example.com/${name}.mp3`,
    sort_order: index,
    type: null,
  }),
);

const savedVoice: SavedCallVoice = {
  id: '6f1d9c2a-0000-4000-8000-0000000000aa',
  locale: 'en',
  name: 'My voice',
  provider: 'inworld',
};

const clonedVoiceId = '6f1d9c2a-0000-4000-8000-0000000000bb';
let fetchMock: ReturnType<typeof vi.fn>;

function renderExperience({
  callBlock = null,
  customCharacters = [own],
  isPaidUser = true,
  locale = 'en',
  callLanguage = locale,
  openConversation,
  recordingEnabled,
  returnFromClone = null,
  savedVoices = [savedVoice],
}: {
  callBlock?: CallBlock | null;
  customCharacters?: Preset[];
  isPaidUser?: boolean;
  locale?: Locale;
  callLanguage?: CallLanguage;
  openConversation?: ComponentProps<typeof CallExperience>['openConversation'];
  recordingEnabled?: boolean;
  savedVoices?: SavedCallVoice[];
  returnFromClone?: { voiceId: string | null } | null;
} = {}) {
  return render(
    <NextIntlClientProvider locale={locale} messages={messages}>
      <PlaygroundStateProvider
        defaultPresets={[featured]}
        initialCustomCharacters={customCharacters}
        initialState={{ language: callLanguage, selectedPresetId: featured.id }}
      >
        <CallExperience
          callBlock={callBlock}
          callVoices={callVoices}
          isPaidUser={isPaidUser}
          openConversation={openConversation}
          recordingEnabled={recordingEnabled}
          returnFromClone={returnFromClone}
          savedVoices={savedVoices}
        >
          <p>Footer</p>
        </CallExperience>
      </PlaygroundStateProvider>
    </NextIntlClientProvider>,
  );
}

const savedResponse = (body: Record<string, unknown>, id: string) => ({
  id,
  is_public: false,
  localized_descriptions: body.localizedDescriptions,
  name: body.name,
  prompts: { localized_prompts: body.localizedPrompts, prompt: body.prompt },
  session_config: body.sessionConfig,
  voices: { name: body.voiceName },
});

vi.mock('@/lib/posthog-browser', () => ({
  trackCallCompleted: vi.fn(),
  trackUpgrade: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(trackCallCompleted).mockClear();
  window.history.replaceState({}, '', '/en/dashboard/call');
  connection.connect.mockReset().mockResolvedValue(undefined);
  connection.disconnect.mockReset().mockResolvedValue(undefined);
  connection.shouldConnect = false;
  connection.state = 'disconnected';
  connection.microphoneStatus = 'unknown';
  // Like ConnectionProvider, a denial marks the microphone blocked.
  connection.reportMicrophoneError.mockReset().mockImplementation((error) => {
    if (error === 'denied') connection.microphoneStatus = 'blocked';
  });
  toastMock.mockClear().mockReturnValue('toast-id');
  toastMock.dismiss.mockClear();
  toastMock.success.mockClear();
  toastMock.error.mockClear();
  routerPush.mockClear();
  handOff.mockClear();
  prepareCall.mockReset();
  window.scrollTo = vi.fn();
  fetchMock = vi.fn(async (url: string, init: RequestInit) => {
    if (url === '/api/clone-voice') {
      return Response.json({
        audioReferenceId: clonedVoiceId,
        provider: 'inworld',
      });
    }
    if (init.method === 'DELETE') return new Response(null, { status: 200 });
    const body = JSON.parse(String(init.body));
    return Response.json(savedResponse(body, body.id ?? 'new-character-id'), {
      status: body.id ? 200 : 201,
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.stubGlobal(
    'MediaRecorder',
    Object.assign(vi.fn(), { isTypeSupported: () => true }),
  );
});

afterEach(() => vi.unstubAllGlobals());

const lastPostBody = () => {
  const call = fetchMock.mock.calls.findLast(
    ([, init]) => (init as RequestInit).method === 'POST',
  );
  if (!call) throw new Error('No POST request was sent');
  return JSON.parse(String((call[1] as RequestInit).body));
};

describe('CallExperience picker', () => {
  it('lists own and featured characters with a Create card', () => {
    renderExperience();

    const ownSection = screen.getByRole('region', { name: 'Your characters' });
    expect(
      within(ownSection).getByRole('button', { name: /Create a character/ }),
    ).toBeInTheDocument();
    expect(
      within(ownSection).getByRole('button', { name: 'Open Marco' }),
    ).toBeInTheDocument();
    const featuredSection = screen.getByRole('region', { name: 'Featured' });
    expect(
      within(featuredSection).getByRole('button', { name: 'Call Lily' }),
    ).toBeInTheDocument();
    expect(screen.getByText('Footer')).toBeInTheDocument();
  });

  it.each([
    { entry: 'card', recordingEnabled: false, recordQuery: '' },
    { entry: 'panel', recordingEnabled: true, recordQuery: '&record=1' },
  ])(
    'starts a conversation call from an eligible Inworld $entry',
    async ({ entry, recordingEnabled, recordQuery }) => {
      const openConversation = vi.fn().mockResolvedValue('linked-thread');
      const permission = Promise.withResolvers<object>();
      prepareCall.mockReturnValue({
        discard: vi.fn(),
        handOff,
        microphoneReady: permission.promise,
      });
      const clonedCharacter = {
        ...own,
        name: 'Inworld companion',
        sessionConfig: {
          ...own.sessionConfig,
          model: ModelId.INWORLD_TTS,
          audioReferenceId: savedVoice.id,
        },
      };
      renderExperience({
        customCharacters: [clonedCharacter],
        openConversation,
        recordingEnabled,
        savedVoices: [{ ...savedVoice, provider: 'inworld' }],
      });
      const featuredCall = screen.getByRole('button', { name: 'Call Lily' });
      const listen = screen.getByRole('button', { name: 'Listen to Lily' });
      expect(featuredCall.closest('article')).toBe(listen.closest('article'));
      expect(featuredCall.compareDocumentPosition(listen)).toBe(
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
      const user = userEvent.setup();
      if (entry === 'panel') {
        await user.click(
          screen.getByRole('button', { name: 'Open Inworld companion' }),
        );
        const panel = await screen.findByTestId('call-panel');
        const call = within(panel).getByRole('button', {
          name: /^Call$/,
        });
        expect(call.querySelector('svg.lucide-phone-call')).toBeInTheDocument();
        await user.click(call);
      } else {
        await user.click(
          screen.getByRole('button', { name: 'Call Inworld companion' }),
        );
      }
      expect(prepareCall).toHaveBeenCalledExactlyOnceWith({
        characterId: clonedCharacter.id,
        model: ModelId.INWORLD_TTS,
        view: 'chat',
      });
      expect(openConversation).not.toHaveBeenCalled();
      expect(routerPush).not.toHaveBeenCalled();
      permission.resolve({});
      await waitFor(() =>
        expect(routerPush).toHaveBeenCalledWith(
          `/dashboard/call?conversation=linked-thread${recordQuery}`,
        ),
      );
      expect(openConversation).toHaveBeenCalledWith(
        expect.objectContaining({ characterId: clonedCharacter.id }),
      );
      expect(handOff).toHaveBeenCalledExactlyOnceWith('linked-thread');
      expect(connection.connect).not.toHaveBeenCalled();
    },
  );

  it('reports a conversation call that cannot open its conversation', async () => {
    const attempt = { fail: vi.fn() };
    const discard = vi.fn();
    prepareCall.mockReturnValue({
      attempt,
      discard,
      handOff,
      microphoneReady: Promise.resolve({}),
    });
    renderExperience({
      customCharacters: [
        {
          ...own,
          name: 'Inworld companion',
          sessionConfig: {
            ...own.sessionConfig,
            model: ModelId.INWORLD_TTS,
            audioReferenceId: savedVoice.id,
          },
        },
      ],
      openConversation: vi.fn().mockRejectedValue(new Error('down')),
      savedVoices: [{ ...savedVoice, provider: 'inworld' }],
    });
    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Call Inworld companion' }));

    await waitFor(() => expect(discard).toHaveBeenCalledOnce());
    expect(attempt.fail).toHaveBeenCalledExactlyOnceWith(
      'conversation_unavailable',
    );
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('offers an upgrade instead of the creator to free users', () => {
    renderExperience({ customCharacters: [], isPaidUser: false });

    expect(
      screen.queryByRole('button', { name: /Create a character/ }),
    ).not.toBeInTheDocument();
    const upgrade = screen.getByRole('link', { name: /Create a character/ });
    expect(upgrade).toHaveAttribute('href', '/dashboard/credits');
    expect(upgrade).toHaveTextContent(
      messages.call.picker.createUpgradePersonality,
    );
    expect(upgrade).toHaveTextContent(messages.call.picker.createUpgradeVoice);
  });

  it('shows free users that Make your own version needs a plan', async () => {
    const user = userEvent.setup();
    renderExperience({ customCharacters: [], isPaidUser: false });

    await user.click(screen.getByRole('button', { name: 'Open Lily' }));
    const panel = await screen.findByTestId('call-panel');

    expect(
      within(panel).getByRole('button', {
        name: messages.call.panel.makeYourOwn,
      }),
    ).toBeDisabled();
    expect(
      within(panel).getByRole('link', {
        name: messages.call.panel.makeYourOwnUpgrade,
      }),
    ).toHaveAttribute('href', '/dashboard/credits');
  });
});

describe('CallExperience panel', () => {
  it('asks for a new voice when the saved voice was deleted', async () => {
    const user = userEvent.setup();
    renderExperience({
      customCharacters: [
        {
          ...own,
          sessionConfig: {
            ...defaultSessionConfig,
            audioReferenceId: '6f1d9c2a-0000-4000-8000-0000000000cc',
            model: ModelId.INWORLD_TTS,
            voice: 'Deleted voice',
          },
          voiceName: 'Deleted voice',
        },
      ],
    });

    await user.click(screen.getByRole('button', { name: 'Open Marco' }));
    const panel = await screen.findByTestId('call-panel');

    expect(within(panel).getByText('No voice')).toBeInTheDocument();
    expect(within(panel).queryByText('Deleted voice')).not.toBeInTheDocument();
    expect(
      within(panel).queryByRole('button', { name: /^Call$/ }),
    ).not.toBeInTheDocument();
    await user.click(
      within(panel).getByRole('button', { name: 'Choose a voice' }),
    );
    expect(await screen.findByTestId('character-creator')).toBeVisible();
    expect(connection.connect).not.toHaveBeenCalled();
  });

  it('opens the panel from a card and starts the call', async () => {
    const user = userEvent.setup();
    const { rerender, unmount } = renderExperience();
    expect(document.body).not.toHaveAttribute('data-active-call');

    await user.click(screen.getByRole('button', { name: 'Open Lily' }));
    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('heading', { name: 'Lily' })).toBeVisible();
    expect(within(panel).getByText(/Ara description/)).toBeInTheDocument();

    connection.connect.mockImplementation(async () => {
      connection.shouldConnect = true;
    });
    await user.click(within(panel).getByRole('button', { name: 'Start call' }));

    expect(connection.connect).toHaveBeenCalledOnce();
    const tree = () => (
      <NextIntlClientProvider locale="en" messages={messages}>
        <PlaygroundStateProvider
          defaultPresets={[featured]}
          initialCustomCharacters={[own]}
          initialState={{ selectedPresetId: featured.id }}
        >
          <CallExperience
            callBlock={null}
            callVoices={callVoices}
            isPaidUser
            savedVoices={[savedVoice]}
          />
        </PlaygroundStateProvider>
      </NextIntlClientProvider>
    );
    connection.state = 'connected';
    rerender(tree());
    const activeCall = await screen.findByTestId('in-call-view');
    expect(activeCall).toHaveTextContent('Lily');
    expect(document.body).toHaveAttribute('data-active-call');
    expect(trackCallCompleted).not.toHaveBeenCalled();
    connection.state = 'disconnected';
    connection.shouldConnect = false;
    rerender(tree());
    await waitFor(() => expect(trackCallCompleted).toHaveBeenCalledTimes(1));
    unmount();
    expect(document.body).not.toHaveAttribute('data-active-call');
  });

  it("starts a call from a card's Call without opening the panel", async () => {
    const user = userEvent.setup();
    renderExperience();
    connection.connect.mockImplementation(async () => {
      connection.shouldConnect = true;
    });

    await user.click(screen.getByRole('button', { name: 'Call Lily' }));

    await waitFor(() => expect(connection.connect).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('call-panel')).not.toBeInTheDocument();
  });

  it('opens the panel instead when the character has lost its voice', async () => {
    const user = userEvent.setup();
    renderExperience({
      customCharacters: [
        {
          ...own,
          sessionConfig: {
            ...defaultSessionConfig,
            audioReferenceId: '6f1d9c2a-0000-4000-8000-0000000000cc',
            model: ModelId.INWORLD_TTS,
            voice: 'Deleted voice',
          },
        },
      ],
    });

    await user.click(screen.getByRole('button', { name: 'Call Marco' }));

    const panel = await screen.findByTestId('call-panel');
    expect(
      within(panel).getByRole('button', { name: 'Choose a voice' }),
    ).toBeInTheDocument();
    expect(connection.connect).not.toHaveBeenCalled();
  });

  it('opens the panel when a Call finds the microphone blocked', async () => {
    const user = userEvent.setup();
    connection.connect.mockResolvedValueOnce('denied');
    renderExperience();

    await user.click(screen.getByRole('button', { name: 'Call Lily' }));

    expect(await screen.findByTestId('call-panel')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      messages.call.microphone.denied,
    );
  });

  it('shows a conversation call denial even when the permission said ready', async () => {
    connection.microphoneStatus = 'ready';
    prepareCall.mockReturnValue({
      attempt: { fail: vi.fn() },
      discard: vi.fn(),
      handOff,
      microphoneReady: Promise.resolve('denied'),
    });
    renderExperience({
      customCharacters: [
        {
          ...own,
          name: 'Inworld companion',
          sessionConfig: {
            ...own.sessionConfig,
            model: ModelId.INWORLD_TTS,
            audioReferenceId: savedVoice.id,
          },
        },
      ],
      openConversation: vi.fn(),
      savedVoices: [{ ...savedVoice, provider: 'inworld' }],
    });

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Call Inworld companion' }));

    const panel = await screen.findByTestId('call-panel');
    expect(connection.reportMicrophoneError).toHaveBeenCalledWith('denied');
    expect(within(panel).getByRole('alert')).toHaveTextContent(
      messages.call.microphone.denied,
    );

    await userEvent
      .setup()
      .click(within(panel).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(prepareCall).toHaveBeenCalledTimes(2));
    expect(
      within(panel).getByRole('button', { name: 'Try again' }),
    ).toBeEnabled();
  });

  it('explains a microphone the browser already blocks', async () => {
    connection.microphoneStatus = 'blocked';
    renderExperience();

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Open Lily' }));

    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('alert')).toHaveTextContent(
      messages.call.panel.micBlockedHelp.replace('{name}', 'Lily'),
    );
  });

  describe('on iOS', () => {
    beforeEach(() => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) CriOS/131.0 Mobile/15E148 Safari/604.1',
      );
    });
    afterEach(() => vi.restoreAllMocks());

    it('gives iOS Settings steps for a microphone the browser already blocks', async () => {
      connection.microphoneStatus = 'blocked';
      renderExperience();

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Open Lily' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        messages.call.microphone.deniedIos,
      );
    });

    it('gives iOS Settings steps when a Call finds the microphone blocked', async () => {
      connection.connect.mockResolvedValueOnce('denied');
      renderExperience();

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Call Lily' }));

      expect(await screen.findByRole('alert')).toHaveTextContent(
        messages.call.microphone.deniedIos,
      );
    });

    it('keeps a conversation call denial in the panel instead of a toast', async () => {
      prepareCall.mockReturnValue({
        attempt: { fail: vi.fn() },
        discard: vi.fn(),
        handOff,
        microphoneReady: Promise.resolve('denied'),
      });
      const openConversation = vi.fn();
      renderExperience({
        customCharacters: [
          {
            ...own,
            name: 'Inworld companion',
            sessionConfig: {
              ...own.sessionConfig,
              model: ModelId.INWORLD_TTS,
              audioReferenceId: savedVoice.id,
            },
          },
        ],
        openConversation,
        savedVoices: [{ ...savedVoice, provider: 'inworld' }],
      });

      await userEvent
        .setup()
        .click(screen.getByRole('button', { name: 'Call Inworld companion' }));

      const panel = await screen.findByTestId('call-panel');
      expect(within(panel).getByRole('alert')).toHaveTextContent(
        messages.call.microphone.deniedIos,
      );
      expect(toastMock.error).not.toHaveBeenCalled();
      expect(openConversation).not.toHaveBeenCalled();
    });
  });

  it('explains the free call limit before asking for the microphone', async () => {
    const user = userEvent.setup();
    renderExperience({ callBlock: 'free_call_limit', isPaidUser: false });

    await user.click(screen.getByRole('button', { name: 'Call Lily' }));

    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('status')).toHaveTextContent(
      messages.call.freeUserCallLimitExceeded,
    );
    expect(
      within(panel).getByRole('link', {
        name: messages.creditsSection.topupButton,
      }),
    ).toHaveAttribute('href', '/dashboard/credits');
    expect(
      within(panel).queryByRole('button', { name: 'Start call' }),
    ).not.toBeInTheDocument();
    expect(connection.connect).not.toHaveBeenCalled();
  });

  it('explains the block before a conversation call asks for the microphone', async () => {
    const openConversation = vi.fn();
    renderExperience({
      callBlock: 'credits',
      customCharacters: [
        {
          ...own,
          name: 'Inworld companion',
          sessionConfig: {
            ...own.sessionConfig,
            model: ModelId.INWORLD_TTS,
            audioReferenceId: savedVoice.id,
          },
        },
      ],
      openConversation,
      savedVoices: [{ ...savedVoice, provider: 'inworld' }],
    });

    await userEvent
      .setup()
      .click(screen.getByRole('button', { name: 'Call Inworld companion' }));

    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('status')).toHaveTextContent(
      "You don't have enough credits. The minimum required is 1000",
    );
    expect(prepareCall).not.toHaveBeenCalled();
    expect(openConversation).not.toHaveBeenCalled();
    expect(routerPush).not.toHaveBeenCalled();
  });

  it('keeps the credits block a refused call reports', async () => {
    const user = userEvent.setup();
    connection.connect.mockResolvedValueOnce('credits');
    renderExperience();

    await user.click(screen.getByRole('button', { name: 'Call Lily' }));

    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('status')).toHaveTextContent(
      "You don't have enough credits. The minimum required is 1000",
    );
    expect(within(panel).queryByRole('alert')).not.toBeInTheDocument();
    expect(
      within(panel).getByRole('link', {
        name: messages.creditsSection.topupButton,
      }),
    ).toBeInTheDocument();
    expect(connection.connect).toHaveBeenCalledOnce();
  });

  it('rechecks a refused block when the caller returns to the tab', async () => {
    const user = userEvent.setup();
    connection.connect.mockResolvedValueOnce('credits');
    renderExperience();
    await user.click(screen.getByRole('button', { name: 'Call Lily' }));
    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('status')).toBeInTheDocument();
    routerRefresh.mockClear();

    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(routerRefresh).toHaveBeenCalledOnce();
    expect(within(panel).queryByRole('status')).not.toBeInTheDocument();
    expect(
      within(panel).getByRole('button', { name: 'Start call' }),
    ).toBeInTheDocument();
  });

  it('explains a capture failure and retries from the call panel', async () => {
    const user = userEvent.setup();
    const capture = Promise.withResolvers<string>();
    connection.connect.mockReturnValueOnce(capture.promise);
    renderExperience();

    await user.click(screen.getByRole('button', { name: 'Open Lily' }));
    const panel = await screen.findByTestId('call-panel');
    await user.click(within(panel).getByRole('button', { name: 'Start call' }));

    const language = within(panel).getByRole('combobox', { name: 'Language' });
    const scene = within(panel).getByRole('combobox', { name: 'Scene' });
    expect(language).toBeDisabled();
    expect(scene).toBeDisabled();

    capture.resolve('missing');
    expect(await within(panel).findByRole('alert')).toHaveTextContent(
      messages.call.microphone.missing,
    );
    expect(language).toBeEnabled();
    expect(scene).toBeEnabled();
    await user.click(within(panel).getByRole('button', { name: 'Try again' }));
    expect(connection.connect).toHaveBeenCalledTimes(2);
    expect(screen.queryByTestId('call-panel')).not.toBeInTheDocument();
  });

  it.each([
    ['en', 'en', featured.localizedInstructions?.en],
    ['en', 'es', featured.localizedInstructions?.en],
    ['es', 'en', featured.localizedInstructions?.es],
    ['fr', 'fr', featured.localizedInstructions?.en],
  ] as const)(
    'prefills a featured copy in website locale %s with call language %s',
    async (locale, callLanguage, instructions) => {
      const user = userEvent.setup();
      renderExperience({ callLanguage, locale });

      await user.click(screen.getByRole('button', { name: 'Open Lily' }));
      await user.click(
        await screen.findByRole('button', { name: 'Make your own version' }),
      );

      const creator = await screen.findByTestId('character-creator');
      expect(within(creator).getByLabelText('Name')).toHaveValue('My Lily');
      expect(
        within(creator).getByRole('textbox', { name: 'Personality' }),
      ).toHaveValue(instructions);
      expect(within(creator).getByRole('radio', { name: /Ara/ })).toBeChecked();

      await user.click(
        within(creator).getByRole('button', { name: 'Save character' }),
      );
      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(lastPostBody()).not.toHaveProperty('id');
      expect(lastPostBody()).toMatchObject({
        localizedDescriptions: {
          [callLanguage]: featured.localizedDescriptions?.en,
        },
        localizedPrompts: { [callLanguage]: instructions },
        prompt: instructions,
      });
    },
  );
});

describe('CallExperience creator', () => {
  it('shows what is missing, then saves a new character and opens it', async () => {
    const user = userEvent.setup();
    renderExperience({ customCharacters: [] });

    await user.click(
      screen.getByRole('button', { name: /Create a character/ }),
    );
    const creator = await screen.findByTestId('character-creator');
    await user.click(
      within(creator).getByRole('button', { name: 'Save character' }),
    );
    expect(
      within(creator).getByText('Give your character a name.'),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();

    await user.type(within(creator).getByLabelText('Name'), 'Max');
    await user.click(
      within(creator).getByRole('button', { name: 'Interview coach' }),
    );
    expect(within(creator).getByLabelText('Short description')).toHaveValue(
      'Tough but fair interview coach',
    );
    await user.click(within(creator).getByRole('radio', { name: /My voice/ }));
    await user.click(
      within(creator).getByRole('button', { name: 'Save character' }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    const body = lastPostBody();
    expect(body).not.toHaveProperty('id');
    expect(body).toMatchObject({
      localizedDescriptions: { en: 'Tough but fair interview coach' },
      name: 'Max',
      sessionConfig: {
        audioReferenceId: savedVoice.id,
        model: ModelId.INWORLD_TTS,
        voice: 'My voice',
      },
      voiceName: 'My voice',
    });
    expect(body.prompt).toContain('job-interview coach');

    const panel = await screen.findByTestId('call-panel');
    expect(within(panel).getByRole('heading', { name: 'Max' })).toBeVisible();
    expect(toastMock.success).toHaveBeenCalledWith('Max saved');
  });

  it('shows playback progress in both editor previews and stops when the voice changes', async () => {
    const instances: PreviewAudio[] = [];
    class PreviewAudio {
      currentTime = 0;
      duration = 10;
      pause = vi.fn();
      play = vi.fn().mockResolvedValue(undefined);
      src = '';

      constructor() {
        instances.push(this);
      }
    }
    vi.stubGlobal('Audio', PreviewAudio);
    const user = userEvent.setup();
    renderExperience({
      customCharacters: [
        {
          ...own,
          sessionConfig: {
            ...own.sessionConfig,
            audioReferenceId: savedVoice.id,
            voice: savedVoice.name,
          },
        },
      ],
    });
    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const editor = within(await screen.findByTestId('character-creator'));
    const previews = editor.getAllByRole('button', { name: 'Hear this voice' });
    expect(previews).toHaveLength(2);

    await user.click(previews[0]);
    const [audio] = instances;
    expect(audio.src).toBe(`/api/audio-references/${savedVoice.id}/sample`);
    audio.currentTime = 4;
    await waitFor(() => {
      for (const button of previews) {
        expect(button).toHaveAccessibleName('Stop the voice sample');
        expect(
          button.querySelector('circle[stroke-dasharray]'),
        ).toHaveAttribute('stroke-dasharray', '0.4 1');
      }
    });

    audio.pause.mockClear();
    await user.click(editor.getByRole('radio', { name: /Ara/ }));
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(previews[0]).toHaveAccessibleName('Hear this voice');

    audio.currentTime = 0;
    await user.click(previews[0]);
    expect(audio.src).toBe(callVoices[0].sample_url);
    await waitFor(() =>
      expect(
        previews[0].querySelector('circle[stroke-dasharray]'),
      ).toHaveAttribute('stroke-dasharray', '0 1'),
    );

    const rexPreview = editor.getByRole('button', { name: 'Play Rex sample' });
    await user.click(rexPreview);
    expect(rexPreview).toHaveAccessibleName('Stop Rex sample');

    audio.pause.mockClear();
    await user.click(editor.getByRole('radio', { name: /My voice/ }));
    expect(audio.pause).toHaveBeenCalledOnce();
    expect(rexPreview).toHaveAccessibleName('Play Rex sample');
  });

  it('calls an unchanged character from the editor preview', async () => {
    const user = userEvent.setup();
    renderExperience();
    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const creator = await screen.findByTestId('character-creator');
    const call = within(creator).getByRole('button', { name: 'Call' });
    expect(call).toBeEnabled();

    await user.type(within(creator).getByLabelText('Name'), 'x');
    expect(call).toBeDisabled();
    await user.clear(within(creator).getByLabelText('Name'));
    await user.type(within(creator).getByLabelText('Name'), 'Marco');
    // Any edit needs saving first, even one typed back.
    expect(call).toBeDisabled();
  });

  it('starts a call from the editor preview', async () => {
    const user = userEvent.setup();
    renderExperience();
    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const creator = await screen.findByTestId('character-creator');

    await user.click(within(creator).getByRole('button', { name: 'Call' }));

    await waitFor(() => expect(connection.connect).toHaveBeenCalledOnce());
    expect(screen.queryByTestId('character-creator')).not.toBeInTheDocument();
  });

  it('cannot call a new character before it is saved', async () => {
    const user = userEvent.setup();
    renderExperience();
    await user.click(
      screen.getByRole('button', { name: /Create a character/ }),
    );
    const creator = await screen.findByTestId('character-creator');
    expect(
      within(creator).getByRole('button', { name: 'Call' }),
    ).toBeDisabled();
  });

  it('updates an existing character from its menu', async () => {
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const creator = await screen.findByTestId('character-creator');
    expect(
      within(creator).getByRole('heading', { name: 'Edit Marco' }),
    ).toBeInTheDocument();
    const personality = within(creator).getByRole('textbox', {
      name: 'Personality',
    });
    expect(personality).toHaveValue(own.instructions);

    await user.clear(personality);
    await user.type(personality, 'You are Marco, now stricter.');
    await user.click(
      within(creator).getByRole('button', { name: 'Save changes' }),
    );

    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(lastPostBody()).toMatchObject({
      id: own.id,
      localizedPrompts: { en: 'You are Marco, now stricter.' },
      prompt: 'You are Marco, now stricter.',
    });
    expect(toastMock.success).toHaveBeenCalledWith('Marco updated');
  });

  it.each([
    ['Edit', 'Save changes', true],
    ['Duplicate', 'Save character', false],
  ] as const)(
    '%s uses the call language when it differs from the website locale',
    async (action, saveLabel, updating) => {
      const user = userEvent.setup();
      renderExperience({
        callLanguage: 'es',
        customCharacters: [
          {
            ...own,
            localizedInstructions: {
              ...own.localizedInstructions,
              es: 'Eres Marco, un profesor paciente.',
            },
          },
        ],
        locale: 'en',
      });

      await user.click(
        screen.getByRole('button', { name: 'More options for Marco' }),
      );
      await user.click(await screen.findByRole('menuitem', { name: action }));
      const creator = await screen.findByTestId('character-creator');
      const personality = within(creator).getByRole('textbox', {
        name: 'Personality',
      });
      expect(personality).toHaveValue('Eres Marco, un profesor paciente.');

      await user.clear(personality);
      await user.type(personality, 'Eres Marco, un profesor estricto.');
      await user.click(
        within(creator).getByRole('button', { name: saveLabel }),
      );

      await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
      expect(lastPostBody()).toMatchObject({
        localizedPrompts: {
          en: own.instructions,
          es: 'Eres Marco, un profesor estricto.',
        },
        prompt: own.instructions,
      });
      if (updating) expect(lastPostBody().id).toBe(own.id);
      else expect(lastPostBody()).not.toHaveProperty('id');
    },
  );

  it('asks before discarding unsaved changes', async () => {
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: /Create a character/ }),
    );
    const creator = await screen.findByTestId('character-creator');
    await user.type(within(creator).getByLabelText('Name'), 'Draft');
    await user.click(within(creator).getByRole('button', { name: 'Cancel' }));

    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Discard' }));
    expect(screen.queryByTestId('character-creator')).not.toBeInTheDocument();
    expect(screen.getByTestId('character-picker')).toBeInTheDocument();
  });

  it('starts a character with the voice saved on the Clone page', async () => {
    // The real provider strips the query before LiveKitRoom mounts the
    // experience, so the page passes the clone return as a prop.
    window.history.replaceState({}, '', '/en/dashboard/call');
    renderExperience({ returnFromClone: { voiceId: savedVoice.id } });

    const creator = await screen.findByTestId('character-creator');
    expect(within(creator).getByLabelText('Name')).toHaveValue('');
    expect(
      within(creator).getByRole('radio', { name: /My voice/ }),
    ).toBeChecked();
  });

  it('starts an empty character when the saved voice is unknown', async () => {
    renderExperience({ returnFromClone: { voiceId: null } });

    const creator = await screen.findByTestId('character-creator');
    expect(
      within(creator).getByRole('radio', { name: /My voice/ }),
    ).not.toBeChecked();
  });

  it('confirms saved voice deletion and requires a replacement for its character', async () => {
    const user = userEvent.setup();
    renderExperience({
      customCharacters: [
        {
          ...own,
          sessionConfig: {
            ...own.sessionConfig,
            audioReferenceId: savedVoice.id,
            model: ModelId.INWORLD_TTS,
            voice: savedVoice.name,
          },
        },
      ],
    });

    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Edit' }));
    const creator = within(await screen.findByTestId('character-creator'));
    expect(creator.getByRole('radio', { name: /My voice/ })).toBeChecked();
    expect(
      creator.queryByRole('button', { name: 'More options for Ara' }),
    ).not.toBeInTheDocument();
    await user.click(
      creator.getByRole('button', { name: 'More options for My voice' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    const dialog = within(await screen.findByRole('alertdialog'));
    expect(dialog.getByText(/^Used by Marco\./)).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
    await user.click(dialog.getByRole('button', { name: 'Delete voice' }));

    await waitFor(() =>
      expect(
        creator.queryByRole('radio', { name: /My voice/ }),
      ).not.toBeInTheDocument(),
    );
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `/api/audio-references/${savedVoice.id}`,
      { method: 'DELETE' },
    );
    expect(creator.getByText(messages.call.creator.missingVoice)).toBeVisible();
    await user.click(creator.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Open Marco' }));
    expect(
      within(await screen.findByTestId('call-panel')).getByRole('button', {
        name: 'Choose a voice',
      }),
    ).toBeVisible();
  });

  it.each([
    { extension: 'mp3', intent: 'create', callLanguage: 'en' },
    { extension: 'm4a', intent: 'create', callLanguage: 'en' },
    { extension: 'mp3', intent: 'create', callLanguage: 'ja' },
    { extension: 'mp3', intent: 'remix', callLanguage: 'ja' },
  ] as const)(
    'clones a $extension upload from $intent in $callLanguage',
    async ({ extension, intent, callLanguage }) => {
      convertAudio.mockClear().mockResolvedValue(new Blob(['converted']));
      const user = userEvent.setup();
      renderExperience({ callLanguage, locale: 'en' });

      if (intent === 'remix') {
        await user.click(screen.getByRole('button', { name: 'Open Lily' }));
        await user.click(
          await screen.findByRole('button', { name: 'Make your own version' }),
        );
      } else {
        await user.click(
          screen.getByRole('button', { name: /Create a character/ }),
        );
      }
      const creator = await screen.findByTestId('character-creator');
      await user.click(
        within(creator).getByRole('button', { name: /Clone a voice/ }),
      );
      const dialog = await screen.findByTestId('clone-voice-dialog');
      await user.click(within(dialog).getByRole('button', { name: 'Next' }));
      expect(
        within(dialog).getByText('Record at least 10 seconds first.'),
      ).toBeInTheDocument();

      await user.click(
        within(dialog).getByRole('button', { name: 'Upload a file' }),
      );
      const input = within(dialog).getByLabelText<HTMLInputElement>(
        /Drop an audio file here/,
      );
      expect(input.accept.split(',')).toContain('.mp3');
      expect(input.accept.split(',')).not.toContain('audio/*');
      const sample = new File(['audio'], `sample.${extension}`, {
        type: extension === 'm4a' ? 'audio/mp4' : 'audio/mpeg',
      });
      await user.upload(input, sample);
      expect(within(dialog).getByText(sample.name)).toBeInTheDocument();
      await user.click(within(dialog).getByRole('button', { name: 'Next' }));

      const name = within(dialog).getByLabelText('Name this voice');
      expect(name).toHaveValue('My voice 2');
      await user.clear(name);
      await user.type(name, 'Radio voice');
      await user.click(
        within(dialog).getByRole('button', { name: 'Create voice' }),
      );
      expect(
        within(dialog).getByText(
          'Please confirm you have permission to clone this voice.',
        ),
      ).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();

      await user.click(within(dialog).getByRole('checkbox'));
      if (extension === 'm4a') {
        convertAudio.mockRejectedValueOnce(
          new Error('FFmpeg exited with code 1'),
        );
        await user.click(
          within(dialog).getByRole('button', { name: 'Create voice' }),
        );
        expect(
          await within(dialog).findByText(
            messages.clone.errors.audioConversionFailed,
          ),
        ).toBeVisible();
        expect(fetchMock).not.toHaveBeenCalled();
      }

      await user.click(
        within(dialog).getByRole('button', { name: 'Create voice' }),
      );
      expect(
        await within(dialog).findByText('“Radio voice” is ready'),
      ).toBeInTheDocument();
      const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
      expect(url).toBe('/api/clone-voice');
      const form = init.body as FormData;
      expect(form.get('saveVoiceName')).toBe('Radio voice');
      expect(form.get('voiceConsent')).toBe('true');
      expect(form.get('locale')).toBe(callLanguage);
      if (extension === 'm4a') {
        expect(convertAudio).toHaveBeenCalledWith(sample, 'mp3');
        expect(form.get('file')).toMatchObject({
          name: 'sample.mp3',
          size: 'converted'.length,
          type: 'audio/mpeg',
        });
      } else {
        expect(convertAudio).not.toHaveBeenCalled();
        expect(form.get('file')).toBe(sample);
      }

      await user.click(
        within(dialog).getByRole('button', { name: 'Use this voice' }),
      );
      expect(
        screen.queryByTestId('clone-voice-dialog'),
      ).not.toBeInTheDocument();
      expect(
        within(creator).getByRole('radio', { name: /Radio voice/ }),
      ).toBeChecked();
      expect(within(creator).getByText('New')).toBeInTheDocument();
      await user.type(within(creator).getByLabelText('Name'), 'Radio host');
      await user.click(
        within(creator).getByRole('button', { name: 'Interview coach' }),
      );
      await user.click(
        within(creator).getByRole('button', { name: 'Save character' }),
      );
      await waitFor(() =>
        expect(screen.getByTestId('call-panel')).toBeInTheDocument(),
      );
      expect(lastPostBody()).toMatchObject({
        sessionConfig: {
          model: ModelId.INWORLD_TTS,
          audioReferenceId: clonedVoiceId,
          voice: 'Radio voice',
        },
      });
    },
  );

  it('offers only an upload', async () => {
    vi.stubGlobal('MediaRecorder', undefined);
    Reflect.deleteProperty(window, 'MediaRecorder');
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: /Create a character/ }),
    );
    await user.click(
      within(await screen.findByTestId('character-creator')).getByRole(
        'button',
        { name: /Clone a voice/ },
      ),
    );
    const dialog = await screen.findByTestId('clone-voice-dialog');
    expect(
      within(dialog).queryByRole('button', { name: 'Record now' }),
    ).not.toBeInTheDocument();
    expect(within(dialog).getByText(/Drop an audio file here/)).toBeVisible();
  });
});

describe('CallExperience delete', () => {
  const lastToastOptions = () =>
    toastMock.mock.calls.at(-1)?.[1] as {
      action: { onClick: () => void };
      onAutoClose: () => void;
    };

  it('removes a character at once and restores it on Undo without a request', async () => {
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    expect(
      screen.queryByRole('button', { name: 'Open Marco' }),
    ).not.toBeInTheDocument();
    expect(toastMock).toHaveBeenCalledWith('Marco deleted', expect.anything());

    lastToastOptions().action.onClick();

    expect(
      await screen.findByRole('button', { name: 'Open Marco' }),
    ).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends pending deletes before the creator opens', async () => {
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    await user.click(
      screen.getByRole('button', { name: /Create a character/ }),
    );

    expect(toastMock.dismiss).toHaveBeenCalledWith('toast-id');
  });

  it('sends the delete when the Undo toast closes', async () => {
    const user = userEvent.setup();
    renderExperience();

    await user.click(
      screen.getByRole('button', { name: 'More options for Marco' }),
    );
    await user.click(await screen.findByRole('menuitem', { name: 'Delete' }));
    lastToastOptions().onAutoClose();

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        '/api/characters',
        expect.objectContaining({
          body: JSON.stringify({ id: own.id }),
          method: 'DELETE',
        }),
      ),
    );
  });
});
