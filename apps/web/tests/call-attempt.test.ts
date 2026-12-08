// @vitest-environment jsdom
import { EventEmitter } from 'node:events';
import {
  ConnectionError,
  DisconnectReason,
  type Room,
  RoomEvent,
  Track,
} from 'livekit-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  abandonCallAttempt,
  callErrorReason,
  failCallAttempt,
  startCallAttempt,
  watchCallAttempt,
} from '@/lib/call-attempt';
import {
  CALL_ATTEMPT_ROUTE,
  callAttemptSchema,
} from '@/lib/call-attempt-schema';

let now = 0;

function at(ms: number) {
  now = ms;
}

function fakeRoom(stats?: Map<string, object>) {
  const room = Object.assign(new EventEmitter(), {
    localParticipant: {
      getTrackPublication: (source: Track.Source) =>
        stats && source === Track.Source.Microphone
          ? { track: { getRTCStatsReport: async () => stats } }
          : undefined,
    },
    name: 'ro-room',
    remoteParticipants: new Map(),
    serverInfo: { region: 'eu-central' },
  });
  return room as unknown as Room & EventEmitter;
}

function agent(state: string) {
  return { attributes: { 'lk.agent.state': state }, isAgent: true };
}

// Lets the async ICE stats read settle.
function flush() {
  return new Promise((resolve) => setTimeout(resolve));
}

function sent() {
  return vi
    .mocked(fetch)
    .mock.calls.map(([, init]) =>
      callAttemptSchema.parse(JSON.parse(String(init?.body))),
    );
}

beforeEach(() => {
  at(0);
  vi.spyOn(performance, 'now').mockImplementation(() => now);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  );
});

afterEach(() => {
  abandonCallAttempt('test cleanup');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('call attempts', () => {
  it('reports a call that reaches first speech with its timings and network route', async () => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      value: { downlink: 10, effectiveType: '4g', rtt: 50 },
    });
    const room = fakeRoom(
      new Map<string, object>([
        ['T1', { selectedCandidatePairId: 'CP1', type: 'transport' }],
        [
          'CP1',
          {
            currentRoundTripTime: 0.084,
            localCandidateId: 'L1',
            type: 'candidate-pair',
          },
        ],
        [
          'L1',
          { candidateType: 'relay', protocol: 'udp', relayProtocol: 'tls' },
        ],
      ]),
    );

    at(1000);
    const attempt = startCallAttempt({
      characterId: 'character-id',
      model: 'grok',
      view: 'call',
    });
    at(1100);
    attempt.mark('micReady');
    at(1400);
    attempt.mark('token', { room: 'ro-room' });
    watchCallAttempt(room);
    at(1600);
    room.emit(RoomEvent.SignalConnected);
    at(1700);
    room.emit(RoomEvent.Connected);
    at(1800);
    room.emit(RoomEvent.LocalTrackPublished, {
      source: Track.Source.Microphone,
    });
    await flush();
    at(2500);
    room.emit(RoomEvent.ParticipantConnected, agent('listening'));
    room.emit(RoomEvent.Reconnecting);
    at(3200);
    room.emit(RoomEvent.ParticipantAttributesChanged, {}, agent('speaking'));

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(fetch).toHaveBeenCalledWith(
      CALL_ATTEMPT_ROUTE,
      expect.objectContaining({ keepalive: true, method: 'POST' }),
    );
    expect(sent()).toEqual([
      {
        characterId: 'character-id',
        durationMs: 2200,
        elapsedMs: {
          agentJoined: 1500,
          connected: 700,
          firstSpeech: 2200,
          micPublished: 800,
          micReady: 100,
          signalConnected: 600,
          token: 400,
        },
        model: 'grok',
        network: {
          downlinkMbps: 10,
          effectiveType: '4g',
          ice: 'relay-tls',
          livekitRegion: 'eu-central',
          networkRttMs: 50,
          online: true,
          reconnects: 1,
          rttMs: 84,
        },
        outcome: 'spoke',
        reached: 'firstSpeech',
        reason: null,
        room: 'ro-room',
        view: 'call',
      },
    ]);

    // The attempt is over; the later hangup belongs to the call.
    room.emit(RoomEvent.Disconnected, DisconnectReason.CLIENT_INITIATED);
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledOnce();
    Reflect.deleteProperty(navigator, 'connection');
  });

  it('keeps the first reason and sends once', async () => {
    startCallAttempt({ characterId: null, model: null, view: 'call' });
    failCallAttempt('timeout');
    failCallAttempt('ServerUnreachable');
    abandonCallAttempt('hangup');

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      outcome: 'failed',
      reached: null,
      reason: 'timeout',
    });
  });

  it('leaves a failed join to the caller, which reports LiveKit’s reason', async () => {
    const room = fakeRoom();
    const attempt = startCallAttempt({
      characterId: null,
      model: null,
      view: 'call',
    });
    at(300);
    attempt.mark('token', { room: 'ro-room' });
    watchCallAttempt(room);
    room.emit(RoomEvent.Disconnected, DisconnectReason.JOIN_FAILURE);
    await Promise.resolve();
    expect(fetch).not.toHaveBeenCalled();

    failCallAttempt(callErrorReason(ConnectionError.serverUnreachable('down')));
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      outcome: 'failed',
      reached: 'token',
      reason: 'ServerUnreachable',
      room: 'ro-room',
    });
  });

  it.each([
    [
      DisconnectReason.SERVER_SHUTDOWN,
      'failed',
      'disconnected_SERVER_SHUTDOWN',
    ],
    [DisconnectReason.CLIENT_INITIATED, 'abandoned', 'hangup'],
  ])(
    'records a connected room that disconnects with reason %s',
    async (reason, outcome, recorded) => {
      const room = fakeRoom();
      startCallAttempt({
        characterId: null,
        model: null,
        view: 'chat',
      }).watch(room);
      room.emit(RoomEvent.Connected);
      room.emit(RoomEvent.Disconnected, reason);

      await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
      expect(sent()[0]).toMatchObject({
        outcome,
        reached: 'connected',
        reason: recorded,
        room: 'ro-room',
      });
    },
  );

  it('reads the nominated pair when the browser has no transport stats', async () => {
    const room = fakeRoom(
      new Map<string, object>([
        [
          'CP1',
          {
            localCandidateId: 'L1',
            nominated: true,
            state: 'succeeded',
            type: 'candidate-pair',
          },
        ],
        ['L1', { candidateType: 'host', protocol: 'udp' }],
      ]),
    );
    startCallAttempt({ characterId: null, model: null, view: 'call' });
    watchCallAttempt(room);
    room.emit(RoomEvent.Connected);
    room.emit(RoomEvent.LocalTrackPublished, {
      source: Track.Source.Microphone,
    });
    await flush();
    failCallAttempt('timeout');

    expect(fetch).toHaveBeenCalledOnce();
    expect(sent()[0].network).toMatchObject({ ice: 'udp' });
    expect(sent()[0].network.rttMs).toBeUndefined();
  });

  it('keeps the route read while connected when the page closes', async () => {
    const room = fakeRoom(
      new Map<string, object>([
        ['T1', { selectedCandidatePairId: 'CP1', type: 'transport' }],
        ['CP1', { localCandidateId: 'L1', type: 'candidate-pair' }],
        ['L1', { candidateType: 'srflx', protocol: 'tcp' }],
      ]),
    );
    startCallAttempt({ characterId: null, model: null, view: 'call' }).watch(
      room,
    );
    room.emit(RoomEvent.Connected);
    room.emit(RoomEvent.ParticipantConnected, agent('listening'));
    await flush();
    window.dispatchEvent(new Event('pagehide'));

    expect(sent()).toMatchObject([
      { network: { ice: 'tcp' }, reason: 'pagehide' },
    ]);
  });

  it('takes the latest milestone in time as the one reached', async () => {
    const attempt = startCallAttempt({
      characterId: null,
      model: null,
      view: 'chat',
    });
    at(500);
    attempt.mark('agentJoined');
    at(700);
    attempt.mark('micPublished');
    failCallAttempt('timeout');

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()[0].reached).toBe('micPublished');
  });

  it('counts a microphone LiveKit opened itself as ready when it publishes', () => {
    const room = fakeRoom();
    startCallAttempt({
      characterId: null,
      model: null,
      view: 'voice-spike',
    }).watch(room);
    at(200);
    room.emit(RoomEvent.Connected);
    room.emit(RoomEvent.ParticipantConnected, agent('listening'));
    at(500);
    room.emit(RoomEvent.LocalTrackPublished, {
      source: Track.Source.Microphone,
    });
    failCallAttempt('timeout');

    expect(sent()[0]).toMatchObject({
      elapsedMs: { micPublished: 500, micReady: 500 },
      reached: 'micPublished',
    });
  });

  it('clamps times past the server’s limit', () => {
    const attempt = startCallAttempt({
      characterId: null,
      model: null,
      view: 'call',
    });
    at(5_000_000);
    attempt.mark('micReady');
    attempt.abandon('hangup');

    expect(sent()[0]).toMatchObject({
      durationMs: 3_600_000,
      elapsedMs: { micReady: 3_600_000 },
    });
  });

  it('sends at once when the page closes', () => {
    startCallAttempt({ characterId: null, model: null, view: 'call' }).mark(
      'micReady',
    );
    window.dispatchEvent(new Event('pagehide'));

    expect(sent()).toMatchObject([
      { outcome: 'abandoned', reached: 'micReady', reason: 'pagehide' },
    ]);
  });

  it('abandons a replaced attempt', async () => {
    at(100);
    startCallAttempt({ characterId: null, model: null, view: 'chat' });
    at(400);
    startCallAttempt({ characterId: null, model: null, view: 'call' });

    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());
    expect(sent()[0]).toMatchObject({
      durationMs: 300,
      outcome: 'abandoned',
      reason: 'superseded',
      view: 'chat',
    });
  });

  it('ignores a replaced attempt’s late callbacks', async () => {
    const stale = startCallAttempt({
      characterId: null,
      model: null,
      view: 'chat',
    });
    startCallAttempt({ characterId: 'next', model: null, view: 'chat' });
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledOnce());

    stale.mark('micReady');
    stale.fail('agent_left');
    await Promise.resolve();
    expect(fetch).toHaveBeenCalledOnce();

    failCallAttempt('timeout');
    await vi.waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toMatchObject({
      characterId: 'next',
      reached: null,
      reason: 'timeout',
    });
  });

  it('names errors by LiveKit reason, then error name', () => {
    expect(callErrorReason(ConnectionError.serverUnreachable('down'))).toBe(
      'ServerUnreachable',
    );
    expect(callErrorReason(new DOMException('', 'NotAllowedError'))).toBe(
      'NotAllowedError',
    );
    expect(callErrorReason('down')).toBe('unknown');
  });
});
