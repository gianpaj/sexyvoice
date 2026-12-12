// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { InCallView } from '@/components/call/in-call-view';
import { defaultSessionConfig } from '@/data/default-config';
import type { Preset } from '@/data/presets';
import type {
  CallRecording,
  CallRecordingMode,
} from '@/hooks/use-call-recording';
import messages from '@/messages/en.json';

const mocks = vi.hoisted(() => ({
  agent: {} as object | undefined,
  disconnect: vi.fn(),
  microphoneEnabled: true,
  microphoneTrack: undefined as unknown,
  setMicrophoneEnabled: vi.fn(() => Promise.resolve()),
}));

vi.mock('@livekit/components-react', () => ({
  useConnectionState: () => 'connected',
  useLocalParticipant: () => ({
    isMicrophoneEnabled: mocks.microphoneEnabled,
    localParticipant: { setMicrophoneEnabled: mocks.setMicrophoneEnabled },
    microphoneTrack: mocks.microphoneTrack,
  }),
  useRoomContext: () => ({ name: 'ro-test-room' }),
  useVoiceAssistant: () => ({ state: 'listening' }),
}));
vi.mock('@livekit/components-react/krisp', () => ({
  useKrispNoiseFilter: () => ({
    isNoiseFilterEnabled: false,
    isNoiseFilterPending: false,
    setNoiseFilterEnabled: vi.fn(),
  }),
}));
vi.mock('livekit-client', () => ({
  ConnectionState: { Connected: 'connected' },
  TrackEvent: { Restarted: 'restarted' },
}));
vi.mock('@/hooks/use-agent', () => ({
  useAgent: () => ({ agent: mocks.agent }),
}));
vi.mock('@/hooks/use-connection', () => ({
  useConnection: () => ({ disconnect: mocks.disconnect }),
}));
const reportAgentUnavailable = vi.hoisted(() => vi.fn());
vi.mock('@/lib/call-agent-unavailable', () => ({ reportAgentUnavailable }));
const failCallAttempt = vi.hoisted(() => vi.fn());
vi.mock('@/lib/call-attempt', () => ({ failCallAttempt }));
vi.mock('@/hooks/use-persistent-media-device', () => ({
  usePersistentMediaDevice: () => ({
    activeDeviceId: '',
    devices: [],
    setActiveMediaDevice: vi.fn(),
  }),
}));
vi.mock('@/components/call/krisp-noise-filter', () => ({
  enableKrispNoiseFilterIfReady: () => Promise.resolve(),
  isExpectedKrispNoiseFilterError: () => true,
}));
vi.mock('@/hooks/use-call-recording', () => ({ canRecordCalls: () => true }));
vi.mock('sonner', () => ({ toast: { error: vi.fn(), info: vi.fn() } }));

const preset: Preset = {
  id: '6f1d9c2a-0000-4000-8000-000000000001',
  instructions: '',
  isPublic: true,
  localizedDescriptions: { en: 'Shy, warm, and playful.' },
  name: 'Lily',
  sessionConfig: { ...defaultSessionConfig, voice: 'Ara' },
  voiceName: 'Ara',
  voiceSampleUrl: 'https://cdn.example.com/ara.mp3',
};

function renderView(mode: CallRecordingMode | null, recordingEnabled = false) {
  const recording: CallRecording = {
    files: {},
    mode,
    start: vi.fn(),
    stop: vi.fn(),
  };
  const view = () => (
    <NextIntlClientProvider locale="en" messages={messages}>
      <InCallView
        elapsed="00:12"
        preset={preset}
        recording={recordingEnabled ? recording : undefined}
      />
    </NextIntlClientProvider>
  );
  const { rerender } = render(view());
  return { ...recording, refresh: () => rerender(view()) };
}

describe('InCallView microphone', () => {
  afterEach(() => {
    mocks.microphoneEnabled = true;
    mocks.microphoneTrack = undefined;
    mocks.setMicrophoneEnabled.mockClear();
  });

  it('shows muted status until the caller’s microphone restarts', async () => {
    const source = Object.assign(new EventTarget(), {
      muted: false,
      readyState: 'live',
    });
    mocks.microphoneTrack = {
      audioTrack: {
        mediaStream: { getAudioTracks: () => [source] },
        off: vi.fn(),
        on: vi.fn(),
      },
    };

    const { refresh } = renderView(null);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Mute' }));
    expect(mocks.setMicrophoneEnabled).toHaveBeenCalledWith(false);
    mocks.microphoneEnabled = false;
    source.readyState = 'ended';
    refresh();
    expect(screen.getByText(messages.call.inCall.muted)).toBeVisible();
    expect(
      screen.queryByText(messages.call.inCall.microphoneInterrupted),
    ).not.toBeInTheDocument();

    const restart = Promise.withResolvers<void>();
    mocks.setMicrophoneEnabled.mockReturnValueOnce(restart.promise);
    await user.click(screen.getByRole('button', { name: 'Unmute' }));
    expect(mocks.setMicrophoneEnabled).toHaveBeenLastCalledWith(true);
    expect(screen.getByText(messages.call.inCall.muted)).toBeVisible();
    expect(
      screen.queryByText(messages.call.inCall.microphoneInterrupted),
    ).not.toBeInTheDocument();

    await act(async () => {
      mocks.microphoneEnabled = true;
      source.readyState = 'live';
      refresh();
      restart.resolve();
    });
    expect(screen.getByText(messages.call.inCall.listening)).toBeVisible();
  });

  it('reports device mute and loss, then clears the warning when input returns', () => {
    const source = Object.assign(new EventTarget(), {
      muted: false,
      readyState: 'live',
    });
    const trackEvents = new EventTarget();
    const track = {
      isMuted: false,
      mediaStream: { getAudioTracks: () => [source] },
      off: trackEvents.removeEventListener.bind(trackEvents),
      on: trackEvents.addEventListener.bind(trackEvents),
    };
    mocks.microphoneTrack = { audioTrack: track };
    const { refresh } = renderView(null);
    const warning = messages.call.inCall.microphoneInterrupted;

    act(() => {
      source.muted = true;
      source.dispatchEvent(new Event('mute'));
    });
    expect(screen.getByText(warning)).toBeVisible();
    act(() => {
      source.muted = false;
      source.dispatchEvent(new Event('unmute'));
    });
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
    act(() => {
      source.readyState = 'ended';
      source.dispatchEvent(new Event('ended'));
    });
    expect(screen.getByText(warning)).toBeVisible();

    mocks.microphoneEnabled = false;
    refresh();
    expect(screen.getByText(warning)).toBeVisible();
    expect(
      screen.queryByText(messages.call.inCall.muted),
    ).not.toBeInTheDocument();

    const replacement = Object.assign(new EventTarget(), {
      muted: false,
      readyState: 'live',
    });
    act(() => {
      track.mediaStream = { getAudioTracks: () => [replacement] };
      trackEvents.dispatchEvent(new Event('restarted'));
    });
    mocks.microphoneEnabled = true;
    refresh();
    expect(screen.queryByText(warning)).not.toBeInTheDocument();
  });
});

describe('InCallView recording', () => {
  it('hides the recording button by default', () => {
    renderView(null);

    expect(
      screen.queryByRole('button', { name: 'Record' }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ['Voice only', 'audio'],
    ['Voice and video', 'video'],
  ] as const)('starts a %s recording from the menu', async (label, mode) => {
    const user = userEvent.setup();
    const recording = renderView(null, true);

    await user.click(screen.getByRole('button', { name: 'Record' }));
    await user.click(await screen.findByRole('menuitem', { name: label }));

    expect(recording.start).toHaveBeenCalledWith(mode);
  });

  it('stops a running recording', async () => {
    const user = userEvent.setup();
    const recording = renderView('video', true);

    expect(
      screen.queryByRole('button', { name: 'Record' }),
    ).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Stop recording' }));

    expect(recording.stop).toHaveBeenCalled();
  });
});

describe('InCallView agent watchdog', () => {
  afterEach(() => {
    vi.useRealTimers();
    mocks.agent = {};
    mocks.disconnect.mockClear();
    reportAgentUnavailable.mockClear();
    failCallAttempt.mockClear();
  });

  it('reports a call whose agent never joins', () => {
    vi.useFakeTimers();
    mocks.agent = undefined;
    renderView(null);

    act(() => vi.advanceTimersByTime(9999));
    expect(reportAgentUnavailable).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(mocks.disconnect).toHaveBeenCalledOnce();
    expect(reportAgentUnavailable).toHaveBeenCalledExactlyOnceWith({
      roomName: 'ro-test-room',
      view: 'call',
    });
    expect(failCallAttempt).toHaveBeenCalledExactlyOnceWith('timeout');
    expect(failCallAttempt).toHaveBeenCalledBefore(mocks.disconnect);
  });

  it('reports a lost agent once, as a disconnect', () => {
    vi.useFakeTimers();
    const { refresh } = renderView(null);
    mocks.agent = undefined;
    refresh();

    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.disconnect).toHaveBeenCalledOnce();
    // The room can stay connected while disconnect() is pending.
    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.disconnect).toHaveBeenCalledOnce();
    expect(reportAgentUnavailable).not.toHaveBeenCalled();
    expect(failCallAttempt).toHaveBeenCalledExactlyOnceWith('agent_left');
  });

  it('does not report when the agent joins before the timeout', () => {
    vi.useFakeTimers();
    mocks.agent = undefined;
    const { refresh } = renderView(null);

    act(() => vi.advanceTimersByTime(5000));
    mocks.agent = {};
    refresh();

    act(() => vi.advanceTimersByTime(10_000));
    expect(mocks.disconnect).not.toHaveBeenCalled();
    expect(reportAgentUnavailable).not.toHaveBeenCalled();
  });
});
