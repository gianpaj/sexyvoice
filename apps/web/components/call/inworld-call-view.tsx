'use client';

import {
  RoomAudioRenderer,
  useConnectionState,
} from '@livekit/components-react';
import {
  Keyboard,
  MessageSquare,
  MessageSquareX,
  Mic,
  MicOff,
  Phone,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { ReactNode, Ref } from 'react';

import { Button } from '@/components/ui/button';
import { SidebarTrigger } from '@/components/ui/sidebar';
import type { Preset } from '@/data/presets';
import {
  type CallRecordingFiles,
  canRecordCalls,
  useCallRecording,
} from '@/hooks/use-call-recording';
import { useCallTimer } from '@/hooks/use-call-timer';
import { cn } from '@/lib/utils';
import { CharacterAvatar } from './character-avatar';
import { AudioSettingsMenu, RecordButton } from './in-call-view';
import { InworldCallFrame } from './inworld-call-frame';
import { VoiceChatComposer } from './voice-chat-composer';
import {
  type VoiceChatMessage,
  VoiceChatTranscript,
  type VoiceChatTranscriptHandle,
} from './voice-chat-transcript';

interface InworldCallViewProps {
  active: boolean;
  changingMute: boolean;
  draft: string;
  error: string | null;
  inputRef: Ref<HTMLTextAreaElement>;
  messages: VoiceChatMessage[];
  muted: boolean;
  onDraft: (value: string) => void;
  onHangUp: () => void;
  onRetrySend: (id: string) => void;
  onReturnToVoice: () => void;
  onSend: () => void;
  onToggleMute: () => void;
  onType: () => void;
  preset: Preset;
  ready: boolean;
  recordingEnabled?: boolean;
  renderIdle: (recording: CallRecordingFiles) => ReactNode;
  sendDisabled: boolean;
  sendWithMic: boolean;
  status: string;
  thinking: boolean;
  transcriptRef: Ref<VoiceChatTranscriptHandle>;
  typing: boolean;
}

const round =
  'flex size-[clamp(44px,15vw,58px)] shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-violet-400 disabled:opacity-50';
const control = `${round} border border-[#242c52] bg-[#161d3b] text-slate-100 hover:bg-[#242c52]`;
const headerControl =
  'size-11 shrink-0 rounded-full border border-[#c3b6ff]/30 bg-[#c3b6ff]/10 text-[#c3b6ff] hover:bg-[#c3b6ff]/20 hover:text-[#c3b6ff] [&_svg]:size-5';

export function InworldCallView({
  active,
  preset,
  ready,
  recordingEnabled,
  renderIdle,
  status,
  error,
  muted,
  changingMute,
  typing,
  draft,
  sendDisabled,
  sendWithMic,
  messages,
  thinking,
  inputRef,
  transcriptRef,
  onHangUp,
  onToggleMute,
  onType,
  onReturnToVoice,
  onRetrySend,
  onDraft,
  onSend,
}: InworldCallViewProps) {
  const t = useTranslations('voiceChat');
  const call = useTranslations('call.inCall');
  const { formattedTime } = useCallTimer(useConnectionState());
  const recording = useCallRecording(preset, active);
  if (!active) return renderIdle(recording.files);

  const disabled = !ready || changingMute;
  const unmutedStatus = sendWithMic ? 'micOn' : 'muteToType';
  const elapsed = (
    <time className="text-sm text-slate-400 tabular-nums">{formattedTime}</time>
  );

  return (
    <InworldCallFrame
      className={
        typing ? 'max-lg:pb-3' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]'
      }
      testId="inworld-call-view"
    >
      <header
        className={cn(
          'flex shrink-0 items-center justify-end gap-2 px-4 max-lg:border-b max-lg:py-2',
          typing
            ? 'border-b border-[#3c3270] text-[#c3b6ff] lg:bg-[#1b1636]'
            : 'max-lg:border-transparent',
        )}
        data-inworld-call-header
      >
        <SidebarTrigger
          className={cn(headerControl, 'lg:hidden', !typing && 'mr-auto')}
          type="button"
        />
        {typing ? (
          <span
            className="mr-auto inline-flex min-w-0 items-center gap-2 text-xs"
            role="status"
          >
            {muted ? (
              <MicOff aria-hidden="true" className="size-4 shrink-0" />
            ) : (
              <Mic aria-hidden="true" className="size-4 shrink-0" />
            )}
            {t(muted ? 'micOffWhileTyping' : unmutedStatus)}
          </span>
        ) : (
          elapsed
        )}
        <Button
          aria-label={t(typing ? 'closeChat' : 'switchToChat')}
          className={headerControl}
          disabled={disabled}
          onClick={typing ? onReturnToVoice : onType}
          size="icon"
          type="button"
          variant="ghost"
        >
          {typing ? (
            <MessageSquareX aria-hidden="true" />
          ) : (
            <MessageSquare aria-hidden="true" />
          )}
        </Button>
        <Button
          aria-label={call('end')}
          className="size-11 shrink-0 rounded-full bg-rose-500/10 text-rose-400 hover:bg-rose-500/20 hover:text-rose-300 [&_svg]:size-5"
          onClick={onHangUp}
          size="icon"
          type="button"
          variant="ghost"
        >
          <Phone aria-hidden="true" className="rotate-[135deg]" />
        </Button>
      </header>
      {typing ? (
        <div className="flex shrink-0 items-center gap-3 p-4 lg:px-5">
          <CharacterAvatar
            image={preset.image}
            name={preset.name}
            seed={preset.id}
            size="md"
          />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-lg font-bold">{preset.name}</h1>
            {ready ? (
              elapsed
            ) : (
              <p aria-live="polite" className="text-sm text-[#b9aeff]">
                {status}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 text-center">
          <CharacterAvatar
            className="shadow-[0_0_0_7px_#10174a,0_0_0_11px_#1a2160]"
            image={preset.image}
            name={preset.name}
            seed={preset.id}
            size="3xl"
          />
          <h1 className="text-3xl font-bold">{preset.name}</h1>
          <p aria-live="polite" className="text-sm text-[#b9aeff]">
            {ready && thinking ? t('thinking') : status}
          </p>
        </div>
      )}
      {error && (
        <p className="px-4 py-2 text-sm text-red-300" role="alert">
          {error}
        </p>
      )}
      {typing ? (
        <>
          <VoiceChatTranscript
            inCall
            messages={messages}
            onRetrySend={onRetrySend}
            ref={transcriptRef}
            retryDisabled={sendDisabled}
            status={thinking ? t('thinking') : undefined}
          />
          <VoiceChatComposer
            draft={draft}
            inCall
            inputRef={inputRef}
            microphone={{ disabled, muted, onToggle: onToggleMute }}
            onDraft={onDraft}
            onSend={onSend}
            placeholder={t('placeholder')}
            sendDisabled={sendDisabled}
          />
        </>
      ) : (
        <div className="flex shrink-0 items-center justify-center gap-1.5 px-3 py-3 min-[360px]:gap-2 sm:gap-3 sm:px-5">
          <button
            aria-label={t(muted ? 'unmute' : 'mute')}
            aria-pressed={muted}
            className={control}
            disabled={disabled}
            onClick={onToggleMute}
            type="button"
          >
            {muted ? <MicOff aria-hidden="true" /> : <Mic aria-hidden="true" />}
          </button>
          <button
            aria-label={t('typeInstead')}
            className={`${control} border-[#6f62c9] bg-[#221e52] text-[#c3b6ff]`}
            disabled={disabled}
            onClick={onType}
            type="button"
          >
            <Keyboard aria-hidden="true" />
          </button>
          {recordingEnabled && canRecordCalls() && (
            <RecordButton
              buttonClass={round}
              disabled={!ready}
              recording={recording}
            />
          )}
          <AudioSettingsMenu buttonClass={round} disabled={!ready} />
        </div>
      )}
      <RoomAudioRenderer />
    </InworldCallFrame>
  );
}
