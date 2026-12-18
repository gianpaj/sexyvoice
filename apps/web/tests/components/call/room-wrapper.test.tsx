// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import type { LiveKitRoomProps } from '@livekit/components-react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import {
  ConnectionError,
  DisconnectReason,
  PublishTrackError,
} from 'livekit-client';
import { NextIntlClientProvider, useTranslations } from 'next-intl';
import { type PropsWithChildren, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { RoomWrapper } from '@/components/call/room-wrapper';
import { ConnectionProvider, useConnection } from '@/hooks/use-connection';
import { savePreferredAudioInput } from '@/lib/audio-input-preference';
import {
  abandonCallAttempt,
  failCallAttempt,
  startCallAttempt,
  watchCallAttempt,
} from '@/lib/call-attempt';
import messages from '@/messages/en.json';

const mocks = vi.hoisted(() => ({
  getClaims: vi.fn(),
  publishTrack: vi.fn(),
  queryClient: { invalidateQueries: vi.fn(() => Promise.resolve()) },
  roomProps: undefined as LiveKitRoomProps | undefined,
  startAudio: vi.fn(),
  toastError: vi.fn(),
  toastInfo: vi.fn(),
}));

vi.mock('livekit-client', async (importOriginal) => ({
  ...(await importOriginal<typeof import('livekit-client')>()),
  LocalAudioTrack: class {
    readonly rawTrack: MediaStreamTrack;

    constructor(rawTrack: MediaStreamTrack) {
      this.rawTrack = rawTrack;
    }
  },
  Room: class {
    localParticipant = { publishTrack: mocks.publishTrack };
    startAudio = mocks.startAudio;
  },
}));
vi.mock('@livekit/components-react', () => ({
  LiveKitRoom: (props: PropsWithChildren<LiveKitRoomProps>) => {
    mocks.roomProps = props;
    return <div>{props.children}</div>;
  },
  RoomAudioRenderer: () => null,
  StartAudio: () => null,
}));
vi.mock('@/hooks/use-agent', () => ({
  AgentProvider: ({ children }: PropsWithChildren) => children,
}));
vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => mocks.queryClient,
}));
vi.mock('@/lib/supabase/client', () => {
  const client = { auth: { getClaims: mocks.getClaims } };
  return { default: () => client };
});
vi.mock('@/hooks/use-playground-state', () => ({
  usePlaygroundState: () => ({
    dispatch: vi.fn(),
    helpers: {
      getFullInstructions: () => 'Character instructions',
      getSelectedPreset: () => ({ isPublic: true }),
      getStateWithFullInstructions: () => ({ sessionConfig: { voice: 'Ara' } }),
    },
    pgState: { selectedPresetId: 'character-id' },
  }),
}));
// Call attempts post to Axiom with fetch, which these tests count.
const attempt = vi.hoisted(() => ({
  abandon: vi.fn(),
  fail: vi.fn(),
  mark: vi.fn(),
  watch: vi.fn(),
}));
vi.mock('@/lib/call-attempt', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/call-attempt')>()),
  abandonCallAttempt: vi.fn(),
  failCallAttempt: vi.fn(),
  startCallAttempt: vi.fn(() => attempt),
  watchCallAttempt: vi.fn(),
}));
vi.mock('sonner', () => ({
  toast: { error: mocks.toastError, info: mocks.toastInfo },
}));

// Mirrors the call panel's start button: busy from the click until the room
// is released.
function StartCallButton() {
  const { connect, shouldConnect } = useConnection();
  const t = useTranslations('call');
  const [connecting, setConnecting] = useState(false);
  const [microphoneError, setMicrophoneError] = useState<string>();
  const busy = connecting || shouldConnect;

  const startCall = async () => {
    setConnecting(true);
    try {
      setMicrophoneError(await connect());
    } catch (error) {
      console.error('Connection failed:', error);
    } finally {
      setConnecting(false);
    }
  };

  return (
    <>
      <button disabled={busy} onClick={startCall} type="button">
        {busy ? t('connecting') : t('startCall')}
      </button>
      {microphoneError && <p role="alert">{microphoneError}</p>}
    </>
  );
}

function EndCallButton() {
  const { disconnect } = useConnection();
  return (
    <button onClick={() => disconnect()} type="button">
      End call
    </button>
  );
}

function TestCall() {
  return (
    <NextIntlClientProvider locale="en" messages={messages}>
      <ConnectionProvider>
        <RoomWrapper>
          <StartCallButton />
          <EndCallButton />
        </RoomWrapper>
      </ConnectionProvider>
    </NextIntlClientProvider>
  );
}

async function startCall() {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
  });
  expect(mocks.roomProps?.connect).toBe(true);
  expect(screen.getByRole('button', { name: 'Connecting' })).toBeDisabled();
}

function mockCapture(overrides: Partial<MediaStreamTrack> = {}) {
  const track = {
    enabled: true,
    getConstraints: () => ({}),
    muted: false,
    readyState: 'live',
    stop: vi.fn(),
    ...overrides,
  };
  const stream = {
    getAudioTracks: () => [track],
    getTracks: () => [track],
  } as unknown as MediaStream;
  return { stream, track };
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.roomProps = undefined;
  mocks.publishTrack.mockResolvedValue(undefined);
  mocks.startAudio.mockResolvedValue(undefined);
  mocks.getClaims.mockResolvedValue({
    data: { claims: { sub: 'call-user' } },
    error: null,
  });
  const fetchToken = vi.fn(async () =>
    Response.json({
      accessToken: `token-${fetchToken.mock.calls.length}`,
      url: 'wss://test.livekit.cloud',
    }),
  );
  vi.stubGlobal('fetch', fetchToken);
  vi.stubGlobal('isSecureContext', true);
  vi.stubGlobal('navigator', {
    mediaDevices: {
      getUserMedia: vi.fn(async () => mockCapture().stream),
    },
  });
});

function tokenSignal() {
  return vi.mocked(fetch).mock.calls[0]?.[1]?.signal;
}

/** A token request that never answers and rejects once aborted, like fetch. */
function pendingToken(_url: unknown, options?: RequestInit) {
  return new Promise<never>((_resolve, reject) => {
    options?.signal?.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError')),
    );
  });
}

describe('microphone pre-check', () => {
  async function clickStart() {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    });
  }

  it('requests a token during capture, joins after it and publishes that same track once', async () => {
    const { stream, track } = mockCapture();
    const capture = Promise.withResolvers<MediaStream>();
    const getUserMedia = vi.mocked(navigator.mediaDevices.getUserMedia);
    getUserMedia.mockReturnValueOnce(capture.promise);
    render(<TestCall />);

    await clickStart();
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({ audio: true });
    expect(getUserMedia).toHaveBeenCalledBefore(vi.mocked(fetch));
    expect(fetch).toHaveBeenCalledOnce();
    expect(mocks.roomProps?.connect).toBe(false);

    await act(async () => capture.resolve(stream));
    expect(fetch).toHaveBeenCalledOnce();
    expect(mocks.roomProps?.connect).toBe(true);
    expect(mocks.roomProps?.audio).toBe(false);
    await act(async () => mocks.roomProps?.onConnected?.());
    expect(mocks.publishTrack).toHaveBeenCalledExactlyOnceWith(
      { rawTrack: track },
      { source: 'microphone' },
    );
    expect(mocks.publishTrack.mock.calls[0][0].rawTrack).toBe(track);
    expect(mocks.startAudio).toHaveBeenCalledOnce();
    expect(mocks.publishTrack).toHaveBeenCalledBefore(mocks.startAudio);
    expect(getUserMedia).toHaveBeenCalledOnce();
    expect(track.stop).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    });
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('prefers the saved microphone and publishes the browser-selected track', async () => {
    savePreferredAudioInput('headset');
    const { stream, track } = mockCapture();
    const getUserMedia = vi.mocked(navigator.mediaDevices.getUserMedia);
    getUserMedia.mockResolvedValueOnce(stream);
    render(<TestCall />);

    await startCall();
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: { deviceId: { ideal: 'headset' } },
    });
    await act(async () => mocks.roomProps?.onConnected?.());
    expect(mocks.publishTrack.mock.calls[0][0].rawTrack).toBe(track);
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['NotFoundError', 'missing'],
    ['NotReadableError', 'busy'],
    ['AbortError', 'unavailable'],
    ['SecurityError', 'unsupported'],
    ['OverconstrainedError', 'unavailable'],
  ])(
    'cancels the token and stays out of the room after %s',
    async (name, reason) => {
      vi.mocked(fetch).mockImplementationOnce(pendingToken);
      vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
        new DOMException('', name),
      );
      render(<TestCall />);
      await clickStart();
      expect(screen.getByRole('alert')).toHaveTextContent(reason);
      expect(tokenSignal()?.aborted).toBe(true);
      expect(mocks.roomProps?.connect).toBe(false);
    },
  );

  it.each(['insecure context', 'unsupported browser'])(
    'stays out of the room in an %s',
    async (environment) => {
      if (environment === 'insecure context') {
        vi.stubGlobal('isSecureContext', false);
      } else {
        vi.stubGlobal('navigator', {});
      }
      render(<TestCall />);
      await clickStart();
      expect(screen.getByRole('alert')).toHaveTextContent('unsupported');
      expect(fetch).not.toHaveBeenCalled();
      expect(mocks.roomProps?.connect).toBe(false);
    },
  );

  it('handles the cancelled token when the microphone fails', async () => {
    // A vi.fn records its promises' outcomes, which handles their
    // rejections, so this stub is a plain function.
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (url: unknown, options?: RequestInit) => {
      signal = options?.signal ?? undefined;
      return pendingToken(url, options);
    });
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      new DOMException('', 'NotAllowedError'),
    );
    render(<TestCall />);
    await clickStart();
    await new Promise((resolve) => setTimeout(resolve, 0));
    process.off('unhandledRejection', unhandled);

    expect(signal?.aborted).toBe(true);
    expect(unhandled).not.toHaveBeenCalled();
  });

  it('waits for the microphone before requesting a token once it is blocked', async () => {
    const getUserMedia = vi.mocked(navigator.mediaDevices.getUserMedia);
    getUserMedia.mockRejectedValue(new DOMException('', 'NotAllowedError'));
    render(<TestCall />);
    await clickStart();
    expect(fetch).toHaveBeenCalledOnce();

    await clickStart();
    expect(screen.getByRole('alert')).toHaveTextContent('denied');
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('reports a token refused during the prompt once the microphone is granted', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const capture = Promise.withResolvers<MediaStream>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      capture.promise,
    );
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({ code: 'paid_scene' }, { status: 403 }),
    );
    render(<TestCall />);
    await clickStart();
    expect(attempt.fail).not.toHaveBeenCalled();

    const { stream, track } = mockCapture();
    await act(async () => capture.resolve(stream));

    expect(attempt.fail).toHaveBeenNthCalledWith(1, 'http_403_paid_scene');
    expect(mocks.toastError).toHaveBeenCalledOnce();
    expect(track.stop).toHaveBeenCalledOnce();
    expect(mocks.roomProps?.connect).toBe(false);
    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
  });

  it('reports only the microphone when it is denied after a refused token', async () => {
    const capture = Promise.withResolvers<MediaStream>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      capture.promise,
    );
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 402 }));
    render(<TestCall />);
    await clickStart();

    await act(async () =>
      capture.reject(new DOMException('', 'NotAllowedError')),
    );

    expect(attempt.fail).toHaveBeenCalledExactlyOnceWith('mic_denied');
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.roomProps?.connect).toBe(false);
  });

  it.each([
    { enabled: false },
    { muted: true },
    { readyState: 'ended' },
  ] as const)(
    'rejects and releases a captured track with %j',
    async (state) => {
      const { stream, track } = mockCapture(state);
      vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce(
        stream,
      );
      render(<TestCall />);
      await clickStart();
      expect(screen.getByRole('alert')).toHaveTextContent('unavailable');
      expect(track.stop).toHaveBeenCalledOnce();
      expect(tokenSignal()?.aborted).toBe(true);
      expect(mocks.roomProps?.connect).toBe(false);
    },
  );

  it('allows a retry after an unanswered prompt and stops a late capture', async () => {
    vi.useFakeTimers();
    const capture = Promise.withResolvers<MediaStream>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      capture.promise,
    );
    render(<TestCall />);
    await clickStart();
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(screen.getByRole('alert')).toHaveTextContent('dismissed');
    expect(tokenSignal()?.aborted).toBe(true);
    await startCall();
    const { stream, track } = mockCapture();
    await act(async () => capture.resolve(stream));
    expect(track.stop).toHaveBeenCalledOnce();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not join if capture ends while waiting for the token', async () => {
    const { stream, track } = mockCapture();
    const response = Promise.withResolvers<Response>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockResolvedValueOnce(
      stream,
    );
    vi.mocked(fetch).mockReturnValueOnce(response.promise);
    render(<TestCall />);
    await clickStart();
    track.readyState = 'ended';
    await act(async () =>
      response.resolve(
        Response.json({ accessToken: 'token', url: 'wss://test' }),
      ),
    );
    expect(screen.getByRole('alert')).toHaveTextContent('unavailable');
    expect(mocks.roomProps?.connect).toBe(false);
    expect(track.stop).toHaveBeenCalledOnce();
  });

  it('releases a microphone granted after leaving the call page', async () => {
    const capture = Promise.withResolvers<MediaStream>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      capture.promise,
    );
    const { unmount } = render(<TestCall />);
    await clickStart();
    unmount();
    expect(tokenSignal()?.aborted).toBe(true);
    const { stream, track } = mockCapture();
    await act(async () => capture.resolve(stream));
    expect(track.stop).toHaveBeenCalledOnce();
  });
});

afterEach(() => {
  localStorage.clear();
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('call connection deadline', () => {
  beforeEach(() => vi.useFakeTimers());

  it('starts the token deadline when the microphone is ready', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const capture = Promise.withResolvers<MediaStream>();
    vi.mocked(navigator.mediaDevices.getUserMedia).mockReturnValueOnce(
      capture.promise,
    );
    vi.mocked(fetch).mockImplementationOnce(pendingToken);
    render(<TestCall />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    });
    await act(async () => vi.advanceTimersByTime(20_000));
    await act(async () => capture.resolve(mockCapture().stream));

    await act(async () => vi.advanceTimersByTime(29_999));
    expect(tokenSignal()?.aborted).toBe(false);
    await act(async () => vi.advanceTimersByTime(1));
    expect(tokenSignal()?.aborted).toBe(true);
  });

  it.each(['request', 'response body'])(
    'aborts a stalled token %s and allows a fresh retry',
    async (stage) => {
      const consoleError = vi
        .spyOn(console, 'error')
        .mockImplementation(() => undefined);
      let signal: AbortSignal | undefined;
      const pendingToken = (_url: unknown, options?: RequestInit) => {
        signal = options?.signal ?? undefined;
        const pending = new Promise<never>((_resolve, reject) => {
          signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        });
        if (stage === 'request') return pending;
        const response = Response.json({});
        vi.spyOn(response, 'json').mockReturnValue(pending);
        return Promise.resolve(response);
      };
      vi.mocked(fetch).mockImplementationOnce(pendingToken);
      render(<TestCall />);
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
      });
      expect(mocks.roomProps?.connect).toBe(false);
      expect(screen.getByRole('button', { name: 'Connecting' })).toBeDisabled();

      await act(async () => vi.advanceTimersByTime(29_999));
      expect(signal?.aborted).toBe(false);
      await act(async () => vi.advanceTimersByTime(1));

      expect(signal?.aborted).toBe(true);
      expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
      expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
        messages.call.connectionFailed,
      );
      await startCall();
      expect(mocks.roomProps?.token).toBe('token-2');
      expect(fetch).toHaveBeenCalledTimes(2);
      consoleError.mockRestore();
    },
  );

  it('clears the token deadline once the token is ready', async () => {
    render(<TestCall />);
    await startCall();
    const signal = vi.mocked(fetch).mock.calls[0][1]?.signal;
    await act(async () => mocks.roomProps?.onConnected?.());

    await act(async () => vi.advanceTimersByTime(60_000));

    expect(signal?.aborted).toBe(false);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('ends a pending connection at 30 seconds without extending the deadline on rerender', async () => {
    const { rerender } = render(<TestCall />);
    await startCall();
    act(() => vi.advanceTimersByTime(15_000));
    rerender(<TestCall />);

    act(() => vi.advanceTimersByTime(14_999));
    expect(screen.getByRole('button', { name: 'Connecting' })).toBeDisabled();
    expect(mocks.toastError).not.toHaveBeenCalled();

    await act(async () => vi.advanceTimersByTime(1));

    expect(mocks.roomProps?.connect).toBe(false);
    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
      "Couldn't connect to the call. Please try again.",
    );
    expect(mocks.getClaims).toHaveBeenCalledTimes(1);
  });

  it('clears the deadline when the room connects', async () => {
    render(<TestCall />);
    await startCall();
    act(() => vi.advanceTimersByTime(15_000));
    await act(async () => mocks.roomProps?.onConnected?.());

    await act(async () => vi.advanceTimersByTime(60_000));

    expect(mocks.roomProps?.connect).toBe(true);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });

  it('gives a fresh attempt its own deadline after an earlier failure', async () => {
    render(<TestCall />);
    await startCall();
    act(() => vi.advanceTimersByTime(10_000));
    await act(async () => {
      mocks.roomProps?.onError?.(new Error('Connection failed'));
    });

    await startCall();
    expect(mocks.roomProps?.token).toBe('token-2');
    await act(async () => vi.advanceTimersByTime(20_000));
    expect(mocks.roomProps?.connect).toBe(true);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);

    await act(async () => vi.advanceTimersByTime(10_000));
    expect(mocks.roomProps?.connect).toBe(false);
    expect(mocks.toastError).toHaveBeenCalledTimes(2);
  });

  it('clears the deadline on unmount', async () => {
    const { unmount } = render(<TestCall />);
    await startCall();
    unmount();

    await act(async () => vi.advanceTimersByTime(30_000));

    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.getClaims).not.toHaveBeenCalled();
  });
});

describe('call connection recovery', () => {
  describe.each([false, true])(
    'microphone failure after connected=%s',
    (connected) => {
      it.each([
        'NotFoundError',
        'NotReadableError',
        'OverconstrainedError',
        'NotAllowedError',
      ])('ends the call with actionable feedback for %s', async (name) => {
        vi.useFakeTimers();
        render(<TestCall />);
        await startCall();
        if (connected) await act(async () => mocks.roomProps?.onConnected?.());

        await act(async () => {
          mocks.roomProps?.onError?.(new DOMException('', name));
        });

        expect(mocks.roomProps?.connect).toBe(false);
        expect(
          screen.getByRole('button', { name: 'Start call' }),
        ).toBeEnabled();
        expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
          name === 'NotAllowedError'
            ? messages.call.microphonePermissionDenied
            : messages.call.microphoneUnavailable,
        );
        await act(async () => {
          mocks.roomProps?.onDisconnected?.(DisconnectReason.CLIENT_INITIATED);
          vi.advanceTimersByTime(60_000);
        });
        expect(mocks.toastError).toHaveBeenCalledTimes(1);
        expect(mocks.toastInfo).not.toHaveBeenCalled();
        expect(mocks.getClaims).toHaveBeenCalledTimes(1);
      });
    },
  );

  describe.each([false, true])(
    'unclassified failure after connected=%s',
    (connected) => {
      it.each([
        {
          scenario: 'publish timeout',
          error: new PublishTrackError(
            'publishing rejected as engine not connected within timeout',
            408,
          ),
        },
        {
          scenario: 'negotiation failure',
          error: new Error('failed to negotiate'),
        },
        {
          scenario: 'capture abort',
          error: new DOMException('Starting audio failed', 'AbortError'),
        },
      ])(
        'ends the call on $scenario with feedback for its connection phase',
        async ({ error }) => {
          vi.useFakeTimers();
          render(<TestCall />);
          await startCall();
          if (connected)
            await act(async () => mocks.roomProps?.onConnected?.());

          await act(async () => {
            mocks.roomProps?.onError?.(error);
          });

          expect(mocks.roomProps?.connect).toBe(false);
          expect(
            screen.getByRole('button', { name: 'Start call' }),
          ).toBeEnabled();
          expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
            connected
              ? messages.call.microphoneUnavailable
              : messages.call.connectionFailed,
          );
          await act(async () => {
            mocks.roomProps?.onDisconnected?.(
              DisconnectReason.CLIENT_INITIATED,
            );
            vi.advanceTimersByTime(60_000);
          });
          expect(mocks.toastError).toHaveBeenCalledTimes(1);
          expect(mocks.toastInfo).not.toHaveBeenCalled();
          expect(mocks.getClaims).toHaveBeenCalledTimes(1);

          await startCall();
          expect(mocks.roomProps?.token).toBe('token-2');
        },
      );
    },
  );

  it('resets the button after a final error and retries with a fresh token', async () => {
    render(<TestCall />);
    await startCall();
    expect(mocks.roomProps?.token).toBe('token-1');

    await act(async () => {
      mocks.roomProps?.onError?.(
        new Error('could not establish signal connection'),
      );
    });

    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.roomProps?.connect).toBe(false);
    expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith(
      "Couldn't connect to the call. Please try again.",
    );

    await startCall();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(mocks.roomProps?.token).toBe('token-2');
    await act(async () => mocks.roomProps?.onConnected?.());
    expect(mocks.roomProps?.connect).toBe(true);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });

  it('waits for the final error when disconnect is emitted during connection setup', async () => {
    render(<TestCall />);
    await startCall();

    act(() =>
      mocks.roomProps?.onDisconnected?.(DisconnectReason.UNKNOWN_REASON),
    );
    expect(mocks.roomProps?.connect).toBe(true);
    expect(mocks.getClaims).not.toHaveBeenCalled();

    await act(async () => {
      mocks.roomProps?.onError?.(new Error('All regions failed'));
    });

    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    expect(mocks.toastInfo).not.toHaveBeenCalled();
    expect(mocks.getClaims).toHaveBeenCalledTimes(1);
  });

  it('keeps the pending connection and error callback stable across rerenders', async () => {
    const { rerender } = render(<TestCall />);
    await startCall();
    const onError = mocks.roomProps?.onError;
    expect(onError).toBeTypeOf('function');

    rerender(<TestCall />);

    expect(mocks.roomProps?.onError).toBe(onError);
    expect(mocks.roomProps?.connect).toBe(true);
    expect(screen.getByRole('button', { name: 'Connecting' })).toBeDisabled();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).not.toHaveBeenCalled();
  });

  it('allows another call after an established room disconnects', async () => {
    render(<TestCall />);
    await startCall();
    await act(async () => mocks.roomProps?.onConnected?.());

    await act(async () => {
      mocks.roomProps?.onDisconnected?.(DisconnectReason.SERVER_SHUTDOWN);
    });

    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.roomProps?.connect).toBe(false);
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledExactlyOnceWith(
      {
        queryKey: ['credits', 'call-user'],
      },
    );
    expect(mocks.toastInfo).toHaveBeenCalledExactlyOnceWith('Disconnected');
    await startCall();
    expect(mocks.roomProps?.token).toBe('token-2');
  });

  it('does not report a failure or refresh credits twice after an intentional hangup', async () => {
    render(<TestCall />);
    await startCall();
    await act(async () => mocks.roomProps?.onConnected?.());
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    });

    await act(async () => {
      mocks.roomProps?.onDisconnected?.(DisconnectReason.CLIENT_INITIATED);
    });

    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.queryClient.invalidateQueries).toHaveBeenCalledTimes(1);
    expect(mocks.toastError).not.toHaveBeenCalled();
    expect(mocks.toastInfo).not.toHaveBeenCalled();
  });

  it('resets the button even if refreshing credits fails', async () => {
    mocks.getClaims.mockRejectedValue(new Error('Auth unavailable'));
    render(<TestCall />);
    await startCall();

    await act(async () => {
      mocks.roomProps?.onError?.(new Error('Connection failed'));
    });

    expect(screen.getByRole('button', { name: 'Start call' })).toBeEnabled();
    expect(mocks.roomProps?.connect).toBe(false);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });
});

describe('call attempt reporting', () => {
  async function clickStart() {
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Start call' }));
    });
  }

  it('times the call from the click and watches the room it joins', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      Response.json({
        accessToken: 'token',
        roomName: 'ro-room',
        url: 'wss://test.livekit.cloud',
      }),
    );
    render(<TestCall />);
    await startCall();

    expect(startCallAttempt).toHaveBeenCalledExactlyOnceWith({
      characterId: 'character-id',
      model: undefined,
      view: 'call',
    });
    expect(attempt.mark).toHaveBeenNthCalledWith(1, 'micReady');
    expect(attempt.mark).toHaveBeenNthCalledWith(2, 'token', {
      room: 'ro-room',
    });
    expect(watchCallAttempt).toHaveBeenCalledExactlyOnceWith(
      mocks.roomProps?.room,
    );
    expect(attempt.fail).not.toHaveBeenCalled();
    expect(failCallAttempt).not.toHaveBeenCalled();
  });

  it('reports a denied microphone', async () => {
    vi.mocked(navigator.mediaDevices.getUserMedia).mockRejectedValueOnce(
      new DOMException('', 'NotAllowedError'),
    );
    render(<TestCall />);
    await clickStart();

    expect(attempt.fail).toHaveBeenCalledExactlyOnceWith('mic_denied');
  });

  it('reports a failed token request by its status first', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 500 }));
    render(<TestCall />);
    await clickStart();

    expect(attempt.fail).toHaveBeenNthCalledWith(1, 'http_500');
    expect(attempt.fail).toHaveBeenCalledTimes(2);
  });

  it('reports a refused token request by its status and code', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(new Response(null, { status: 402 }));
    render(<TestCall />);
    await clickStart();

    expect(attempt.fail).toHaveBeenCalledExactlyOnceWith('http_402_credits');
  });

  it('reports the connection deadline and LiveKit connection errors', async () => {
    vi.useFakeTimers();
    render(<TestCall />);
    await startCall();
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(failCallAttempt).toHaveBeenCalledExactlyOnceWith('timeout');

    await startCall();
    await act(async () => {
      mocks.roomProps?.onError?.(ConnectionError.serverUnreachable('down'));
    });
    expect(failCallAttempt).toHaveBeenLastCalledWith('ServerUnreachable');
  });

  it('reports a hangup before the room connects', async () => {
    render(<TestCall />);
    await startCall();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'End call' }));
    });

    expect(abandonCallAttempt).toHaveBeenCalledExactlyOnceWith('hangup');
    expect(failCallAttempt).not.toHaveBeenCalled();
  });

  it('reports a dropped room before ending the call', async () => {
    render(<TestCall />);
    await startCall();
    await act(async () => mocks.roomProps?.onConnected?.());
    await act(async () => {
      mocks.roomProps?.onDisconnected?.(DisconnectReason.SERVER_SHUTDOWN);
    });

    expect(failCallAttempt).toHaveBeenCalledExactlyOnceWith(
      'disconnected_SERVER_SHUTDOWN',
    );
    expect(vi.mocked(failCallAttempt).mock.invocationCallOrder[0]).toBeLessThan(
      vi.mocked(abandonCallAttempt).mock.invocationCallOrder[0],
    );
  });
});
