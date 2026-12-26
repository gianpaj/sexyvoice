'use client';

import { useConnectionState } from '@livekit/components-react';
import { ConnectionState } from 'livekit-client';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import {
  type ReactNode,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import { defaultSessionConfig } from '@/data/default-config';
import type { CustomCallDraft, PlaygroundState } from '@/data/playground-state';
import type { Preset } from '@/data/presets';
import type { DBVoice } from '@/data/voices';
import { useActiveCall } from '@/hooks/use-active-call';
import { useCallRecording } from '@/hooks/use-call-recording';
import { useCallTimer } from '@/hooks/use-call-timer';
import { useConnection } from '@/hooks/use-connection';
import { useDeferredCharacterDelete } from '@/hooks/use-deferred-character-delete';
import { usePlaygroundState } from '@/hooks/use-playground-state';
import {
  SamplePlayerProvider,
  useSamplePlayer,
} from '@/hooks/use-sample-player';
import type { MicrophoneError } from '@/lib/call-microphone';
import { type CallBlock, isCallBlock } from '@/lib/call-refusal';
import {
  callReadiness,
  canChat,
  type SavedCallVoice,
  withCallVoice,
} from '@/lib/call-voices';
import { MAX_CUSTOM_CHARACTERS } from '@/lib/characters';
import { useRouter } from '@/lib/i18n/navigation';
import { trackCallCompleted } from '@/lib/posthog-browser';
import { conversationCallHref } from '@/lib/voice-chat/protocol';
import { CallEndedView } from './call-ended-view';
import { CallPanel } from './call-panel';
import { CharacterCreator, type CreatorIntent } from './character-creator';
import { CharacterPicker } from './character-picker';
import { DeleteSavedVoiceDialog } from './delete-saved-voice-dialog';
import { prepareCallFromCard } from './voice-chat-room';

// Krisp touches browser-only APIs when it loads.
const InCallView = dynamic(
  () => import('./in-call-view').then((mod) => mod.InCallView),
  { loading: () => <div className="min-h-[calc(100dvh-12rem)]" />, ssr: false },
);

interface CallExperienceProps {
  /** Why the account cannot start a call, read on the server. */
  callBlock: CallBlock | null;
  callVoices: DBVoice[];
  /** Notices and FAQ shown under the character picker. */
  children?: ReactNode;
  /** Marks the page as rendering E2E fixtures for Playwright. */
  e2eFixtures?: boolean;
  isPaidUser: boolean;
  /** Credits summary shown above the picker on small screens. */
  mobileCredits?: ReactNode;
  openConversation?: (selection: {
    characterId: string;
    language: PlaygroundState['language'];
    scene: string | null;
  }) => Promise<string | null>;
  recordingEnabled?: boolean;
  /**
   * Set when the Clone page links back with `?custom=1&voice=<id>`: open the
   * creator with that saved voice. The page reads the query on the server
   * because `PlaygroundStateProvider` rewrites the URL before LiveKitRoom
   * mounts this component.
   */
  returnFromClone?: { voiceId: string | null } | null;
  savedVoices: SavedCallVoice[];
}

export function CallExperience(props: CallExperienceProps) {
  return (
    <SamplePlayerProvider>
      <CallExperienceScreens {...props} />
    </SamplePlayerProvider>
  );
}

type View = { name: 'picker' } | { name: 'creator'; intent: CreatorIntent };

/** A new character with the voice the Clone page just saved, if found. */
function returnedCloneDraft(
  voice: SavedCallVoice | undefined,
): CustomCallDraft {
  const sessionConfig = { ...defaultSessionConfig };
  return {
    description: '',
    instructions: '',
    name: '',
    sessionConfig: voice
      ? withCallVoice(sessionConfig, {
          name: voice.name,
          savedId: voice.id,
          provider: voice.provider,
        })
      : sessionConfig,
  };
}

function CallExperienceScreens({
  callBlock: initialCallBlock,
  callVoices,
  openConversation,
  children,
  e2eFixtures,
  isPaidUser,
  mobileCredits,
  recordingEnabled,
  returnFromClone,
  savedVoices: initialSavedVoices,
}: CallExperienceProps) {
  const t = useTranslations('call');
  const chat = useTranslations('voiceChat');
  const router = useRouter();
  const { pgState, dispatch, helpers, selectPreset } = usePlaygroundState();
  const { connect, microphoneStatus, reportMicrophoneError, shouldConnect } =
    useConnection();
  const connectionState = useConnectionState();
  const { formattedTime } = useCallTimer(connectionState);
  const player = useSamplePlayer();
  const { flush: flushDeletes, remove } = useDeferredCharacterDelete();

  const [view, setView] = useState<View>({ name: 'picker' });
  const [panelOpen, setPanelOpen] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [callPresetId, setCallPresetId] = useState<string | null>(null);
  const [ended, setEnded] = useState<{
    duration: string;
    presetId: string;
  } | null>(null);
  const [connecting, setConnecting] = useState(false);
  const linkedDial = useRef<ReturnType<typeof prepareCallFromCard> | null>(
    null,
  );
  useEffect(
    () => () => {
      linkedDial.current?.discard();
      linkedDial.current = null;
    },
    [],
  );
  const [microphoneError, setMicrophoneError] =
    useState<MicrophoneError | null>(null);
  // A refused token request reports a block the page load missed. The server
  // value wins again once the page refreshes on return to the tab, which
  // catches credits bought in another tab.
  const [refusedBlock, setRefusedBlock] = useState<CallBlock | null>(null);
  const callBlock = refusedBlock ?? initialCallBlock;
  useEffect(() => {
    if (!callBlock) return;
    const recheck = () => {
      if (document.visibilityState !== 'visible') return;
      setRefusedBlock(null);
      router.refresh();
    };
    document.addEventListener('visibilitychange', recheck);
    return () => document.removeEventListener('visibilitychange', recheck);
  }, [callBlock, router]);
  const [savedVoices, setSavedVoices] = useState(initialSavedVoices);
  const [voiceToDeleteId, setVoiceToDeleteId] = useState<string | null>(null);
  const voiceToDelete =
    savedVoices.find(({ id }) => id === voiceToDeleteId) ?? null;

  const allPresets = helpers.getAllPresets(pgState);
  const findPreset = (id: string | null) =>
    allPresets.find((preset) => preset.id === id);
  const chats = (id: string) => {
    const preset = findPreset(id);
    return Boolean(openConversation && preset && canChat(preset, savedVoices));
  };
  const canCreate =
    isPaidUser && pgState.customCharacters.length < MAX_CUSTOM_CHARACTERS;

  // A call shows from a successful token request until LiveKit disconnects.
  // The last connected duration outlives the timer, which resets to zero.
  const inCall =
    callPresetId !== null &&
    (shouldConnect || connectionState !== ConnectionState.Disconnected);
  useActiveCall(connecting || inCall);
  const recording = useCallRecording(findPreset(callPresetId), inCall);
  const lastDuration = useRef('');
  const reachedConnected = useRef(false);
  useEffect(() => {
    if (connectionState === ConnectionState.Connected) {
      reachedConnected.current = true;
      lastDuration.current = formattedTime;
    }
  }, [connectionState, formattedTime]);
  // RoomWrapper clears `shouldConnect` when LiveKit drops or fails the room.
  useEffect(() => {
    if (inCall || callPresetId === null) return;
    if (reachedConnected.current) {
      trackCallCompleted();
      setEnded({ duration: lastDuration.current, presetId: callPresetId });
    }
    reachedConnected.current = false;
    setCallPresetId(null);
  }, [inCall, callPresetId]);

  const showView = (next: View) => {
    player.stop();
    setPanelOpen(false);
    setEnded(null);
    setView(next);
    window.scrollTo({ top: 0 });
  };

  const openCreator = (intent: CreatorIntent) => {
    if (intent.kind !== 'edit') flushDeletes();
    showView({ intent, name: 'creator' });
  };

  const openPanel = (presetId: string) => {
    selectPreset(presetId);
    setHighlightId(null);
    setPanelOpen(true);
  };

  // Links to a character open its panel; a return from Clone reopens the
  // creator with the draft and the new voice.
  // biome-ignore lint/correctness/useExhaustiveDependencies: initial URL only
  useEffect(() => {
    if (returnFromClone && canCreate) {
      const voice = savedVoices.find(
        ({ id }) => id === returnFromClone.voiceId,
      );
      setView({
        intent: { draft: returnedCloneDraft(voice), kind: 'create' },
        name: 'creator',
      });
      return;
    }
    const presetId = helpers.getPresetIdFromUrlParams(window.location.search);
    if (findPreset(presetId)) setPanelOpen(true);
  }, []);

  // Both dialing paths explain a capture failure in the panel.
  const showMicrophoneError = (error: MicrophoneError) => {
    reportMicrophoneError(error);
    setMicrophoneError(error);
    setEnded(null);
    setPanelOpen(true);
  };

  const dialLinkedConversation = async (presetId: string) => {
    if (connecting || linkedDial.current || !openConversation) return;
    if (callBlock) {
      setPanelOpen(true);
      return;
    }
    setConnecting(true);
    setMicrophoneError(null);
    player.stop();
    const prepared = prepareCallFromCard({
      characterId: presetId,
      model: findPreset(presetId)?.sessionConfig.model ?? null,
      view: 'chat',
    });
    linkedDial.current = prepared;
    try {
      const microphone = await prepared.microphoneReady;
      if (linkedDial.current !== prepared) return;
      if (typeof microphone === 'string') {
        showMicrophoneError(microphone);
        return;
      }
      const id = await openConversation({
        characterId: presetId,
        language: pgState.language,
        scene: pgState.sceneInstructions ?? null,
      });
      if (linkedDial.current !== prepared) return;
      if (!id) throw new Error('Conversation unavailable');
      prepared.handOff(id);
      linkedDial.current = null;
      router.push(conversationCallHref(id, recordingEnabled));
    } catch {
      if (linkedDial.current === prepared) {
        prepared.attempt.fail('conversation_unavailable');
        toast.error(chat('chatError'));
      }
    } finally {
      if (linkedDial.current === prepared) {
        linkedDial.current = null;
        prepared.discard();
        setConnecting(false);
      }
    }
  };

  const startCall = async () => {
    if (connecting || shouldConnect) return;
    const presetId = pgState.selectedPresetId;
    if (presetId && chats(presetId)) {
      await dialLinkedConversation(presetId);
      return;
    }
    // The panel explains the block, so the browser never asks for the mic.
    if (callBlock) {
      setEnded(null);
      setPanelOpen(true);
      return;
    }
    player.stop();
    setConnecting(true);
    setMicrophoneError(null);
    try {
      const error = await connect();
      if (error) {
        if (isCallBlock(error)) {
          setRefusedBlock(error);
          setEnded(null);
          setPanelOpen(true);
        } else {
          showMicrophoneError(error);
        }
        return;
      }
      setCallPresetId(presetId);
      setEnded(null);
      setPanelOpen(false);
    } catch (error) {
      console.error('Connection failed:', error);
    } finally {
      setConnecting(false);
    }
  };

  // `connect` reads the selected character from state, so a Call outside the
  // panel selects it first and starts once that render has happened.
  const [pendingCallId, setPendingCallId] = useState<string | null>(null);
  const callCharacter = (presetId: string) => {
    if (connecting || pendingCallId) return;
    selectPreset(presetId);
    if (chats(presetId)) {
      dialLinkedConversation(presetId).catch(() => undefined);
      return;
    }
    setPendingCallId(presetId);
  };
  const startPendingCall = useEffectEvent(() => {
    const preset = findPreset(pendingCallId);
    setPendingCallId(null);
    if (!preset) return;
    // The panel explains what is missing and how to fix it.
    if (!callReadiness(preset, pgState.instructions, savedVoices).canCall) {
      setPanelOpen(true);
      return;
    }
    startCall().catch(() => undefined);
  });
  useEffect(() => {
    if (pendingCallId && pgState.selectedPresetId === pendingCallId) {
      startPendingCall();
    }
  }, [pendingCallId, pgState.selectedPresetId]);

  const handleSaved = (preset: Preset, updated: boolean) => {
    dispatch({ payload: preset, type: 'SAVE_CUSTOM_CHARACTER' });
    selectPreset(preset.id);
    showView({ name: 'picker' });
    setHighlightId(preset.id);
    setPanelOpen(true);
    toast.success(
      t(updated ? 'creator.updated' : 'creator.saved', { name: preset.name }),
    );
  };

  const handleDelete = (preset: Preset) => {
    remove(preset);
    if (view.name !== 'picker') showView({ name: 'picker' });
    setPanelOpen(false);
  };

  const callPreset = findPreset(callPresetId);
  const endedPreset = ended ? findPreset(ended.presetId) : undefined;

  let screen: ReactNode;
  if (inCall && callPreset) {
    screen = (
      <InCallView
        elapsed={formattedTime}
        preset={callPreset}
        recording={recordingEnabled ? recording : undefined}
      />
    );
  } else if (ended && endedPreset) {
    screen = (
      <CallEndedView
        connecting={connecting}
        duration={ended.duration}
        onBack={() => setEnded(null)}
        onCallAgain={startCall}
        onEdit={() => openCreator({ kind: 'edit', presetId: endedPreset.id })}
        onRemix={
          canCreate
            ? () => openCreator({ kind: 'remix', presetId: endedPreset.id })
            : undefined
        }
        preset={endedPreset}
        recording={recording.files}
      />
    );
  } else if (view.name === 'creator') {
    screen = (
      <CharacterCreator
        callVoices={callVoices}
        intent={view.intent}
        onCall={(presetId) => {
          showView({ name: 'picker' });
          callCharacter(presetId);
        }}
        onCancel={() => showView({ name: 'picker' })}
        onDelete={handleDelete}
        onDeleteVoice={(id) => {
          player.stop();
          setVoiceToDeleteId(id);
        }}
        onSaved={handleSaved}
        onVoiceCreated={(voice) =>
          setSavedVoices((voices) => [voice, ...voices])
        }
        savedVoices={savedVoices}
      />
    );
  } else {
    screen = (
      <div className="flex flex-col gap-9">
        <div className="flex flex-col gap-1.5">
          <h1 className="text-[28px] leading-tight font-bold tracking-tight sm:text-4xl">
            {t('title')}
          </h1>
          <p className="text-base text-slate-400">{t('picker.subtitle')}</p>
        </div>
        {mobileCredits}
        <CharacterPicker
          connectingId={
            pendingCallId ?? (connecting ? pgState.selectedPresetId : null)
          }
          highlightId={highlightId}
          isPaidUser={isPaidUser}
          onCall={callCharacter}
          onCreate={() => openCreator({ kind: 'create' })}
          onDelete={handleDelete}
          onDuplicate={(presetId) =>
            openCreator({ kind: 'duplicate', presetId })
          }
          onEdit={(presetId) => openCreator({ kind: 'edit', presetId })}
          onOpen={openPanel}
        />
        {children}
      </div>
    );
  }

  const selected = helpers.getSelectedPreset(pgState);

  return (
    <div
      className="mx-auto w-full max-w-[1120px]"
      data-e2e-call-fixtures={e2eFixtures ? '' : undefined}
      data-testid="call-experience"
    >
      {screen}
      <DeleteSavedVoiceDialog
        onClose={() => setVoiceToDeleteId(null)}
        onDeleted={(voice) =>
          setSavedVoices((voices) => voices.filter(({ id }) => id !== voice.id))
        }
        usedBy={
          voiceToDelete
            ? pgState.customCharacters
                .filter(
                  ({ sessionConfig }) =>
                    sessionConfig.audioReferenceId === voiceToDelete.id,
                )
                .map(({ name }) => name)
            : []
        }
        voice={voiceToDelete}
      />
      <CallPanel
        callBlock={callBlock}
        callVoices={callVoices}
        connecting={connecting}
        isPaidUser={isPaidUser}
        microphone={microphoneStatus}
        microphoneError={
          microphoneStatus === 'ready' && microphoneError === 'denied'
            ? null
            : microphoneError
        }
        onDelete={() => selected && handleDelete(selected)}
        onEdit={() =>
          selected && openCreator({ kind: 'edit', presetId: selected.id })
        }
        onOpenChange={(open) => {
          if (!open) player.stop();
          setPanelOpen(open);
        }}
        onRemix={() =>
          selected && openCreator({ kind: 'remix', presetId: selected.id })
        }
        onStartCall={startCall}
        open={panelOpen && !inCall}
        savedVoices={savedVoices}
      />
    </div>
  );
}
