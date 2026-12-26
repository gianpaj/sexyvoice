// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { webcrypto } from 'node:crypto';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { LiveKitVoiceChat } from '@/components/call/livekit-voice-chat';
import { prepareCallFromCard } from '@/components/call/voice-chat-room';
import { SidebarProvider } from '@/components/ui/sidebar';
import { defaultSessionConfig } from '@/data/default-config';
import { ModelId } from '@/data/models';
import { trackCallCompleted } from '@/lib/posthog-browser';
import messages from '@/messages/en.json';

const sdk = vi.hoisted(() => ({
  rooms: [] as any[],
  push: vi.fn(),
  createLocalAudioTrack: vi.fn(),
  getUserMedia: vi.fn(),
}));
const reportAgentUnavailable = vi.hoisted(() => vi.fn());
vi.mock('@/lib/call-agent-unavailable', () => ({ reportAgentUnavailable }));
const attempt = vi.hoisted(() => ({
  abandon: vi.fn(),
  fail: vi.fn(),
  mark: vi.fn(),
  watch: vi.fn(),
}));
// Call attempts post to Axiom with fetch, which these tests count.
vi.mock('@/lib/call-attempt', () => ({
  callErrorReason: vi.fn(),
  failCallAttempt: vi.fn(),
  startCallAttempt: () => attempt,
  watchCallAttempt: vi.fn(),
}));
vi.mock('@/lib/i18n/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/i18n/navigation')>()),
  useRouter: () => ({ push: sdk.push }),
}));
vi.mock('@livekit/components-react', async () => {
  const { createContext } = await import('react');
  return {
    RoomContext: createContext(null),
    RoomAudioRenderer: () => <span data-testid="room-audio" />,
    useConnectionState: () => 'connected',
    useLocalParticipant: () => ({}),
    useVoiceAssistant: () => ({ state: 'listening' }),
  };
});
vi.mock('livekit-client', () => ({
  ConnectionState: { Connected: 'connected' },
  createLocalAudioTrack: sdk.createLocalAudioTrack,
  LocalAudioTrack: class {
    source?: string;
    readonly mediaStreamTrack: MediaStreamTrack;
    readonly isUserProvided: boolean;
    constructor(
      mediaStreamTrack: MediaStreamTrack,
      _constraints: undefined,
      isUserProvided: boolean,
    ) {
      this.mediaStreamTrack = mediaStreamTrack;
      this.isUserProvided = isUserProvided;
    }
    stop() {
      this.mediaStreamTrack.stop();
    }
  },
  Track: { Source: { Microphone: 'microphone' } },
  RoomEvent: {
    ParticipantConnected: 'participant',
    ParticipantDisconnected: 'participantDisconnected',
    ParticipantAttributesChanged: 'attributes',
    Reconnecting: 'reconnecting',
    Reconnected: 'reconnected',
    Disconnected: 'disconnected',
  },
  Room: class {
    name = `voice-chat-test-${sdk.rooms.length + 1}`;
    listeners = new Map<string, (...args: any[]) => void>();
    remoteParticipants = new Map();
    localParticipant = {
      identity: 'voice-chat-user-test',
      performRpc: vi.fn().mockResolvedValue('{}'),
      registerRpcMethod: vi.fn(),
      publishTrack: vi.fn().mockResolvedValue(undefined),
      setMicrophoneEnabled: vi.fn().mockResolvedValue(undefined),
      sendText: vi.fn().mockResolvedValue({ id: 'typed-1', timestamp: 1 }),
    };
    registerTextStreamHandler = vi.fn();
    startAudio = vi.fn().mockResolvedValue(undefined);
    connect = vi.fn().mockResolvedValue(undefined);
    disconnect = vi.fn().mockResolvedValue(undefined);
    constructor() {
      sdk.rooms.push(this);
    }
    on(name: string, callback: (...args: any[]) => void) {
      this.listeners.set(name, callback);
      return this;
    }
    emit(name: string, ...args: any[]) {
      this.listeners.get(name)?.(...args);
    }
  },
}));
vi.mock('@/components/call/in-call-view', () => ({
  AudioSettingsMenu: ({ disabled }: { disabled?: boolean }) => (
    <button disabled={disabled} type="button">
      Audio settings
    </button>
  ),
  RecordButton: ({ disabled }: { disabled?: boolean }) => (
    <button disabled={disabled} type="button">
      Record call
    </button>
  ),
}));
const jsAgent = {
  identity: 'agent-js',
  attributes: {
    'sv.voice-chat.runtime': 'voice-chat-js',
    'lk.agent.state': 'listening',
  },
};
function view(audioReferenceId?: string, chatThreadId?: string) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <LiveKitVoiceChat
        audioReferenceId={audioReferenceId}
        chatThreadId={chatThreadId}
      />
    </NextIntlClientProvider>,
  );
}
async function start() {
  fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
  await waitFor(() => expect(sdk.rooms[0].connect).toHaveBeenCalled());
  return sdk.rooms[0];
}
async function connect() {
  const room = await start();
  await act(async () => room.emit('participant', jsAgent));
  await screen.findByText('In call');
  return room;
}
vi.mock('@/lib/posthog-browser', () => ({
  trackCallCompleted: vi.fn(),
  trackUpgrade: vi.fn(),
}));

beforeEach(() => {
  vi.mocked(trackCallCompleted).mockClear();
  vi.stubGlobal('crypto', webcrypto);
  sdk.rooms = [];
  sdk.push.mockClear();
  sdk.createLocalAudioTrack.mockReset().mockResolvedValue({ stop: vi.fn() });
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        runtime: 'voice-chat-js',
        url: 'wss://test',
        accessToken: 'js-token',
      }),
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});
describe('JS browser call', () => {
  it('passes the saved voice UUID to the token route', async () => {
    const audioReferenceId = '63765019-12dc-46b6-85e3-dd8b5238c9a0';
    view(audioReferenceId);
    await start();
    expect(fetch).toHaveBeenCalledWith('/api/voice-chat/call-token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ audioReferenceId }),
    });
  });
  it('reuses the thread when the caller hangs up and redials', async () => {
    const conversationId = '60606060-6060-4060-8060-606060606061';
    vi.mocked(fetch).mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        runtime: 'voice-chat-js',
        url: 'wss://test',
        accessToken: 'js-token',
        conversationId,
      }),
    } as Response);
    view();
    await connect();
    expect(new URL(window.location.href).searchParams.get('conversation')).toBe(
      conversationId,
    );
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Start call' }));
    await waitFor(() =>
      expect(fetch).toHaveBeenLastCalledWith('/api/voice-chat/call-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversationId }),
      }),
    );
    window.history.replaceState(null, '', '/');
  });

  it.each([
    [
      'Mozilla/5.0 Firefox/159.0',
      { rtcConfig: { bundlePolicy: 'max-bundle' } },
    ],
    ['Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36', undefined],
    ['Mozilla/5.0 Version/26.0 Safari/605.1.15', undefined],
    ['Mozilla/5.0 FxiOS/159.0 Mobile/15E148 Safari/605.1.15', undefined],
  ])(
    'uses the expected connection options for %s',
    async (userAgent, options) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
      view();
      const room = await connect();
      expect(room.connect).toHaveBeenCalledWith(
        'wss://test',
        'js-token',
        options,
      );
      expect(sdk.createLocalAudioTrack).toHaveBeenCalledTimes(options ? 1 : 0);
    },
  );
  it('waits for Firefox microphone permission before connecting and publishes after the JS handshake', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Firefox/160.0');
    const microphone = { stop: vi.fn() };
    const capture = Promise.withResolvers<typeof microphone>();
    sdk.createLocalAudioTrack.mockReturnValueOnce(capture.promise);
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    const room = sdk.rooms[0];
    await waitFor(() => expect(sdk.createLocalAudioTrack).toHaveBeenCalled());
    expect(room.connect).not.toHaveBeenCalled();

    await act(async () => capture.resolve(microphone));
    expect(room.connect).toHaveBeenCalled();
    await act(async () =>
      room.emit('participant', { identity: 'python', attributes: {} }),
    );
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();

    const handshake = Promise.withResolvers<string>();
    room.localParticipant.performRpc.mockReturnValueOnce(handshake.promise);
    await act(async () => room.emit('participant', jsAgent));
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
    await act(async () => handshake.resolve('{}'));
    await screen.findByText('In call');
    expect(room.localParticipant.publishTrack).toHaveBeenCalledWith(microphone);
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });

  it('stops the Firefox microphone if permission arrives after hangup', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Firefox/160.0');
    const microphone = { stop: vi.fn() };
    const capture = Promise.withResolvers<typeof microphone>();
    sdk.createLocalAudioTrack.mockReturnValueOnce(capture.promise);
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    const room = sdk.rooms[0];
    await waitFor(() => expect(sdk.createLocalAudioTrack).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    await act(async () => capture.resolve(microphone));
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(room.connect).not.toHaveBeenCalled();
  });

  it('stops the unpublished Firefox microphone when ICE fails', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Firefox/160.0');
    const microphone = { stop: vi.fn() };
    sdk.createLocalAudioTrack.mockResolvedValueOnce(microphone);
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    const room = sdk.rooms[0];
    room.connect.mockRejectedValueOnce(new Error('ICE failed'));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      messages.voiceChat.connectError,
    );
    expect(microphone.stop).toHaveBeenCalledOnce();
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();
  });

  it('requests only the JS route and waits for the JS runtime before opening the microphone', async () => {
    view();
    const room = await start();
    expect(fetch).toHaveBeenCalledWith('/api/voice-chat/call-token', {
      method: 'POST',
    });
    await act(async () =>
      room.emit('participant', { identity: 'python', attributes: {} }),
    );
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    await act(async () => room.emit('participant', jsAgent));
    await screen.findByText('In call');
    expect(room.localParticipant.performRpc).toHaveBeenCalledWith(
      expect.objectContaining({
        destinationIdentity: 'agent-js',
        method: 'sv.voice-chat.mute',
        payload: '{"muted":false}',
      }),
    );
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(
      true,
    );
  });
  it('keeps saved chat visible while connecting and appends live turns below it', async () => {
    const threadId = '60606060-6060-4060-8060-606060606061';
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        messages: [
          {
            id: 'saved-user',
            role: 'user',
            parts: [{ type: 'text', content: 'Earlier question' }],
          },
          {
            id: 'saved-assistant',
            role: 'assistant',
            parts: [{ type: 'text', content: 'Earlier answer' }],
          },
        ],
        activeRun: null,
        callActive: false,
      }),
    );
    view(undefined, threadId);
    await screen.findByText('Earlier answer');
    const room = await start();
    const turns = () =>
      Array.from(
        screen
          .getByRole('log')
          .querySelectorAll('[data-slot="voice-chat-bubble"]'),
        (bubble) => bubble.textContent,
      );
    expect(turns()).toEqual(['Earlier question', 'Earlier answer']);
    await act(async () => room.emit('participant', jsAgent));
    await screen.findByText('In call');
    const [, onTranscript] = room.registerTextStreamHandler.mock.calls[0];
    await act(async () =>
      onTranscript(
        {
          info: { id: 'reply', timestamp: 1 },
          async *[Symbol.asyncIterator]() {
            yield 'Spoken reply';
          },
        },
        { identity: 'agent-js' },
      ),
    );
    expect(turns()).toEqual([
      'Earlier question',
      'Earlier answer',
      'Spoken reply',
    ]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('sends typed turns into the call and displays streamed text with a thinking state', async () => {
    view();
    const room = await connect();
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'Remember the blue bicycle' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await screen.findByText('Remember the blue bicycle');
    expect(room.localParticipant.sendText).toHaveBeenCalledWith(
      'Remember the blue bicycle',
      { topic: 'lk.chat' },
    );
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
    await act(async () =>
      room.emit(
        'attributes',
        {},
        {
          ...jsAgent,
          attributes: { ...jsAgent.attributes, 'lk.agent.state': 'thinking' },
        },
      ),
    );
    expect(screen.getByText('Thinking…')).toBeInTheDocument();
    const [topic, onTranscript] = room.registerTextStreamHandler.mock.calls[0];
    expect(topic).toBe('lk.transcription');
    await act(async () =>
      onTranscript(
        {
          info: { id: 'reply', timestamp: 2 },
          async *[Symbol.asyncIterator]() {
            yield 'A blue ';
            yield 'bicycle.';
            throw new Error(
              'Room disconnected in the middle of receiving data',
            );
          },
        },
        { identity: 'agent-js' },
      ),
    );
    await act(async () =>
      room.emit(
        'attributes',
        {},
        {
          ...jsAgent,
          attributes: { ...jsAgent.attributes, 'lk.agent.state': 'speaking' },
        },
      ),
    );
    await screen.findByText('A blue bicycle.');
    expect(screen.queryByText('Thinking…')).not.toBeInTheDocument();
  });
  it.each(['header', 'trailer'])(
    'keeps the final caption when a late interim arrives (%s)',
    async (finalAt) => {
      view();
      const room = await connect();
      const [, onTranscript] = room.registerTextStreamHandler.mock.calls[0];
      const deliver = (
        id: string,
        identity: string,
        chunks: string[],
        finalized: boolean,
      ) => {
        const info = {
          id,
          timestamp: 2,
          attributes: {
            'lk.segment_id': 'segment',
            'lk.transcription_final': String(finalized && finalAt === 'header'),
          },
        };
        return onTranscript(
          {
            info,
            async *[Symbol.asyncIterator]() {
              yield* chunks;
              if (finalized && finalAt === 'trailer') {
                info.attributes = {
                  ...info.attributes,
                  'lk.transcription_final': 'true',
                };
              }
            },
          },
          { identity },
        );
      };

      await act(async () => {
        await deliver('final', jsAgent.identity, ['A blue ', 'bicycle.'], true);
        await deliver('late', jsAgent.identity, ['A blue'], false);
        await deliver('user', room.localParticipant.identity, ['Yes.'], true);
      });

      expect(screen.getAllByText('A blue bicycle.')).toHaveLength(1);
      expect(
        screen.queryByText('A blue', { exact: true }),
      ).not.toBeInTheDocument();
      expect(screen.getByText('Yes.')).toBeInTheDocument();
    },
  );

  it('mutes the microphone and agent input, preserves mute on reconnect, and closes on mute failure', async () => {
    view();
    const room = await connect();
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
    await screen.findByRole('button', { name: 'Unmute microphone' });
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(
      expect.objectContaining({ payload: '{"muted":true}' }),
    );
    await act(async () => {
      room.emit('reconnecting');
      room.emit('reconnected');
    });
    await screen.findByText('In call');
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(
      expect.objectContaining({ payload: '{"muted":true}' }),
    );
    room.localParticipant.performRpc.mockRejectedValueOnce(
      new Error('network'),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Unmute microphone' }));
    await waitFor(() => expect(room.disconnect).toHaveBeenCalled());
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
  });
  it('disconnects when the page unmounts or the user cancels connection', async () => {
    const first = view();
    const room = await start();
    attempt.abandon.mockClear();
    first.unmount();
    expect(room.disconnect).toHaveBeenCalled();
    expect(attempt.abandon).toHaveBeenCalledExactlyOnceWith('left');
    sdk.rooms = [];
    view();
    const second = await start();
    attempt.abandon.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    await waitFor(() => expect(second.disconnect).toHaveBeenCalled());
    expect(attempt.abandon).toHaveBeenCalledExactlyOnceWith('hangup');
    await act(async () => second.emit('participant', jsAgent));
    expect(second.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });
  it('waits for media connection before sending the agent handshake', async () => {
    view();
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    const room = sdk.rooms[0];
    let resolveConnection!: () => void;
    room.connect.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          resolveConnection = resolve;
        }),
    );
    await waitFor(() => expect(room.connect).toHaveBeenCalled());
    room.remoteParticipants.set(jsAgent.identity, jsAgent);
    await act(async () => room.emit('participant', jsAgent));
    expect(room.localParticipant.performRpc).not.toHaveBeenCalled();
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    await act(async () => resolveConnection());
    await screen.findByText('In call');
    expect(room.localParticipant.performRpc).toHaveBeenCalledTimes(1);
  });
  it('allows transport recovery before the JS agent is ready', async () => {
    view();
    const room = await start();
    await act(async () => {
      room.emit('reconnecting');
      room.emit('reconnected');
    });
    expect(room.disconnect).not.toHaveBeenCalled();
    expect(room.localParticipant.performRpc).not.toHaveBeenCalled();
    await act(async () => room.emit('participant', jsAgent));
    await screen.findByText('In call');
  });
  it('reports a connection failure when WebRTC has not connected by the startup deadline', async () => {
    reportAgentUnavailable.mockClear();
    view();
    const first = await start();
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    await act(async () => {});
    vi.useFakeTimers();
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    const pending = sdk.rooms[1];
    pending.connect.mockImplementation(() => new Promise(() => {}));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(pending.disconnect).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(30_000));
    expect(screen.getByRole('alert')).toHaveTextContent(
      messages.voiceChat.connectError,
    );
    expect(screen.getByRole('alert')).not.toHaveTextContent(
      messages.voiceChat.workerMissing,
    );
    expect(reportAgentUnavailable).not.toHaveBeenCalled();
    expect(pending.disconnect).toHaveBeenCalled();
    expect(
      pending.localParticipant.setMicrophoneEnabled,
    ).not.toHaveBeenCalled();
    expect(first.disconnect).toHaveBeenCalled();
  });
  it('times out a missing JS worker without enabling the microphone', async () => {
    reportAgentUnavailable.mockClear();
    view();
    const room = await start();
    vi.useFakeTimers();
    // The connection deadline starts on the call gesture, so start another call under the fake clock.
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    await act(async () => {});
    await act(async () => vi.advanceTimersByTimeAsync(60_000));
    expect(screen.getByRole('alert')).toHaveTextContent(
      messages.voiceChat.workerMissing,
    );
    expect(reportAgentUnavailable).toHaveBeenCalledOnce();
    expect(reportAgentUnavailable).toHaveBeenCalledWith({
      roomName: sdk.rooms[1].name,
      view: 'voice-spike',
    });
    expect(sdk.rooms[1].disconnect).toHaveBeenCalled();
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });
});

describe('Python Inworld call on the chat page', () => {
  function microphoneStream() {
    const track = {
      readyState: 'live',
      enabled: true,
      muted: false,
      stop: vi.fn(),
    };
    return {
      getAudioTracks: () => [track],
      getTracks: () => [track],
    };
  }

  beforeEach(() => {
    vi.stubGlobal('isSecureContext', true);
    sdk.getUserMedia.mockReset().mockResolvedValue(microphoneStream());
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: sdk.getUserMedia },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(navigator, 'mediaDevices');
  });

  function renderPythonCall(
    fromCard = false,
    {
      openConversation = async () => null,
      recordingEnabled,
    }: {
      openConversation?: () => Promise<string | null>;
      recordingEnabled?: boolean;
    } = {},
  ) {
    const conversationId = '60606060-6060-4060-8060-606060606061';
    const preset = {
      id: '63765019-12dc-46b6-85e3-dd8b5238c9a0',
      name: 'Test character',
      instructions: 'Talk naturally',
      sessionConfig: { ...defaultSessionConfig, model: ModelId.INWORLD_TTS },
    };
    vi.mocked(fetch).mockImplementation(async (url) =>
      String(url).startsWith('/api/voice-chat/chat')
        ? Response.json({
            messages: [
              {
                id: 'earlier-turn',
                role: 'user',
                parts: [{ type: 'text', content: 'Earlier text' }],
              },
            ],
            activeRun: null,
            callActive: false,
          })
        : Response.json({
            runtime: 'voice-chat-python',
            url: 'wss://test',
            accessToken: 'python-token',
            conversationId,
          }),
    );
    if (fromCard) {
      prepareCallFromCard({
        characterId: preset.id,
        model: null,
        view: 'chat',
      }).handOff(conversationId);
    }
    render(
      <NextIntlClientProvider locale="en" messages={messages}>
        <SidebarProvider>
          <LiveKitVoiceChat
            characterName={preset.name}
            chatThreadId={conversationId}
            conversationId={conversationId}
            pythonCall={{
              preset,
              language: 'en',
              openConversation,
              recordingEnabled,
            }}
          />
        </SidebarProvider>
      </NextIntlClientProvider>,
    );
    return conversationId;
  }

  async function startPythonCall(
    fromCard = false,
    options?: Parameters<typeof renderPythonCall>[1],
  ) {
    const conversationId = renderPythonCall(fromCard, options);
    if (!fromCard) {
      await screen.findByText('Earlier text');
      const room = await start();
      return { room, conversationId };
    }
    const [room] = sdk.rooms;
    await waitFor(() => expect(room.connect).toHaveBeenCalled());
    return { room, conversationId };
  }

  async function admitPythonAgent(
    room: Awaited<ReturnType<typeof start>>,
    confirmsTurns = true,
    supportsLiveMic = false,
  ) {
    room.localParticipant.performRpc.mockResolvedValue('{"ok":true}');
    await act(async () =>
      room.emit('participant', {
        identity: 'agent-python',
        attributes: {
          'sv.voice-chat.runtime': 'voice-chat-python',
          ...(confirmsTurns && { 'sv.voice-chat.send-ack': '1' }),
          ...(supportsLiveMic && { 'sv.voice-chat.send-with-mic': '1' }),
          'lk.agent.state': 'listening',
        },
      }),
    );
  }

  it('asks for permission on tap and waits before fetching a token', async () => {
    const capture =
      Promise.withResolvers<ReturnType<typeof microphoneStream>>();
    sdk.getUserMedia.mockReturnValueOnce(capture.promise);
    renderPythonCall();
    await screen.findByText('Earlier text');

    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    expect(sdk.getUserMedia).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalledWith(
      '/api/call-token',
      expect.anything(),
    );
    const [room] = sdk.rooms;
    expect(room.connect).not.toHaveBeenCalled();

    const stream = microphoneStream();
    await act(async () => capture.resolve(stream));
    await waitFor(() => expect(room.connect).toHaveBeenCalledOnce());
    expect(room.localParticipant.publishTrack).not.toHaveBeenCalled();

    await admitPythonAgent(room);
    expect(room.localParticipant.publishTrack).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        mediaStreamTrack: stream.getAudioTracks()[0],
        isUserProvided: false,
        source: 'microphone',
      }),
    );
  });

  it.each([
    [
      'Mozilla/5.0 Chrome/142.0.0.0 Safari/537.36',
      messages.call.microphone.denied,
    ],
    [
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) CriOS/131.0 Mobile/15E148 Safari/604.1',
      messages.call.microphone.deniedIos,
    ],
  ])(
    'leaves chat available and skips the call when permission is denied on %s',
    async (userAgent, help) => {
      vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(userAgent);
      sdk.getUserMedia.mockRejectedValueOnce(
        new DOMException('Denied', 'NotAllowedError'),
      );
      renderPythonCall();
      await screen.findByText('Earlier text');
      fireEvent.click(screen.getByRole('button', { name: 'Start call' }));

      expect(await screen.findByText(help)).toBeVisible();
      expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled();
      expect(fetch).not.toHaveBeenCalledWith(
        '/api/call-token',
        expect.anything(),
      );
    },
  );

  it('explains the free call limit when the call token is refused', async () => {
    renderPythonCall();
    await screen.findByText('Earlier text');
    const chat = vi.mocked(fetch).getMockImplementation();
    vi.mocked(fetch).mockImplementation(async (url, init) =>
      url === '/api/call-token'
        ? Response.json({ code: 'free_call_limit' }, { status: 403 })
        : (chat?.(url, init) ?? Response.error()),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));

    expect(
      await screen.findByText(messages.call.freeUserCallLimitExceeded),
    ).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    expect(attempt.fail).toHaveBeenCalledWith('http_403_free_call_limit');
  });

  it('releases a microphone granted after hanging up during the prompt', async () => {
    const capture =
      Promise.withResolvers<ReturnType<typeof microphoneStream>>();
    sdk.getUserMedia.mockReturnValueOnce(capture.promise);
    renderPythonCall();
    await screen.findByText('Earlier text');
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    fireEvent.click(await screen.findByRole('button', { name: 'End call' }));

    const stream = microphoneStream();
    await act(async () => capture.resolve(stream));
    expect(stream.getAudioTracks()[0].stop).toHaveBeenCalledOnce();
    expect(fetch).not.toHaveBeenCalledWith(
      '/api/call-token',
      expect.anything(),
    );
  });

  it('dials once on arrival from a card and reuses its unlocked room', async () => {
    const { room, conversationId } = await startPythonCall(true);
    expect(sdk.rooms).toHaveLength(1);
    expect(room.startAudio).toHaveBeenCalledOnce();
    expect(sdk.getUserMedia).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledWith(
      '/api/call-token',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(conversationId),
      }),
    );
    await admitPythonAgent(room);
    const activeCall = await screen.findByTestId('inworld-call-view');
    expect(activeCall).toBeVisible();
    expect(document.body).toHaveAttribute('data-active-call');
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    expect(await screen.findByTestId('call-ended-view')).toBeVisible();
    expect(trackCallCompleted).toHaveBeenCalledTimes(1);
    expect(document.body).not.toHaveAttribute('data-active-call');
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(
      screen.getByRole('link', { name: 'Back to characters' }),
    ).toHaveAttribute('href', '/en/dashboard/call');
    expect(screen.getByRole('button', { name: 'Call again' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
    expect(await screen.findByTestId('inworld-chat-view')).toBeVisible();
    expect(screen.getByText('Earlier text')).toBeVisible();
    expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled();
    expect(room.connect).toHaveBeenCalledOnce();
    window.history.replaceState(null, '', '/');
  });

  it.each([
    [false, ''],
    [true, '&record=1'],
  ])(
    'opens a fresh conversation when calling again with recording=%s',
    async (recordingEnabled, recordQuery) => {
      const freshId = '60606060-6060-4060-8060-606060606062';
      const openConversation = vi.fn().mockResolvedValue(freshId);
      const { room, conversationId } = await startPythonCall(true, {
        openConversation,
        recordingEnabled,
      });
      await admitPythonAgent(room);
      fireEvent.click(screen.getByRole('button', { name: 'End call' }));
      const callAgain = await screen.findByRole('button', {
        name: 'Call again',
      });
      await waitFor(() => expect(callAgain).toBeEnabled());
      fireEvent.click(callAgain);

      await waitFor(() =>
        expect(sdk.push).toHaveBeenCalledWith(
          `/dashboard/call?conversation=${freshId}${recordQuery}`,
        ),
      );
      expect(openConversation).toHaveBeenCalledOnce();
      expect(sdk.rooms[1].startAudio).toHaveBeenCalledOnce();
      expect(
        vi
          .mocked(fetch)
          .mock.calls.filter(([url]) => url === '/api/call-token'),
      ).toHaveLength(1);
      expect(
        new URL(window.location.href).searchParams.get('conversation'),
      ).toBe(conversationId);
      fireEvent.click(screen.getByRole('button', { name: 'Chat' }));
      expect(await screen.findByText('Earlier text')).toBeVisible();
      window.history.replaceState(null, '', '/');
    },
  );

  it('keeps a call again denial on screen with iOS steps', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) CriOS/131.0 Mobile/15E148 Safari/604.1',
    );
    const openConversation = vi.fn();
    const { room } = await startPythonCall(true, { openConversation });
    await admitPythonAgent(room);
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    const callAgain = await screen.findByRole('button', { name: 'Call again' });
    await waitFor(() => expect(callAgain).toBeEnabled());
    sdk.getUserMedia.mockRejectedValueOnce(
      new DOMException('Denied', 'NotAllowedError'),
    );
    fireEvent.click(callAgain);

    expect(
      await screen.findByText(messages.call.microphone.deniedIos),
    ).toBeVisible();
    expect(openConversation).not.toHaveBeenCalled();
    window.history.replaceState(null, '', '/');
  });

  it('keeps the ended room and note when call feedback needs a retry', async () => {
    const { room } = await startPythonCall();
    const previousFetch = vi.mocked(fetch).getMockImplementation();
    const saveFeedback = vi
      .fn()
      .mockResolvedValueOnce(Response.json({}, { status: 409 }))
      .mockResolvedValueOnce(Response.json({ rating: 'down' }))
      .mockResolvedValueOnce(Response.json({ rating: 'up' }));
    vi.mocked(fetch).mockImplementation((url, options) =>
      url === '/api/feedback'
        ? saveFeedback(JSON.parse(String(options?.body)))
        : previousFetch?.(url, options),
    );
    await admitPythonAgent(room);
    const roomName = room.name;
    room.name = '';
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));

    const rateCall = await screen.findByRole('button', { name: 'Rate call' });
    fireEvent.keyDown(rateCall, { key: 'Enter' });
    fireEvent.click(
      await screen.findByRole('menuitem', { name: 'Leave feedback' }),
    );
    expect(
      await screen.findByRole('dialog', { name: 'What went wrong?' }),
    ).toBeVisible();
    const submit = screen.getByRole('button', { name: 'Send feedback' });
    expect(submit).toBeDisabled();
    fireEvent.click(screen.getByRole('radio', { name: 'Something else' }));
    const note = screen.getByRole('textbox', { name: 'Add a note (optional)' });
    fireEvent.change(note, { target: { value: 'The greeting repeated' } });
    fireEvent.click(submit);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      messages.feedback.ending,
    );
    expect(note).toHaveValue('The greeting repeated');
    fireEvent.click(submit);
    await screen.findByText(messages.feedback.thanks);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(saveFeedback.mock.calls).toEqual([
      [
        {
          note: 'The greeting repeated',
          rating: 'down',
          reasonCode: 'other',
          target: { kind: 'call', roomName },
        },
      ],
      [
        {
          note: 'The greeting repeated',
          rating: 'down',
          reasonCode: 'other',
          target: { kind: 'call', roomName },
        },
      ],
    ]);
    fireEvent.keyDown(rateCall, { key: 'Enter' });
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Good call' }));
    expect(saveFeedback).toHaveBeenLastCalledWith({
      rating: 'up',
      target: { kind: 'call', roomName },
    });
    window.history.replaceState(null, '', '/');
  });

  it.each([false, true])(
    'keeps call controls mounted with recording=%s',
    async (recordingEnabled) => {
      vi.stubGlobal('MediaRecorder', vi.fn());
      vi.stubGlobal('AudioContext', vi.fn());
      const { room } = await startPythonCall(false, { recordingEnabled });
      const controls = await Promise.all(
        [
          'Mute microphone',
          'Type instead of speaking',
          'Switch to chat',
          ...(recordingEnabled ? ['Record call'] : []),
          'Audio settings',
        ].map((name) => screen.findByRole('button', { name })),
      );
      for (const control of controls) expect(control).toBeDisabled();
      const hangUp = screen.getByRole('button', { name: 'End call' });
      expect(hangUp).toBeEnabled();
      expect(hangUp.parentElement?.closest('header')).toBeInTheDocument();
      await admitPythonAgent(room);
      for (const control of controls) expect(control).toBeEnabled();
      if (!recordingEnabled) {
        expect(
          screen.queryByRole('button', { name: 'Record call' }),
        ).not.toBeInTheDocument();
      }
      window.history.replaceState(null, '', '/');
    },
  );

  it('uses the linked token and preserves history while typing with the microphone off', async () => {
    const { room, conversationId } = await startPythonCall();
    expect(fetch).toHaveBeenCalledWith(
      '/api/call-token',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining(conversationId),
      }),
    );
    expect(room.connect).toHaveBeenCalledWith(
      'wss://test',
      'python-token',
      undefined,
    );
    await act(async () => room.emit('participant', jsAgent));
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();

    await admitPythonAgent(room);
    const modeSwitch = await screen.findByRole('button', {
      name: 'Switch to chat',
    });
    await waitFor(() => expect(modeSwitch).toBeEnabled());
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(room.localParticipant.publishTrack).toHaveBeenCalledOnce();

    const muted = Promise.withResolvers<string>();
    room.localParticipant.performRpc.mockReturnValueOnce(muted.promise);
    fireEvent.click(modeSwitch);
    expect(screen.getByRole('button', { name: 'Close chat' })).toBe(modeSwitch);
    expect(
      screen.getByRole('button', { name: 'Toggle Sidebar' }),
    ).toBeVisible();
    expect(screen.getByRole('button', { name: 'End call' }).parentElement).toBe(
      modeSwitch.parentElement,
    );
    const composer = screen.getByRole('textbox', { name: 'Message' });
    expect(composer).toHaveFocus();
    fireEvent.change(composer, { target: { value: 'A typed reply' } });
    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeDisabled();
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    await act(async () => muted.resolve('{"ok":true}'));
    expect(await screen.findByText('Mic off while you type')).toBeVisible();
    fireEvent.click(send);
    expect(
      await screen.findByText('A typed reply', {
        selector: '[data-slot="voice-chat-bubble"]',
      }),
    ).toBeVisible();
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith({
      destinationIdentity: 'agent-python',
      method: 'sv.voice-chat.send',
      payload: expect.stringContaining('"text":"A typed reply"'),
    });
    expect(room.localParticipant.sendText).not.toHaveBeenCalled();

    expect(await screen.findByText('Earlier text')).toBeVisible();
    fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
    await waitFor(() =>
      expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull(),
    );
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      true,
    );
    expect(screen.getByRole('button', { name: 'Switch to chat' })).toBe(
      modeSwitch,
    );
    expect(room.disconnect).not.toHaveBeenCalled();
    expect(screen.getByTestId('room-audio')).toBeInTheDocument();
    window.history.replaceState(null, '', '/');
  });

  it('shows a typed turn immediately and retries it without changing a new draft', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    const composer = screen.getByRole('textbox', { name: 'Message' });
    const send = screen.getByRole('button', { name: 'Send' });
    fireEvent.change(composer, { target: { value: 'Try me' } });
    await waitFor(() => expect(send).toBeEnabled());

    const ack = Promise.withResolvers<string>();
    room.localParticipant.performRpc.mockReturnValueOnce(ack.promise);
    fireEvent.click(send);
    const request = room.localParticipant.performRpc.mock.lastCall?.[0];
    const bubble = () =>
      screen.getByText('Try me', {
        selector: '[data-slot="voice-chat-bubble"]',
      });
    expect(request?.method).toBe('sv.voice-chat.send');
    expect(composer).toHaveValue('');
    expect(bubble()).toBeVisible();
    expect(screen.queryByText('Thinking…')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();

    fireEvent.change(composer, { target: { value: 'Another draft' } });
    await act(async () => ack.reject(new Error('RPC timed out')));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(bubble()).toBeVisible();
    expect(composer).toHaveValue('Another draft');

    await act(async () => fireEvent.click(retry));
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(request);
    expect(screen.getAllByText('Try me')).toHaveLength(1);
    expect(composer).toHaveValue('Another draft');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByText('Thinking…')).toBeNull();
  });

  it('can send during a call with an older Python worker', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, false);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Older worker' },
    });
    const send = screen.getByRole('button', { name: 'Send' });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await screen.findByText('Older worker', {
      selector: '[data-slot="voice-chat-bubble"]',
    });
    expect(room.localParticipant.sendText).toHaveBeenCalledWith(
      'Older worker',
      { topic: 'lk.chat', destinationIdentities: ['agent-python'] },
    );
  });

  it('uses acknowledgments when the joined worker advertises them later', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, false);
    await act(async () =>
      room.emit(
        'attributes',
        { 'sv.voice-chat.send-ack': '1' },
        {
          identity: 'agent-python',
          attributes: {
            'sv.voice-chat.runtime': 'voice-chat-python',
            'sv.voice-chat.send-ack': '1',
          },
        },
      ),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Use the acknowledgment' },
    });
    const send = screen.getByRole('button', { name: 'Send' });
    await waitFor(() => expect(send).toBeEnabled());
    fireEvent.click(send);
    await screen.findByText('Use the acknowledgment', {
      selector: '[data-slot="voice-chat-bubble"]',
    });
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(
      expect.objectContaining({ method: 'sv.voice-chat.send' }),
    );
    expect(room.localParticipant.sendText).not.toHaveBeenCalled();
  });

  it('recovers a saved typed turn after reconnect without sending again', async () => {
    const { room, conversationId } = await startPythonCall();
    await admitPythonAgent(room);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    const composer = screen.getByRole('textbox', { name: 'Message' });
    const send = screen.getByRole('button', { name: 'Send' });
    fireEvent.change(composer, { target: { value: 'Recover me' } });
    await waitFor(() => expect(send).toBeEnabled());
    room.localParticipant.performRpc.mockRejectedValueOnce(
      new Error('RPC timed out'),
    );
    fireEvent.click(send);
    await screen.findByRole('button', { name: 'Retry' });
    const call = room.localParticipant.performRpc.mock.lastCall?.[0];
    const { id } = JSON.parse(call.payload);
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        messages: [{ id: `${room.name}:typed:${id}` }],
      }),
    );

    await act(async () => {
      room.emit('reconnecting');
      room.emit('reconnected');
    });

    expect(fetch).toHaveBeenLastCalledWith(
      `/api/voice-chat/chat?threadId=${conversationId}`,
      { cache: 'no-store' },
    );
    await screen.findByText('Recover me', {
      selector: '[data-slot="voice-chat-bubble"]',
    });
    expect(
      vi.mocked(fetch).mock.calls.filter(([url]) => url === '/api/call-token'),
    ).toHaveLength(1);
    expect(room.connect).toHaveBeenCalledTimes(1);
    expect(composer).toHaveValue('');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(
      room.localParticipant.performRpc.mock.calls.filter(
        ([request]: [{ method: string }]) =>
          request.method === 'sv.voice-chat.send',
      ),
    ).toHaveLength(1);
  });

  it('ignores a late send acknowledgment after hangup', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Message' }), {
      target: { value: 'Pending when the call ends' },
    });
    const send = screen.getByRole('button', { name: 'Send' });
    await waitFor(() => expect(send).toBeEnabled());
    const ack = Promise.withResolvers<string>();
    room.localParticipant.performRpc.mockReturnValueOnce(ack.promise);
    fireEvent.click(send);
    fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    expect(await screen.findByTestId('call-ended-view')).toBeVisible();
    await act(async () => ack.resolve('{"ok":true}'));
    expect(screen.queryByText('Pending when the call ends')).toBeNull();
  });

  it('restores the mic two seconds after the last edit and can send while live', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    await screen.findByText('Mic off while you type');
    const composer = screen.getByRole('textbox', { name: 'Message' });
    vi.useFakeTimers();

    fireEvent.change(composer, { target: { value: 'Typed' } });
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    fireEvent.change(composer, { target: { value: 'Typed after a pause' } });
    await act(async () => vi.advanceTimersByTimeAsync(1999));
    expect(screen.getByText('Mic off while you type')).toBeVisible();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText('Mic on')).toBeVisible();
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      true,
    );

    const send = screen.getByRole('button', { name: 'Send' });
    expect(send).toBeEnabled();
    room.localParticipant.setMicrophoneEnabled.mockClear();
    await act(async () => fireEvent.click(send));
    expect(screen.getByText('Typed after a pause')).toBeVisible();
    expect(composer).toHaveValue('');
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });

  it('keeps the mic muted through clearing and retyping until edits pause', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    await screen.findByText('Mic off while you type');
    const composer = screen.getByRole('textbox', { name: 'Message' });
    const setMic = room.localParticipant.setMicrophoneEnabled;
    setMic.mockClear();
    vi.useFakeTimers();

    fireEvent.change(composer, { target: { value: 'A new draft' } });
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    fireEvent.change(composer, { target: { value: '' } });
    await act(async () => vi.advanceTimersByTimeAsync(1000));
    expect(screen.getByText('Mic off while you type')).toBeVisible();

    fireEvent.change(composer, { target: { value: 'A different draft' } });
    await act(async () => vi.advanceTimersByTimeAsync(1500));
    fireEvent.change(composer, { target: { value: '   ' } });
    await act(async () => vi.advanceTimersByTimeAsync(1999));
    expect(screen.getByText('Mic off while you type')).toBeVisible();
    expect(setMic).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText('Mic on')).toBeVisible();
    expect(setMic).toHaveBeenCalledExactlyOnceWith(true);
  });

  it('keeps the local mic off if typing resumes during an unmute request', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    await screen.findByText('Mic off while you type');
    const composer = screen.getByRole('textbox', { name: 'Message' });
    vi.useFakeTimers();

    const unmute = Promise.withResolvers<string>();
    room.localParticipant.performRpc.mockReturnValueOnce(unmute.promise);
    room.localParticipant.setMicrophoneEnabled.mockClear();
    fireEvent.change(composer, { target: { value: 'A draft' } });
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(
      expect.objectContaining({ payload: '{"muted":false}' }),
    );
    fireEvent.change(composer, { target: { value: 'A draft in progress' } });
    await act(async () => unmute.resolve('{"ok":true}'));
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
    expect(room.localParticipant.performRpc).toHaveBeenLastCalledWith(
      expect.objectContaining({ payload: '{"muted":true}' }),
    );
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    expect(screen.getByText('Mic on')).toBeVisible();
  });

  it('keeps an explicitly muted mic off after typing, clearing, and closing chat', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room, true, true);
    fireEvent.click(screen.getByRole('button', { name: 'Mute microphone' }));
    const unmute = await screen.findByRole('button', {
      name: 'Unmute microphone',
    });
    await waitFor(() => expect(unmute).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Switch to chat' }));
    const composer = screen.getByRole('textbox', { name: 'Message' });
    vi.useFakeTimers();
    room.localParticipant.setMicrophoneEnabled.mockClear();

    fireEvent.change(composer, { target: { value: 'Keep quiet' } });
    await act(async () => vi.advanceTimersByTimeAsync(2000));
    fireEvent.change(composer, { target: { value: '' } });
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Close chat' })),
    );
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(
      screen.getByRole('button', { name: 'Unmute microphone' }),
    ).toBeEnabled();
    expect(room.localParticipant.setMicrophoneEnabled).not.toHaveBeenCalled();
  });

  it('toggles the mic without closing the composer or losing the draft', async () => {
    const { room } = await startPythonCall();
    await admitPythonAgent(room);
    expect(screen.queryByRole('button', { name: 'Close chat' })).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'Turn speaker off' }),
    ).toBeNull();

    fireEvent.click(
      screen.getByRole('button', { name: 'Type instead of speaking' }),
    );
    const composer = screen.getByRole('textbox', { name: 'Message' });
    fireEvent.change(composer, { target: { value: 'Still here' } });
    const unmute = await screen.findByRole('button', {
      name: 'Unmute microphone',
    });
    await waitFor(() => expect(unmute).toBeEnabled());
    fireEvent.click(unmute);

    const mute = await screen.findByRole('button', { name: 'Mute microphone' });
    await waitFor(() => expect(mute).toBeEnabled());
    expect(composer).toBeVisible();
    expect(composer).toHaveValue('Still here');
    expect(composer).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled();
    expect(screen.getByTestId('room-audio')).toBeInTheDocument();
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      true,
    );

    fireEvent.click(mute);
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close chat' }));
    await waitFor(() => expect(composer).not.toBeInTheDocument());
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenLastCalledWith(
      false,
    );
    expect(
      screen.getByRole('button', { name: 'Unmute microphone' }),
    ).toBeEnabled();
  });
});
