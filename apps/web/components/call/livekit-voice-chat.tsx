'use client';

import { RoomAudioRenderer, RoomContext } from '@livekit/components-react';
import {
  ERROR_ATTRIBUTE,
  MUTE_RPC,
  RUNTIME,
  RUNTIME_ATTRIBUTE,
  SEND_TURN_ACK_ATTRIBUTE,
  SEND_TURN_RPC,
  SEND_WITH_MIC_ATTRIBUTE,
} from '@sexyvoice/voice-chat';
import { PYTHON_CALL_RUNTIME } from '@sexyvoice/voice-chat/dispatch';
import {
  createLocalAudioTrack,
  type LocalAudioTrack,
  type RemoteParticipant,
  type Room,
  RoomEvent,
} from 'livekit-client';
import { Mic, MicOff, Phone, PhoneOff } from 'lucide-react';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { flushSync } from 'react-dom';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import type { Preset } from '@/data/presets';
import { useActiveCall } from '@/hooks/use-active-call';
import type { CallRecordingFiles } from '@/hooks/use-call-recording';
import { formatTime } from '@/hooks/use-call-timer';
import { reportAgentUnavailable } from '@/lib/call-agent-unavailable';
import {
  type CallAttemptHandle,
  callErrorReason,
  startCallAttempt,
} from '@/lib/call-attempt';
import { microphoneHelpKey } from '@/lib/call-microphone';
import {
  CALL_REFUSAL_MESSAGE,
  callRefusalReason,
  readCallRefusal,
} from '@/lib/call-refusal';
import { getCallerTime } from '@/lib/caller-time';
import { useRouter } from '@/lib/i18n/navigation';
import { trackCallCompleted } from '@/lib/posthog-browser';
import { MINIMUM_CREDITS_FOR_CALL } from '@/lib/supabase/constants';
import { CHAT_ROUTE, conversationCallHref } from '@/lib/voice-chat/protocol';
import { VoiceChatComposer } from './voice-chat-composer';
import {
  audioCaptureDefaults,
  createVoiceChatRoom,
  prepareCallFromCard,
  prepareVoiceChatCall,
  takeCallFromCard,
} from './voice-chat-room';
import {
  type VoiceChatCharacterPicker,
  VoiceChatThread,
} from './voice-chat-thread';
import {
  type VoiceChatMessage,
  VoiceChatTranscript,
  type VoiceChatTranscriptHandle,
} from './voice-chat-transcript';

const InworldCallView = dynamic(
  () => import('./inworld-call-view').then((module) => module.InworldCallView),
  { ssr: false },
);

interface LiveMessage extends VoiceChatMessage {
  final?: boolean;
  timestamp: number;
}
type State = 'idle' | 'connecting' | 'connected' | 'reconnecting';
const TYPING_MIC_PAUSE_MS = 2000;
const LIVE_MESSAGE_LIMIT = 100;

export function LiveKitVoiceChat({
  audioReferenceId,
  characterName,
  characters,
  startConversation,
  conversationId,
  chatThreadId,
  pythonCall,
}: VoiceChatCharacterPicker & {
  audioReferenceId?: string;
  conversationId?: string;
  chatThreadId?: string;
  pythonCall?: {
    language: string;
    openConversation: () => Promise<string | null>;
    preset: Preset;
    recordingEnabled?: boolean;
  };
}) {
  const router = useRouter();
  const t = useTranslations('voiceChat');
  const tCall = useTranslations('call');
  const callStatus = useTranslations('call.inCall');
  const isPythonCall = Boolean(pythonCall);
  const runtime = isPythonCall ? PYTHON_CALL_RUNTIME : RUNTIME;
  const [room, setRoom] = useState<Room | null>(null);
  const active = useRef<Room | null>(null);
  const activeAttempt = useRef<CallAttemptHandle | null>(null);
  const pendingMicrophone = useRef<LocalAudioTrack | null>(null);
  const releasePendingMicrophone = useCallback(() => {
    pendingMicrophone.current?.stop();
    pendingMicrophone.current = null;
  }, []);
  const thread = useRef(conversationId);
  const [state, setState] = useState<State>('idle');
  const linkedCall = useRef<{ roomName: string; startedAt: number } | null>(
    null,
  );
  const [endedCall, setEndedCall] = useState<{
    duration: string;
    roomName: string;
  }>();
  const [callingAgain, setCallingAgain] = useState(false);
  useActiveCall(state !== 'idle' || callingAgain);
  const [muted, setMuted] = useState(false);
  const mutedRef = useRef(false);
  const [changingMute, setChangingMute] = useState(false);
  const [typing, setTyping] = useState(false);
  const [manuallyMuted, setManuallyMuted] = useState(false);
  const [typingMute, setTypingMute] = useState<'idle' | 'opening' | 'editing'>(
    'idle',
  );
  const [agentState, setAgentState] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const thinking = agentState === 'thinking';
  const [draft, setDraft] = useState('');
  const [chatDraft, setChatDraft] = useState('');
  const [chatRevision, setChatRevision] = useState(0);
  const refreshChat = useCallback(
    () => setChatRevision((revision) => revision + 1),
    [],
  );
  const [sending, setSending] = useState(false);
  const unconfirmedTurns = useRef(new Set<string>());
  const confirmsTurns = useRef(false);
  const [sendWithMic, setSendWithMic] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [priorMessages, setPriorMessages] = useState<VoiceChatMessage[]>([]);
  const [messages, setMessages] = useState<LiveMessage[]>([]);
  const agent = useRef<string | null>(null);
  const deadline = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transcript = useRef<VoiceChatTranscriptHandle>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (deadline.current) clearTimeout(deadline.current);
      const current = active.current;
      active.current = null;
      releasePendingMicrophone();
      // A room that has not connected yet emits no disconnect to record.
      activeAttempt.current?.abandon('left');
      activeAttempt.current = null;
      current?.disconnect().catch(() => undefined);
    };
  }, [releasePendingMicrophone]);
  const appendMessage = (message: LiveMessage) =>
    setMessages((previous) => {
      const found = previous.find((item) => item.id === message.id);
      if (
        found?.final ||
        (found?.text === message.text && found?.final === message.final)
      )
        return previous;
      const next = found
        ? previous.map((item) =>
            item.id === message.id
              ? { ...item, text: message.text, final: message.final }
              : item,
          )
        : [...previous, message];
      return next
        .sort((a, b) => a.timestamp - b.timestamp)
        .slice(-LIVE_MESSAGE_LIMIT);
    });
  const confirmTurn = (id: string) => {
    if (!unconfirmedTurns.current.delete(id)) return;
    setMessages((previous) =>
      previous.map((message) =>
        message.id === id && message.deliveryFailed
          ? { ...message, deliveryFailed: false }
          : message,
      ),
    );
  };
  const rememberEndedCall = () => {
    const call = linkedCall.current;
    if (!call) return;
    linkedCall.current = null;
    trackCallCompleted();
    setEndedCall({
      duration: formatTime(Math.floor((Date.now() - call.startedAt) / 1000)),
      roomName: call.roomName,
    });
  };

  const stop = async () => {
    const current = active.current;
    active.current = null;
    // Failures report their reason first; otherwise the caller hung up.
    activeAttempt.current?.abandon('hangup');
    activeAttempt.current = null;
    releasePendingMicrophone();
    agent.current = null;
    if (deadline.current) clearTimeout(deadline.current);
    setAgentState('');
    rememberEndedCall();
    setState('idle');
    if (!pythonCall) setRoom(null);
    await current?.disconnect();
  };
  const start = async (
    history: VoiceChatMessage[] = [],
    prepared?: ReturnType<typeof takeCallFromCard>,
  ) => {
    if (active.current) {
      prepared?.discard();
      return;
    }
    const context = {
      characterId: pythonCall?.preset.id ?? null,
      model: pythonCall?.preset.sessionConfig.model ?? null,
      view: pythonCall ? 'chat' : 'voice-spike',
    } as const;
    const preflight =
      prepared ?? (pythonCall ? prepareVoiceChatCall(context) : undefined);
    setError(null);
    unconfirmedTurns.current.clear();
    setSending(false);
    setSendWithMic(false);
    if (pythonCall) setDraft('');
    setPriorMessages(history);
    setTyping(false);
    setManuallyMuted(false);
    setTypingMute('idle');
    setChangingMute(false);
    setAgentState('');
    setMessages([]);
    setState('connecting');
    const firefox = /Firefox\//.test(navigator.userAgent);
    const current = preflight?.room ?? createVoiceChatRoom();
    active.current = current;
    const attempt = preflight?.attempt ?? startCallAttempt(context);
    activeAttempt.current = attempt;
    attempt.watch(current);
    current.registerTextStreamHandler(
      'lk.transcription',
      async (reader, participant) => {
        const { id, timestamp, attributes } = reader.info;
        const caption = {
          id: `${participant.identity}:${attributes?.['lk.segment_id'] ?? id}`,
          timestamp,
          user: participant.identity === current.localParticipant.identity,
        };
        const finalSnapshot = attributes?.['lk.transcription_final'] === 'true';
        let text = '';
        try {
          for await (const chunk of reader) {
            if (active.current !== current) return;
            text += chunk;
            if (!finalSnapshot) appendMessage({ ...caption, text });
          }
          // The SDK merges trailer attributes into reader.info at EOF.
          if (
            text &&
            active.current === current &&
            (finalSnapshot ||
              reader.info.attributes?.['lk.transcription_final'] === 'true')
          ) {
            appendMessage({ ...caption, text, final: true });
          }
        } catch {
          // A stream can end mid-reply on hangup or connection loss.
        }
      },
    );
    setRoom(current);
    const failWithMessage = (message: string) => {
      if (active.current !== current) return;
      setError(message);
      stop().catch(() => undefined);
    };
    const fail = (key: 'connectError' | 'providerError' | 'workerMissing') => {
      // Fallback only: a more specific reason reported earlier wins.
      attempt.fail('connect_error');
      if (key === 'workerMissing' && active.current === current) {
        reportAgentUnavailable({
          roomName: current.name,
          view: pythonCall ? 'chat' : 'voice-spike',
        });
      }
      failWithMessage(
        pythonCall && key === 'workerMissing'
          ? tCall('agentUnavailable')
          : t(key),
      );
    };
    if (pythonCall) {
      current.localParticipant.registerRpcMethod('pg.error', ({ payload }) => {
        const { error } = JSON.parse(payload);
        attempt.fail(`agent_${error ?? 'error'}`);
        let message = t('connectError');
        if (error === 'active_call') message = tCall('activeCallError');
        if (error === 'insufficient_credits') {
          message = tCall('notEnoughCredits', {
            count: MINIMUM_CREDITS_FOR_CALL,
          });
        }
        setTimeout(() => failWithMessage(message), 0);
        return Promise.resolve('{"handled":true}');
      });
      current.localParticipant.registerRpcMethod('pg.toast', ({ payload }) => {
        const { title, description, variant } = JSON.parse(payload);
        if (variant === 'warning') toast.warning(title, { description });
        else if (variant === 'error') toast.error(title, { description });
        else toast.info(title, { description });
        return Promise.resolve('{"shown":true}');
      });
    }
    let accepting = false;
    let assignedThread: string | undefined;
    let mediaConnected = false;
    const checkAgent = async (participant: RemoteParticipant) => {
      if (
        active.current !== current ||
        !mediaConnected ||
        (accepting && agent.current !== participant.identity) ||
        participant.attributes[RUNTIME_ATTRIBUTE] !== runtime
      )
        return;
      const failure = participant.attributes[ERROR_ATTRIBUTE];
      if (failure) {
        attempt.fail(`agent_${failure}`);
        fail(failure === 'provider' ? 'providerError' : 'connectError');
        return;
      }
      const nextAgentState = participant.attributes['lk.agent.state'] ?? '';
      setAgentState(nextAgentState);
      confirmsTurns.current =
        participant.attributes[SEND_TURN_ACK_ATTRIBUTE] === '1';
      setSendWithMic(
        confirmsTurns.current &&
          participant.attributes[SEND_WITH_MIC_ATTRIBUTE] === '1',
      );
      if (accepting) return;
      accepting = true;
      agent.current = participant.identity;
      try {
        const reply = await current.localParticipant.performRpc({
          destinationIdentity: participant.identity,
          method: MUTE_RPC,
          payload: JSON.stringify({ muted: false }),
        });
        if (pythonCall && JSON.parse(reply).ok !== true)
          throw new Error('Microphone unavailable');
        if (active.current !== current) return;
        const microphone = pendingMicrophone.current;
        if (microphone) await current.localParticipant.publishTrack(microphone);
        else await current.localParticipant.setMicrophoneEnabled(true);
        if (active.current !== current) {
          await current.localParticipant.setMicrophoneEnabled(false);
          return;
        }
        pendingMicrophone.current = null;
        if (deadline.current) clearTimeout(deadline.current);
        mutedRef.current = false;
        setMuted(false);
        if (assignedThread) {
          thread.current = assignedThread;
          const here = new URL(window.location.href);
          here.searchParams.set('conversation', assignedThread);
          window.history.replaceState(null, '', here);
        }
        if (pythonCall) {
          linkedCall.current = {
            roomName: current.name,
            startedAt: Date.now(),
          };
        }
        setState('connected');
      } catch (error) {
        attempt.fail(callErrorReason(error));
        fail('connectError');
      }
    };
    current.on(
      RoomEvent.ParticipantAttributesChanged,
      (_attributes, participant) => {
        if (participant.identity === current.localParticipant.identity) return;
        checkAgent(participant as RemoteParticipant).catch(() =>
          fail('connectError'),
        );
      },
    );
    current.on(RoomEvent.ParticipantConnected, (participant) => {
      checkAgent(participant).catch(() => fail('connectError'));
    });
    current.on(RoomEvent.Reconnecting, () => {
      if (active.current === current) setState('reconnecting');
    });
    current.on(RoomEvent.Reconnected, () => {
      if (active.current !== current) return;
      if (!agent.current) return;
      current.localParticipant
        .performRpc({
          destinationIdentity: agent.current,
          method: MUTE_RPC,
          payload: JSON.stringify({ muted: mutedRef.current }),
        })
        .then(async (reply) => {
          if (pythonCall && JSON.parse(reply).ok !== true)
            throw new Error('Microphone unavailable');
          if (active.current !== current) return;
          setState('connected');
          if (!(pythonCall && unconfirmedTurns.current.size && thread.current))
            return;
          // A reconnect can lose the acknowledgment after the turn was saved.
          try {
            const response = await fetch(
              `${CHAT_ROUTE}?threadId=${encodeURIComponent(thread.current)}`,
              { cache: 'no-store' },
            );
            if (!response.ok) return;
            const history: { messages: { id: string }[] } =
              await response.json();
            if (active.current === current) {
              for (const { id } of history.messages) confirmTurn(id);
            }
          } catch {
            // The caller can still retry with the same turn ID.
          }
        })
        .catch(() => fail('connectError'));
    });
    if (pythonCall) {
      current.on(RoomEvent.ParticipantDisconnected, (participant) => {
        if (participant.identity !== agent.current) return;
        attempt.fail('agent_left');
        failWithMessage(t('ended'));
      });
    }
    current.on(RoomEvent.Disconnected, () => {
      if (active.current !== current) return;
      active.current = null;
      releasePendingMicrophone();
      agent.current = null;
      if (deadline.current) clearTimeout(deadline.current);
      if (mounted.current) {
        if (!pythonCall) setRoom(null);
        rememberEndedCall();
        setState('idle');
        setAgentState('');
        setError(t('ended'));
      }
    });
    deadline.current = setTimeout(() => {
      attempt.fail('timeout');
      fail(mediaConnected && !accepting ? 'workerMissing' : 'connectError');
    }, 60_000);
    try {
      // Unlock audio synchronously from the user's call gesture, before any fetch.
      const audioReady = preflight?.audioReady ?? current.startAudio();
      // Attach a handler immediately, including when the token request fails.
      audioReady.catch(() => undefined);
      if (preflight) {
        const microphone = await preflight.microphoneReady;
        if (typeof microphone === 'string') {
          failWithMessage(tCall(`microphone.${microphoneHelpKey(microphone)}`));
          return;
        }
        if (active.current !== current) {
          microphone.stop();
          return;
        }
        pendingMicrophone.current = microphone;
      }
      const response = pythonCall
        ? await fetch('/api/call-token', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              ...getCallerTime(),
              conversationId: thread.current,
              instructions: '',
              language: pythonCall.language,
              selectedPresetId: pythonCall.preset.id,
              sessionConfig: pythonCall.preset.sessionConfig,
            }),
          })
        : await fetch('/api/voice-chat/call-token', {
            method: 'POST',
            ...((audioReferenceId || thread.current) && {
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                audioReferenceId,
                conversationId: thread.current,
              }),
            }),
          });
      if (!response.ok) {
        const refusal = pythonCall ? await readCallRefusal(response) : null;
        attempt.fail(callRefusalReason(response.status, refusal));
        if (refusal) {
          failWithMessage(
            tCall(CALL_REFUSAL_MESSAGE[refusal], {
              count: MINIMUM_CREDITS_FOR_CALL,
            }),
          );
          return;
        }
        throw new Error('Token unavailable');
      }
      const token = await response.json();
      if (token.runtime !== runtime || !token.accessToken || !token.url) {
        attempt.fail('invalid_token');
        throw new Error('Invalid runtime');
      }
      attempt.mark('token', { room: token.roomName });
      if (active.current !== current) return;
      assignedThread = token.conversationId;
      await audioReady;
      if (active.current !== current) return;
      if (firefox && !preflight) {
        // Before capture permission, Firefox can restrict ICE to the Tailnet interface.
        const microphone = await createLocalAudioTrack(audioCaptureDefaults);
        if (active.current !== current) {
          microphone.stop();
          return;
        }
        pendingMicrophone.current = microphone;
        attempt.mark('micReady');
      }
      // A shared ICE transport avoids Firefox startup failures with this SDK's media layout.
      await current.connect(
        token.url,
        token.accessToken,
        firefox ? { rtcConfig: { bundlePolicy: 'max-bundle' } } : undefined,
      );
      mediaConnected = true;
      if (active.current !== current) {
        await current.disconnect();
        return;
      }
      for (const participant of current.remoteParticipants.values())
        await checkAgent(participant);
    } catch (error) {
      attempt.fail(callErrorReason(error));
      fail('connectError');
    }
  };
  const startFromCard = useEffectEvent((id: string) => {
    const prepared = takeCallFromCard(id);
    if (prepared) start([], prepared).catch(() => undefined);
  });
  const linkedConversationId = pythonCall ? conversationId : undefined;
  useEffect(() => {
    if (!linkedConversationId) return;
    // Defer consumption so React's Strict Mode setup/cleanup leaves one attempt.
    const timer = setTimeout(() => startFromCard(linkedConversationId), 0);
    return () => clearTimeout(timer);
  }, [linkedConversationId]);

  const setMicrophoneMuted = async (
    next: boolean,
    shouldKeepMuted?: () => boolean,
  ) => {
    const current = active.current;
    const destinationIdentity = agent.current;
    if (!(current && destinationIdentity) || changingMute) return false;
    if (next === mutedRef.current) return true;
    const confirmMute = async (target: boolean) => {
      const reply = await current.localParticipant.performRpc({
        destinationIdentity,
        method: MUTE_RPC,
        payload: JSON.stringify({ muted: target }),
      });
      if (pythonCall && JSON.parse(reply).ok !== true)
        throw new Error('Microphone unavailable');
    };
    setChangingMute(true);
    try {
      if (next) await current.localParticipant.setMicrophoneEnabled(false);
      if (active.current !== current) return false;
      await confirmMute(next);
      if (active.current !== current) return false;
      if (!next && shouldKeepMuted?.()) {
        // A new edit arrived while the worker was acknowledging the unmute.
        await confirmMute(true);
        return false;
      }
      if (!next) {
        await current.localParticipant.setMicrophoneEnabled(true);
        if (active.current !== current) {
          await current.localParticipant.setMicrophoneEnabled(false);
          return false;
        }
      }
      if (active.current === current) {
        mutedRef.current = next;
        setMuted(next);
      }
      return true;
    } catch {
      if (active.current === current) {
        setError(t('connectError'));
        await stop();
      }
      return false;
    } finally {
      if (active.current === current) setChangingMute(false);
    }
  };

  const hasDraft = Boolean(draft.trim());
  const editing = state !== 'idle' && typingMute === 'editing';
  // biome-ignore lint/correctness/useExhaustiveDependencies: Every draft change restarts the mic delay.
  useEffect(() => {
    if (!editing) return;
    const timeout = setTimeout(
      () => setTypingMute('idle'),
      TYPING_MIC_PAUSE_MS,
    );
    return () => clearTimeout(timeout);
  }, [draft, editing]);

  const requestedMute = manuallyMuted || typingMute === 'opening' || editing;
  const shouldKeepMuted = useEffectEvent(() => requestedMute);
  const applyRequestedMute = useEffectEvent((next: boolean) => {
    setMicrophoneMuted(next, () => shouldKeepMuted()).catch(() => undefined);
  });
  useEffect(() => {
    if (
      !isPythonCall ||
      state !== 'connected' ||
      changingMute ||
      muted === requestedMute
    )
      return;
    applyRequestedMute(requestedMute);
  }, [isPythonCall, changingMute, muted, requestedMute, state]);

  const returnToVoice = () => {
    input.current?.blur();
    setTypingMute('idle');
    setTyping(false);
  };

  const sendDisabled =
    state !== 'connected' ||
    sending ||
    Boolean(pythonCall && !sendWithMic && (changingMute || !muted));
  const send = async (retryId?: string) => {
    const retry = retryId && messages.find(({ id }) => id === retryId);
    if (retryId && !(retry && unconfirmedTurns.current.has(retryId))) return;
    const text = retry ? retry.text : draft.trim();
    const current = active.current;
    const destinationIdentity = agent.current;
    if (!(text && current && destinationIdentity) || sendDisabled) return;
    setSending(true);
    setError(null);
    transcript.current?.scrollToLatest();
    let turn: LiveMessage | undefined;
    try {
      if (pythonCall && confirmsTurns.current) {
        const prefix = `${linkedCall.current?.roomName ?? current.name}:typed:`;
        turn = retry || {
          id: `${prefix}${crypto.randomUUID()}`,
          text,
          user: true,
          timestamp: Date.now(),
        };
        if (!retry) {
          const pending = unconfirmedTurns.current;
          pending.add(turn.id);
          if (pending.size > LIVE_MESSAGE_LIMIT) {
            const oldest = pending.values().next().value;
            if (oldest) pending.delete(oldest);
          }
          appendMessage(turn);
          setDraft('');
        }
        const reply = await current.localParticipant.performRpc({
          destinationIdentity,
          method: SEND_TURN_RPC,
          payload: JSON.stringify({ id: turn.id.slice(prefix.length), text }),
        });
        if (JSON.parse(reply).ok !== true) throw new Error('Turn rejected');
        if (active.current === current) confirmTurn(turn.id);
        return;
      }
      const sent = await current.localParticipant.sendText(text, {
        topic: 'lk.chat',
        ...(pythonCall && { destinationIdentities: [destinationIdentity] }),
      });
      if (active.current !== current) return;
      appendMessage({
        id: sent.id,
        text,
        user: true,
        timestamp: sent.timestamp,
      });
      setDraft((value) => (value.trim() === text ? '' : value));
    } catch {
      if (active.current !== current) return;
      if (!turn) {
        setError(t('sendError'));
      } else if (unconfirmedTurns.current.has(turn.id)) {
        const failedId = turn.id;
        setMessages((previous) =>
          previous.map((message) =>
            message.id === failedId
              ? { ...message, deliveryFailed: true }
              : message,
          ),
        );
      }
    } finally {
      if (active.current === current) setSending(false);
    }
  };
  const callAgain = async () => {
    if (!pythonCall || callingAgain) return;
    setCallingAgain(true);
    setError(null);
    let prepared: ReturnType<typeof prepareCallFromCard> | undefined;
    try {
      prepared = prepareCallFromCard({
        characterId: pythonCall.preset.id,
        model: pythonCall.preset.sessionConfig.model,
        view: 'chat',
      });
      const microphone = await prepared.microphoneReady;
      if (!mounted.current || typeof microphone === 'string') {
        prepared.discard();
        if (mounted.current && typeof microphone === 'string') {
          setError(tCall(`microphone.${microphoneHelpKey(microphone)}`));
          setCallingAgain(false);
        }
        return;
      }
      const id = await pythonCall.openConversation();
      if (!id) throw new Error('Conversation unavailable');
      if (!mounted.current) {
        prepared.discard();
        return;
      }
      prepared.handOff(id);
      router.push(conversationCallHref(id, pythonCall.recordingEnabled));
    } catch {
      prepared?.attempt.fail('conversation_unavailable');
      prepared?.discard();
      if (mounted.current) {
        setError(t('chatError'));
        setCallingAgain(false);
      }
    }
  };
  const idleChat = (recording?: CallRecordingFiles) =>
    chatThreadId && (
      <VoiceChatThread
        characterName={characterName}
        characters={characters}
        draft={chatDraft}
        error={endedCall && error === t('ended') ? null : error}
        key={chatRevision}
        linked={
          pythonCall && {
            callingAgain,
            endedCall,
            onCallAgain: callAgain,
            onContinueChat: () => {
              setEndedCall(undefined);
              setError(null);
            },
            preset: pythonCall.preset,
            recording,
          }
        }
        onDraft={setChatDraft}
        onRefresh={refreshChat}
        onRememberThread={(id) => {
          thread.current = id;
        }}
        onStartCall={start}
        startConversation={startConversation}
        threadId={thread.current ?? chatThreadId}
      />
    );
  if (pythonCall && room) {
    const ready = state === 'connected';
    const readyStatus = callStatus(
      agentState === 'speaking' ? 'speaking' : 'listening',
    );
    const status =
      state === 'connecting' || state === 'reconnecting'
        ? t(state)
        : readyStatus;
    return (
      <RoomContext.Provider value={room}>
        <InworldCallView
          active={state !== 'idle'}
          changingMute={changingMute}
          draft={draft}
          error={error}
          inputRef={input}
          messages={[...priorMessages, ...messages]}
          muted={muted}
          onDraft={(value) => {
            setDraft(value);
            if (sendWithMic) {
              setTypingMute((mode) =>
                value.trim() || mode !== 'idle' ? 'editing' : 'idle',
              );
            }
          }}
          onHangUp={() => stop().catch(() => undefined)}
          onRetrySend={(id) => send(id).catch(() => undefined)}
          onReturnToVoice={returnToVoice}
          onSend={() => send().catch(() => undefined)}
          onToggleMute={() => {
            setManuallyMuted(!muted);
            setTypingMute('idle');
          }}
          onType={() => {
            setTypingMute(sendWithMic && hasDraft ? 'editing' : 'opening');
            // iOS needs the focus call inside the user's tap.
            flushSync(() => setTyping(true));
            input.current?.focus({ preventScroll: true });
          }}
          preset={pythonCall.preset}
          ready={ready}
          recordingEnabled={pythonCall.recordingEnabled}
          renderIdle={idleChat}
          sendDisabled={sendDisabled}
          sendWithMic={sendWithMic}
          status={status}
          thinking={thinking}
          transcriptRef={transcript}
          typing={typing}
        />
      </RoomContext.Provider>
    );
  }
  if (state === 'idle' && chatThreadId) return idleChat();
  return (
    <section className="mx-auto flex h-[calc(100dvh-10rem)] min-h-96 w-full max-w-2xl flex-col gap-4">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {characterName ?? t('title')}
          </h1>
          <p className="text-muted-foreground text-sm">{t(state)}</p>
        </div>
        <div className="flex gap-2">
          {state === 'connected' && (
            <Button
              aria-label={t(muted ? 'unmute' : 'mute')}
              disabled={changingMute}
              onClick={() => {
                setMicrophoneMuted(!muted).catch(() => undefined);
              }}
              size="icon"
              variant="outline"
            >
              {muted ? <MicOff /> : <Mic />}
            </Button>
          )}
          <Button
            aria-label={t(state === 'idle' ? 'call' : 'hangup')}
            onClick={() => {
              (state === 'idle' ? start() : stop()).catch(() => undefined);
            }}
            size="icon"
            variant={state === 'idle' ? 'default' : 'destructive'}
          >
            {state === 'idle' ? <Phone /> : <PhoneOff />}
          </Button>
        </div>
      </header>
      <p className="text-muted-foreground text-sm">{t('notice')}</p>
      {error && (
        <p className="text-destructive text-sm" role="alert">
          {error}
        </p>
      )}
      <VoiceChatTranscript
        messages={[...priorMessages, ...messages]}
        ref={transcript}
        status={thinking ? t('thinking') : undefined}
      />
      <VoiceChatComposer
        draft={draft}
        onDraft={setDraft}
        onSend={() => send().catch(() => undefined)}
        placeholder={t('placeholder')}
        sendDisabled={sendDisabled}
      />
      {room && (
        <RoomContext.Provider value={room}>
          <RoomAudioRenderer />
        </RoomContext.Provider>
      )}
    </section>
  );
}
