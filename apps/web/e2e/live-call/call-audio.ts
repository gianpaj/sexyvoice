import type { Page } from '@playwright/test';

declare global {
  interface Window {
    callAudioObserver: {
      connections: RTCPeerConnection[];
      elementIds: WeakMap<HTMLAudioElement, number>;
      nextElementId: number;
      playbackStops: number;
    };
  }
}

export function observeCallAudio(page: Page) {
  return page.addInitScript(() => {
    const observer = {
      connections: [] as RTCPeerConnection[],
      elementIds: new WeakMap<HTMLAudioElement, number>(),
      nextElementId: 0,
      playbackStops: 0,
    };
    window.callAudioObserver = observer;
    window.RTCPeerConnection = new Proxy(window.RTCPeerConnection, {
      construct(Target, args, newTarget) {
        const connection = Reflect.construct(Target, args, newTarget);
        observer.connections.push(connection);
        return connection;
      },
    });
    for (const event of ['pause', 'waiting', 'stalled', 'emptied']) {
      document.addEventListener(
        event,
        ({ target }) => {
          if (
            target instanceof HTMLAudioElement &&
            observer.elementIds.has(target)
          )
            observer.playbackStops++;
        },
        true,
      );
    }
  });
}

export function readCallAudio(page: Page) {
  return page.evaluate(async () => {
    const observer = window.callAudioObserver;
    let micEnergy = 0;
    let replyEnergy = 0;
    for (const connection of observer.connections) {
      const stats = await connection.getStats();
      for (const stat of stats.values()) {
        if (stat.kind !== 'audio') continue;
        if (stat.type === 'media-source')
          micEnergy += stat.totalAudioEnergy ?? 0;
        if (stat.type === 'inbound-rtp')
          replyEnergy += stat.totalAudioEnergy ?? 0;
      }
    }
    const audio = Array.from(document.querySelectorAll('audio')).find(
      (element) =>
        element.srcObject instanceof MediaStream &&
        element.srcObject.getAudioTracks().length > 0,
    );
    let elementId = audio ? observer.elementIds.get(audio) : undefined;
    if (audio && elementId === undefined) {
      elementId = ++observer.nextElementId;
      observer.elementIds.set(audio, elementId);
    }
    return {
      micEnergy,
      replyEnergy,
      playing: Boolean(audio && !audio.paused),
      playbackTime: audio?.currentTime ?? 0,
      elementId,
      playbackStops: observer.playbackStops,
    };
  });
}
