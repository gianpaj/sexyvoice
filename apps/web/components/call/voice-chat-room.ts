import { LocalAudioTrack, Room, Track } from 'livekit-client';

import { acquireCallMicrophone } from '@/lib/call-microphone';

export const audioCaptureDefaults = {
  echoCancellation: true,
  noiseSuppression: true,
};

export function createVoiceChatRoom() {
  return new Room({
    audioCaptureDefaults,
    publishDefaults: { stopMicTrackOnMute: true },
  });
}

export function prepareVoiceChatCall() {
  // The call attempt is timed from this tap, which can precede navigation.
  const startedAt = performance.now();
  const room = createVoiceChatRoom();
  // iOS needs the original tap to unlock playback and request microphone access.
  const audioReady = room.startAudio();
  audioReady.catch(() => undefined);
  const controller = new AbortController();
  const microphoneReady = acquireCallMicrophone(
    controller.signal,
    audioCaptureDefaults,
  ).then((track) => {
    if (typeof track === 'string') return track;
    // LiveKit needs to manage the track so mute releases the microphone.
    const microphone = new LocalAudioTrack(track, undefined, false);
    microphone.source = Track.Source.Microphone;
    return microphone;
  });
  const discard = () => {
    controller.abort();
    microphoneReady
      .then((microphone) => {
        if (typeof microphone !== 'string') microphone.stop();
      })
      .catch(() => undefined);
    room.disconnect().catch(() => undefined);
  };
  return { audioReady, discard, microphoneReady, room, startedAt };
}

type PreparedCall = ReturnType<typeof prepareVoiceChatCall>;

let pending:
  | {
      call: PreparedCall;
      conversationId: string;
      timeout: ReturnType<typeof setTimeout>;
    }
  | undefined;

export function prepareCallFromCard() {
  const call = prepareVoiceChatCall();
  return {
    discard: call.discard,
    microphoneReady: call.microphoneReady,
    handOff(conversationId: string) {
      if (pending) {
        clearTimeout(pending.timeout);
        pending.call.discard();
      }
      pending = {
        call,
        conversationId,
        timeout: setTimeout(() => {
          pending = undefined;
          call.discard();
        }, 30_000),
      };
    },
  };
}

export function takeCallFromCard(conversationId: string) {
  if (pending?.conversationId !== conversationId) return;
  const { call, timeout } = pending;
  pending = undefined;
  clearTimeout(timeout);
  return call;
}
