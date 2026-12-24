'use client';

import { useQueryClient } from '@tanstack/react-query';
import { useTranslations } from 'next-intl';
import type React from 'react';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import type { PlaygroundState } from '@/data/playground-state';
import {
  abandonCallAttempt,
  callErrorReason,
  startCallAttempt,
} from '@/lib/call-attempt';
import {
  acquireCallMicrophone,
  canCaptureMicrophone,
  isUsableMicrophone,
  type MicrophoneError,
} from '@/lib/call-microphone';
import {
  CALL_REFUSAL_MESSAGE,
  type CallBlock,
  callRefusalReason,
  isCallBlock,
  readCallRefusal,
} from '@/lib/call-refusal';
import { getCallerTime } from '@/lib/caller-time';
import { invalidateCredits } from '@/lib/credits-query';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import useSupabaseBrowser from '@/lib/supabase/client';
import {
  type MicrophoneStatus,
  useMicrophonePermission,
} from './use-microphone-permission';
import { usePlaygroundState } from './use-playground-state';

/** Resolves with why the call could not start, or nothing once it starts. */
type ConnectFn = () => Promise<MicrophoneError | CallBlock | undefined>;

const TOKEN_REQUEST_TIMEOUT_MS = 30_000;

interface TokenGeneratorData {
  connect: ConnectFn;
  disconnect: () => Promise<void>;
  microphoneStatus: MicrophoneStatus;
  microphoneTrack: MediaStreamTrack | null;
  pgState: PlaygroundState;
  /** Records a capture error from any call path in the microphone status. */
  reportMicrophoneError: (error: MicrophoneError) => void;
  shouldConnect: boolean;
  token: string;
  voice: string;
  wsUrl: string;
}

const ConnectionContext = createContext<TokenGeneratorData | undefined>(
  undefined,
);

export const ConnectionProvider = ({
  children,
}: {
  children: React.ReactNode;
}) => {
  const [connectionDetails, setConnectionDetails] = useState<{
    wsUrl: string;
    token: string;
    shouldConnect: boolean;
    microphoneTrack: MediaStreamTrack | null;
    voice: string;
  }>({
    microphoneTrack: null,
    shouldConnect: false,
    token: '',
    voice: 'Ara',
    wsUrl: '',
  });
  const pendingConnection = useRef<AbortController | null>(null);
  const microphone = useRef<MediaStreamTrack | null>(null);
  const { status: microphoneStatus, setStatus: setMicrophoneStatus } =
    useMicrophonePermission();

  const releaseMicrophone = useCallback(() => {
    pendingConnection.current?.abort();
    microphone.current?.stop();
    microphone.current = null;
  }, []);

  useEffect(() => releaseMicrophone, [releaseMicrophone]);

  const t = useTranslations('call');
  const queryClient = useQueryClient();
  const supabase = useSupabaseBrowser();
  const { pgState, helpers } = usePlaygroundState();

  const reportMicrophoneError = (error: MicrophoneError) => {
    if (error === 'denied') setMicrophoneStatus('blocked');
  };

  const connect: ConnectFn = async () => {
    if (pendingConnection.current || microphone.current) {
      throw new Error('Call already in progress');
    }

    const resolvedState = helpers.getStateWithFullInstructions(pgState);
    const attempt = startCallAttempt({
      characterId: pgState.selectedPresetId,
      model: resolvedState.sessionConfig.model,
      view: 'call',
    });
    const request = new AbortController();
    pendingConnection.current = request;
    let keepMicrophone = false;
    let track: MediaStreamTrack | undefined;
    let tokenTimedOut = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      const body = JSON.stringify({ ...resolvedState, ...getCallerTime() });
      const requestToken = () =>
        fetch('/api/call-token', {
          body,
          headers: { 'Content-Type': 'application/json' },
          method: 'POST',
          signal: request.signal,
        });
      // Ask for the microphone first, then fetch the token while the browser
      // prompt is open. The room, which brings in the agent, waits for both,
      // so a refused microphone only wastes a token. A blocked or missing
      // microphone fails at once, so it gets no early token.
      const microphoneReady = acquireCallMicrophone(request.signal);
      const earlyToken =
        microphoneStatus !== 'blocked' && canCaptureMicrophone()
          ? requestToken()
          : undefined;
      // A call that ends at the microphone never reads the token.
      earlyToken?.catch(() => undefined);
      const result = await microphoneReady;
      if (typeof result === 'string') {
        request.abort();
        reportMicrophoneError(result);
        attempt.fail(`mic_${result}`);
        return result;
      }
      track = result;
      request.signal.throwIfAborted();
      if (!isUsableMicrophone(track)) {
        request.abort();
        attempt.fail('mic_unavailable');
        return 'unavailable';
      }
      setMicrophoneStatus('ready');
      attempt.mark('micReady');
      microphone.current = track;
      timeout = setTimeout(() => {
        tokenTimedOut = true;
        request.abort();
      }, TOKEN_REQUEST_TIMEOUT_MS);
      const response = await (earlyToken ?? requestToken());

      if (!response.ok) {
        const refusal = await readCallRefusal(response);
        attempt.fail(callRefusalReason(response.status, refusal));
        if (refusal === 'credits') {
          invalidateCredits(queryClient).catch(() => undefined);
        }
        // The call screen explains a block next to the Call button.
        if (isCallBlock(refusal)) return refusal;
        if (refusal) toast.error(t(CALL_REFUSAL_MESSAGE[refusal]));
        throw new Error('Failed to fetch token');
      }

      const { accessToken, roomName, url } = await response.json();
      request.signal.throwIfAborted();
      attempt.mark('token', { room: roomName });
      if (!isUsableMicrophone(track)) {
        attempt.fail('mic_unavailable');
        return 'unavailable';
      }

      setConnectionDetails({
        microphoneTrack: track,
        shouldConnect: true,
        token: accessToken,
        voice: resolvedState.sessionConfig.voice,
        wsUrl: url,
      });
      keepMicrophone = true;
    } catch (error) {
      if (tokenTimedOut) {
        attempt.fail('timeout');
        toast.error(t('connectionFailed'));
      } else if (request.signal.aborted) {
        attempt.abandon('cancelled');
      } else {
        attempt.fail(callErrorReason(error));
      }
      throw error;
    } finally {
      clearTimeout(timeout);
      pendingConnection.current = null;
      if (!keepMicrophone && track) {
        if (microphone.current === track) microphone.current = null;
        track.stop();
      }
    }
  };

  const disconnect = useCallback(async () => {
    // Callers that end the call on a failure report it first.
    abandonCallAttempt('hangup');
    releaseMicrophone();
    setConnectionDetails((prev) => ({
      ...prev,
      microphoneTrack: null,
      shouldConnect: false,
    }));
    const claims = await getVerifiedClaims(supabase);
    if (claims?.sub) {
      invalidateCredits(queryClient, claims.sub).catch(() => undefined);
    }
  }, [queryClient, releaseMicrophone, supabase]);

  return (
    <ConnectionContext.Provider
      value={{
        connect,
        disconnect,
        microphoneStatus,
        microphoneTrack: connectionDetails.microphoneTrack,
        pgState,
        reportMicrophoneError,
        shouldConnect: connectionDetails.shouldConnect,
        token: connectionDetails.token,
        voice: connectionDetails.voice,
        wsUrl: connectionDetails.wsUrl,
      }}
    >
      {children}
    </ConnectionContext.Provider>
  );
};

export const useConnection = () => {
  const context = useContext(ConnectionContext);

  if (context === undefined) {
    throw new Error('useConnection must be used within a ConnectionProvider');
  }

  return context;
};
