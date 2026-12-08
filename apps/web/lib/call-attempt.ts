import {
  DisconnectReason,
  type LocalTrackPublication,
  type Participant,
  type Room,
  RoomEvent,
  Track,
} from 'livekit-client';

import {
  CALL_ATTEMPT_MAX_MS,
  CALL_ATTEMPT_MILESTONES,
  CALL_ATTEMPT_ROUTE,
  type CallAttempt,
  type CallAttemptMilestone,
} from '@/lib/call-attempt-schema';

export type CallAttemptContext = Pick<
  CallAttempt,
  'characterId' | 'model' | 'view'
>;

interface ActiveAttempt {
  cleanups: (() => void)[];
  context: CallAttemptContext;
  elapsedMs: CallAttempt['elapsedMs'];
  ended: boolean;
  livekitRoom?: Room;
  reconnects: number;
  room: string | null;
  route: IceRoute;
  startedAt: number;
}

type IceRoute = Pick<CallAttempt['network'], 'ice' | 'rttMs'>;

// The Network Information API exists only in Chromium browsers.
interface NetworkEstimate {
  downlink?: number;
  effectiveType?: string;
  rtt?: number;
}

interface IceCandidateStats {
  candidateType?: string;
  protocol?: string;
  relayProtocol?: string;
}

// LiveKit Agents publish the agent's state on this participant attribute.
const AGENT_STATE_ATTRIBUTE = 'lk.agent.state';

/**
 * One call attempt. Code that started the attempt reports through this handle,
 * so a stale callback from a cancelled call cannot touch its replacement.
 */
export interface CallAttemptHandle {
  abandon: (reason: string) => void;
  /** Ends the attempt as failed. The first reported reason wins. */
  fail: (reason: string) => void;
  mark: (milestone: CallAttemptMilestone, details?: { room?: string }) => void;
  watch: (room: Room) => void;
}

// A tab runs one call at a time, so steps far from where the call started
// report to this attempt without passing it through React context.
let current: ActiveAttempt | null = null;

/**
 * Starts timing a call from the caller's click. The attempt ends once, when
 * the character first speaks, a step fails, or the caller leaves, and is then
 * sent to the server for Axiom.
 */
export function startCallAttempt(
  context: CallAttemptContext,
): CallAttemptHandle {
  if (current) endAttempt(current, 'abandoned', 'superseded');
  const attempt: ActiveAttempt = {
    cleanups: [],
    context,
    elapsedMs: {},
    ended: false,
    reconnects: 0,
    room: null,
    route: {},
    startedAt: performance.now(),
  };
  const onPageHide = () => endAttempt(attempt, 'abandoned', 'pagehide');
  window.addEventListener('pagehide', onPageHide);
  attempt.cleanups.push(() =>
    window.removeEventListener('pagehide', onPageHide),
  );
  current = attempt;
  return {
    abandon: (reason) => endAttempt(attempt, 'abandoned', reason),
    fail: (reason) => endAttempt(attempt, 'failed', reason),
    mark: (milestone, details) => {
      if (attempt.ended) return;
      mark(attempt, milestone);
      if (details?.room) attempt.room = details.room;
    },
    watch: (room) => watch(attempt, room),
  };
}

/** Records the LiveKit steps of the room the current attempt joins. */
export function watchCallAttempt(room: Room) {
  if (current) watch(current, room);
}

/**
 * Records the LiveKit steps, reconnects, and disconnects of the room an
 * attempt joins. A join failure also emits `Disconnected`; the caller reports
 * that failure with LiveKit's error instead.
 */
function watch(attempt: ActiveAttempt, room: Room) {
  if (attempt.ended) return;
  attempt.livekitRoom = room;

  const checkAgent = (participant: Participant) => {
    if (!participant.isAgent) return;
    if (attempt.elapsedMs.agentJoined === undefined) {
      mark(attempt, 'agentJoined');
      snapshotRoute(attempt, room);
    }
    if (participant.attributes[AGENT_STATE_ATTRIBUTE] === 'speaking') {
      mark(attempt, 'firstSpeech');
      endAttempt(attempt, 'spoke', null);
    }
  };
  const onSignalConnected = () => mark(attempt, 'signalConnected');
  const onConnected = () => {
    mark(attempt, 'connected');
    attempt.room ??= room.name;
    for (const participant of room.remoteParticipants.values()) {
      checkAgent(participant);
    }
  };
  const onTrackPublished = (publication: LocalTrackPublication) => {
    if (publication.source === Track.Source.Microphone) {
      // Publishing proves capture when LiveKit opened the microphone itself.
      mark(attempt, 'micReady');
      mark(attempt, 'micPublished');
      snapshotRoute(attempt, room);
    }
  };
  const onAttributesChanged = (
    _changed: Record<string, string>,
    participant: Participant,
  ) => checkAgent(participant);
  const onReconnecting = () => {
    attempt.reconnects += 1;
  };
  const onDisconnected = (reason?: DisconnectReason) => {
    if (reason === DisconnectReason.CLIENT_INITIATED) {
      endAttempt(attempt, 'abandoned', 'hangup');
    } else if (attempt.elapsedMs.connected !== undefined) {
      endAttempt(attempt, 'failed', callDisconnectReason(reason));
    }
  };

  room.on(RoomEvent.SignalConnected, onSignalConnected);
  room.on(RoomEvent.Connected, onConnected);
  room.on(RoomEvent.LocalTrackPublished, onTrackPublished);
  room.on(RoomEvent.ParticipantConnected, checkAgent);
  room.on(RoomEvent.ParticipantAttributesChanged, onAttributesChanged);
  room.on(RoomEvent.Reconnecting, onReconnecting);
  room.on(RoomEvent.Disconnected, onDisconnected);
  attempt.cleanups.push(() => {
    room.off(RoomEvent.SignalConnected, onSignalConnected);
    room.off(RoomEvent.Connected, onConnected);
    room.off(RoomEvent.LocalTrackPublished, onTrackPublished);
    room.off(RoomEvent.ParticipantConnected, checkAgent);
    room.off(RoomEvent.ParticipantAttributesChanged, onAttributesChanged);
    room.off(RoomEvent.Reconnecting, onReconnecting);
    room.off(RoomEvent.Disconnected, onDisconnected);
  });
}

/** Ends the current attempt as failed. The first reported reason wins. */
export function failCallAttempt(reason: string) {
  if (current) endAttempt(current, 'failed', reason);
}

/** Ends the current attempt before the character spoke. */
export function abandonCallAttempt(reason: string) {
  if (current) endAttempt(current, 'abandoned', reason);
}

/** Names why LiveKit dropped a connected room. */
export function callDisconnectReason(reason?: DisconnectReason) {
  return `disconnected_${DisconnectReason[reason ?? DisconnectReason.UNKNOWN_REASON]}`;
}

/**
 * Names an error by LiveKit's connection reason or the error's name. Media
 * and fetch failures are DOMExceptions, which not every engine makes Errors.
 */
export function callErrorReason(error: unknown) {
  if (typeof error !== 'object' || error === null) return 'unknown';
  if ('reasonName' in error && typeof error.reasonName === 'string') {
    return error.reasonName;
  }
  if ('name' in error && typeof error.name === 'string') return error.name;
  return 'unknown';
}

function mark(attempt: ActiveAttempt, milestone: CallAttemptMilestone) {
  attempt.elapsedMs[milestone] ??= sinceStart(attempt);
}

function endAttempt(
  attempt: ActiveAttempt,
  outcome: CallAttempt['outcome'],
  reason: string | null,
) {
  if (attempt.ended) return;
  attempt.ended = true;
  if (current === attempt) current = null;
  for (const cleanup of attempt.cleanups) cleanup();

  // Send at once: a closing page only lets a request start synchronously.
  send(buildRecord(attempt, outcome, reason));
}

/**
 * Reads the microphone's ICE route while the room is up. LiveKit clears the
 * local tracks before it emits `Disconnected`, so the attempt cannot read
 * the route when it ends.
 */
function snapshotRoute(attempt: ActiveAttempt, room: Room) {
  readIceRoute(room)
    .then((route) => {
      if (route.ice) attempt.route = route;
    })
    .catch(() => undefined);
}

function buildRecord(
  attempt: ActiveAttempt,
  outcome: CallAttempt['outcome'],
  reason: string | null,
): CallAttempt {
  // Chat calls publish the microphone after the agent joins, so the last
  // milestone is the latest one in time, not in list order.
  let reached: CallAttemptMilestone | null = null;
  for (const milestone of CALL_ATTEMPT_MILESTONES) {
    const at = attempt.elapsedMs[milestone];
    if (
      at !== undefined &&
      (reached === null || at >= (attempt.elapsedMs[reached] ?? 0))
    ) {
      reached = milestone;
    }
  }
  const { connection } = navigator as Navigator & {
    connection?: NetworkEstimate;
  };
  return {
    characterId: label(attempt.context.characterId),
    durationMs: sinceStart(attempt),
    elapsedMs: attempt.elapsedMs,
    model: label(attempt.context.model),
    network: {
      downlinkMbps: connection?.downlink,
      effectiveType: connection?.effectiveType || undefined,
      livekitRegion: attempt.livekitRoom?.serverInfo?.region || undefined,
      networkRttMs: connection?.rtt,
      online: navigator.onLine,
      reconnects: attempt.reconnects,
      ...attempt.route,
    },
    outcome,
    reached,
    reason: label(reason),
    room: label(attempt.room),
    view: attempt.context.view,
  };
}

// The server rejects the whole record over one out-of-range time.
function sinceStart(attempt: ActiveAttempt) {
  return Math.min(
    Math.round(performance.now() - attempt.startedAt),
    CALL_ATTEMPT_MAX_MS,
  );
}

// The server rejects the whole record over one oversized or empty label.
function label(value: string | null) {
  return value ? value.slice(0, 80) : null;
}

/** Reads the ICE route the microphone uses to reach LiveKit. */
async function readIceRoute(room: Room): Promise<IceRoute> {
  const track = room.localParticipant.getTrackPublication(
    Track.Source.Microphone,
  )?.track;
  const report = await track?.getRTCStatsReport();
  if (!report) return {};

  let pair: RTCIceCandidatePairStats | undefined;
  for (const stats of report.values()) {
    if (stats.type === 'transport' && stats.selectedCandidatePairId) {
      pair = report.get(stats.selectedCandidatePairId);
    }
  }
  // Without transport stats (Firefox), the pair in use is the nominated one.
  for (const stats of report.values()) {
    if (
      !pair &&
      stats.type === 'candidate-pair' &&
      stats.nominated &&
      stats.state === 'succeeded'
    ) {
      pair = stats;
    }
  }
  if (!pair) return {};

  const local: IceCandidateStats | undefined = report.get(
    pair.localCandidateId,
  );
  const ice =
    local?.candidateType === 'relay'
      ? `relay-${local.relayProtocol ?? 'udp'}`
      : local?.protocol;
  return {
    ice: ice || undefined,
    rttMs:
      pair.currentRoundTripTime === undefined
        ? undefined
        : Math.round(pair.currentRoundTripTime * 1000),
  };
}

function send(record: CallAttempt) {
  // keepalive lets the request outlive the page. sendBeacon is avoided
  // because content blockers drop beacon requests.
  fetch(CALL_ATTEMPT_ROUTE, {
    body: JSON.stringify(record),
    headers: { 'Content-Type': 'application/json' },
    keepalive: true,
    method: 'POST',
  }).catch(() => undefined);
}
