'use client';

import {
  LiveKitRoom,
  RoomAudioRenderer,
  StartAudio,
} from '@livekit/components-react';
import {
  type DisconnectReason,
  LocalAudioTrack,
  MediaDeviceFailure,
  Room,
  Track,
} from 'livekit-client';
import { useTranslations } from 'next-intl';
import {
  type ReactNode,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';

import { AgentProvider } from '@/hooks/use-agent';
import { useConnection } from '@/hooks/use-connection';
import {
  callDisconnectReason,
  callErrorReason,
  failCallAttempt,
  watchCallAttempt,
} from '@/lib/call-attempt';
import { isUsableMicrophone } from '@/lib/call-microphone';

const CONNECTION_TIMEOUT_MS = 30_000;

export function RoomWrapper({ children }: { children: ReactNode }) {
  const { disconnect, microphoneTrack, shouldConnect, wsUrl, token } =
    useConnection();
  const [room] = useState(
    () => new Room({ publishDefaults: { stopMicTrackOnMute: true } }),
  );
  const t = useTranslations('call');
  const hasConnected = useRef(false);
  const connectionTimeout = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );

  // LiveKit's connection effect depends on the identity of onError.
  const handleError = useCallback(
    (error?: Error) => {
      // The connection deadline calls this without an error.
      failCallAttempt(error ? callErrorReason(error) : 'timeout');
      const wasConnected = hasConnected.current;
      const failure = MediaDeviceFailure.getFailure(error);
      const permissionDenied = failure === MediaDeviceFailure.PermissionDenied;
      const microphoneUnavailable =
        failure === MediaDeviceFailure.NotFound ||
        failure === MediaDeviceFailure.DeviceInUse ||
        error?.name === 'OverconstrainedError' ||
        error?.name === 'ConstraintNotSatisfiedError';
      clearTimeout(connectionTimeout.current);
      hasConnected.current = false;
      let message = t('connectionFailed');
      if (permissionDenied) {
        message = t('microphonePermissionDenied');
      } else if (microphoneUnavailable || wasConnected) {
        message = t('microphoneUnavailable');
      }
      toast.error(message);
      disconnect().catch(() => undefined);
    },
    [disconnect, t],
  );

  useEffect(() => {
    if (!(shouldConnect && token)) return;

    hasConnected.current = false;
    watchCallAttempt(room);
    const timeout = setTimeout(handleError, CONNECTION_TIMEOUT_MS);
    connectionTimeout.current = timeout;

    return () => {
      clearTimeout(timeout);
      connectionTimeout.current = undefined;
    };
  }, [handleError, room, shouldConnect, token]);

  const handleDisconnected = (reason?: DisconnectReason) => {
    const wasConnected = hasConnected.current;
    hasConnected.current = false;

    // Initial failures emit disconnect before the final onError callback.
    if (wasConnected && shouldConnect) {
      failCallAttempt(callDisconnectReason(reason));
      toast.info(t('disconnected'));
      disconnect().catch(() => undefined);
    }
  };

  const handleConnected = async () => {
    const timeout = connectionTimeout.current;
    hasConnected.current = true;
    if (!(microphoneTrack && isUsableMicrophone(microphoneTrack))) {
      failCallAttempt('mic_ended');
      handleError(new Error('Microphone capture ended before publishing'));
      return;
    }

    try {
      // Let LiveKit manage device switches and stop/restart capture on mute.
      const track = new LocalAudioTrack(
        microphoneTrack,
        microphoneTrack.getConstraints(),
        false,
      );
      await room.localParticipant.publishTrack(track, {
        source: Track.Source.Microphone,
      });
      clearTimeout(timeout);
      if (hasConnected.current && connectionTimeout.current === timeout) {
        // Manual publication skips LiveKit's automatic audio playback setup.
        room.startAudio().catch(() => undefined);
      }
    } catch (error) {
      if (hasConnected.current && connectionTimeout.current === timeout) {
        handleError(error instanceof Error ? error : undefined);
      }
    }
  };

  return (
    <LiveKitRoom
      audio={false}
      className="flex h-screen w-full"
      connect={shouldConnect}
      onConnected={handleConnected}
      onDisconnected={handleDisconnected}
      onError={handleError}
      room={room}
      serverUrl={wsUrl}
      token={token}
    >
      <AgentProvider>
        {children}
        <RoomAudioRenderer />
        <StartAudio label="Click to allow audio playback" />
      </AgentProvider>
    </LiveKitRoom>
  );
}
