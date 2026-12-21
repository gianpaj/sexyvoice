'use client';

import {
  useConnectionState,
  useLocalParticipant,
  useRoomContext,
  useVoiceAssistant,
} from '@livekit/components-react';
import { useKrispNoiseFilter } from '@livekit/components-react/krisp';
import { ConnectionState, type Track, TrackEvent } from 'livekit-client';
import {
  AudioLines,
  Disc,
  Film,
  Mic,
  MicOff,
  PhoneOff,
  SlidersHorizontal,
  Square,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';

import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import type { Preset } from '@/data/presets';
import { useAgent } from '@/hooks/use-agent';
import { type CallRecording, canRecordCalls } from '@/hooks/use-call-recording';
import { useConnection } from '@/hooks/use-connection';
import { usePersistentMediaDevice } from '@/hooks/use-persistent-media-device';
import { reportAgentUnavailable } from '@/lib/call-agent-unavailable';
import { failCallAttempt } from '@/lib/call-attempt';
import { CharacterAvatar } from './character-avatar';
import {
  enableKrispNoiseFilterIfReady,
  isExpectedKrispNoiseFilterError,
} from './krisp-noise-filter';

const AGENT_TIMEOUT_MS = 10_000;

const roundButton =
  'flex size-16 items-center justify-center rounded-full transition-colors focus-visible:outline-2 focus-visible:outline-violet-400 focus-visible:outline-offset-2 disabled:opacity-50';

/**
 * Disconnects when the agent never joins, or leaves and does not come back,
 * within ten seconds.
 */
function useAgentWatchdog() {
  const connectionState = useConnectionState();
  const { agent } = useAgent();
  const { disconnect } = useConnection();
  const room = useRoomContext();
  const t = useTranslations('call');
  const [hasSeenAgent, setHasSeenAgent] = useState(false);

  useEffect(() => {
    if (agent) {
      setHasSeenAgent(true);
      return;
    }
    if (connectionState !== ConnectionState.Connected) return;
    const timer = setTimeout(() => {
      // Keep hasSeenAgent set: clearing it would re-arm this watchdog while
      // disconnect() is pending and report a lost agent as one that never joined.
      failCallAttempt(hasSeenAgent ? 'agent_left' : 'timeout');
      disconnect();
      if (hasSeenAgent) {
        toast.info(t('disconnected'));
      } else {
        reportAgentUnavailable({
          roomName: room.name,
          view: 'call',
        });
        toast.error(t('agentUnavailable'));
      }
    }, AGENT_TIMEOUT_MS);
    return () => clearTimeout(timer);
  }, [connectionState, agent, disconnect, hasSeenAgent, room, t]);
}

export function AudioSettingsMenu({
  buttonClass = roundButton,
  disabled = false,
}: {
  buttonClass?: string;
  disabled?: boolean;
} = {}) {
  const t = useTranslations('call');
  const deviceSelect = usePersistentMediaDevice();
  const { microphoneTrack } = useLocalParticipant();
  const { isNoiseFilterEnabled, isNoiseFilterPending, setNoiseFilterEnabled } =
    useKrispNoiseFilter();

  useEffect(() => {
    let cancelled = false;
    const warn = (error: unknown) => {
      if (!cancelled) {
        console.warn('Krisp noise filter could not be enabled', error);
      }
    };
    enableKrispNoiseFilterIfReady({
      microphonePublication: microphoneTrack,
      onUnexpectedError: warn,
      setNoiseFilterEnabled,
    }).catch(warn);
    return () => {
      cancelled = true;
    };
  }, [microphoneTrack, setNoiseFilterEnabled]);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={t('inCall.audioSettings')}
          className={`${buttonClass} border border-slate-700/70 bg-slate-800/60 text-slate-50 hover:bg-slate-800`}
          disabled={disabled}
          type="button"
        >
          <SlidersHorizontal aria-hidden="true" className="size-6" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center" className="w-[320px]">
        <DropdownMenuLabel className="text-xs tracking-widest uppercase">
          {t('availableInputs')}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {deviceSelect.devices.map((device) => (
          <DropdownMenuCheckboxItem
            checked={device.deviceId === deviceSelect.activeDeviceId}
            className="text-xs"
            key={`device-${device.deviceId}`}
            onCheckedChange={() =>
              deviceSelect.setActiveMediaDevice(device.deviceId)
            }
          >
            {device.label}
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className="text-xs tracking-widest uppercase">
          {t('audioSettings')}
        </DropdownMenuLabel>
        <DropdownMenuCheckboxItem
          checked={isNoiseFilterEnabled}
          className="text-xs"
          disabled={isNoiseFilterPending}
          onCheckedChange={(checked) =>
            Promise.resolve(setNoiseFilterEnabled(checked)).catch((error) => {
              if (!isExpectedKrispNoiseFilterError(error)) {
                console.warn('Krisp noise filter could not be changed', error);
              }
            })
          }
        >
          {t('enhancedNoiseFilter')}
        </DropdownMenuCheckboxItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function RecordButton({
  recording,
  buttonClass = roundButton,
  disabled = false,
}: {
  recording: CallRecording;
  buttonClass?: string;
  disabled?: boolean;
}) {
  const t = useTranslations('call.inCall');
  if (recording.mode) {
    return (
      <button
        aria-label={t('stopRecording')}
        className={`${buttonClass} border border-red-500/60 bg-red-950/40 text-red-400 hover:bg-red-950/60`}
        disabled={disabled}
        onClick={recording.stop}
        type="button"
      >
        <Square aria-hidden="true" className="size-5 fill-current" />
      </button>
    );
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          aria-label={t('record')}
          className={`${buttonClass} border border-slate-700/70 bg-slate-800/60 text-slate-50 hover:bg-slate-800`}
          disabled={disabled}
          type="button"
        >
          <Disc aria-hidden="true" className="size-6" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="center">
        <DropdownMenuItem onSelect={() => recording.start('audio')}>
          <AudioLines aria-hidden="true" />
          {t('recordVoice')}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => recording.start('video')}>
          <Film aria-hidden="true" />
          {t('recordVideo')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function useMicrophoneInterrupted(track: Track | undefined) {
  const [interrupted, setInterrupted] = useState(false);

  useEffect(() => {
    let source: MediaStreamTrack | undefined;
    const update = () => {
      setInterrupted(
        !!source && (source.muted || source.readyState === 'ended'),
      );
    };
    const stopWatching = () => {
      source?.removeEventListener('ended', update);
      source?.removeEventListener('mute', update);
      source?.removeEventListener('unmute', update);
    };
    const watch = () => {
      stopWatching();
      // The processed track can stay live after the physical mic stops.
      source = track?.mediaStream?.getAudioTracks()[0];
      source?.addEventListener('ended', update);
      source?.addEventListener('mute', update);
      source?.addEventListener('unmute', update);
      update();
    };
    watch();
    track?.on(TrackEvent.Restarted, watch);
    return () => {
      track?.off(TrackEvent.Restarted, watch);
      stopWatching();
    };
  }, [track]);

  return interrupted;
}

export function InCallView({
  elapsed,
  preset,
  recording,
}: {
  /** Formatted call duration. */
  elapsed: string;
  preset: Preset;
  recording?: CallRecording;
}) {
  const t = useTranslations('call.inCall');
  const connectionState = useConnectionState();
  const { state: agentState } = useVoiceAssistant();
  const { isMicrophoneEnabled, localParticipant, microphoneTrack } =
    useLocalParticipant();
  const { disconnect } = useConnection();
  useAgentWatchdog();

  const [mutedByCaller, setMutedByCaller] = useState(false);
  const microphoneInterrupted = useMicrophoneInterrupted(
    microphoneTrack?.audioTrack,
  );
  const connected = connectionState === ConnectionState.Connected;
  const muted = connected && !isMicrophoneEnabled;
  let status = t('connecting');
  if (muted && mutedByCaller) status = t('muted');
  else if (connected && (microphoneInterrupted || (muted && microphoneTrack)))
    status = t('microphoneInterrupted');
  else if (connected && agentState === 'speaking') status = t('speaking');
  else if (connected && agentState === 'thinking') status = t('thinking');
  else if (connected && agentState === 'listening') status = t('listening');

  const toggleMicrophone = () => {
    const enable = !isMicrophoneEnabled;
    if (!enable) setMutedByCaller(true);
    localParticipant
      .setMicrophoneEnabled(enable)
      .then(() => {
        if (enable) setMutedByCaller(false);
      })
      .catch((error) => {
        setMutedByCaller(false);
        console.warn('Microphone toggle failed', error);
      });
  };

  return (
    <div
      className="flex min-h-[calc(100dvh-12rem)] flex-col items-center justify-center gap-4 px-4 py-12 text-center"
      data-testid="in-call-view"
    >
      <div className="rounded-full p-2.5 shadow-[0_0_0_10px_rgba(124,58,237,0.18),0_0_0_24px_rgba(124,58,237,0.08)]">
        <CharacterAvatar
          image={preset.image}
          name={preset.name}
          seed={preset.id}
          size="3xl"
        />
      </div>
      <h1 className="mt-[18px] text-[32px] leading-tight font-bold">
        {preset.name}
      </h1>
      <p aria-live="polite" className="text-base text-violet-300">
        {status}
      </p>
      <p className="text-[15px] text-slate-400 tabular-nums">{elapsed}</p>
      <div className="mt-4 flex gap-5">
        <button
          aria-label={muted ? t('unmute') : t('mute')}
          aria-pressed={muted}
          className={`${roundButton} border border-slate-700/70 bg-slate-800/60 text-slate-50 hover:bg-slate-800 disabled:opacity-50`}
          disabled={!connected}
          onClick={toggleMicrophone}
          type="button"
        >
          {muted ? (
            <MicOff aria-hidden="true" className="size-6" />
          ) : (
            <Mic aria-hidden="true" className="size-6" />
          )}
        </button>
        {recording && canRecordCalls() && (
          <RecordButton disabled={!connected} recording={recording} />
        )}
        <button
          aria-label={t('end')}
          className={`${roundButton} bg-red-600 text-white hover:bg-red-500`}
          onClick={disconnect}
          type="button"
        >
          <PhoneOff aria-hidden="true" className="size-6" />
        </button>
        <AudioSettingsMenu disabled={!connected} />
      </div>
    </div>
  );
}
