import { z } from 'zod';

export const CALL_ATTEMPT_ROUTE = '/api/call-attempt';

/** Steps a call passes on its way to the character's first words, in order. */
export const CALL_ATTEMPT_MILESTONES = [
  'micReady',
  'token',
  'signalConnected',
  'connected',
  'micPublished',
  'agentJoined',
  'firstSpeech',
] as const;

export type CallAttemptMilestone = (typeof CALL_ATTEMPT_MILESTONES)[number];

/** Longest time the server accepts; the browser clamps to it. */
export const CALL_ATTEMPT_MAX_MS = 3_600_000;

const elapsedMs = z.number().int().min(0).max(CALL_ATTEMPT_MAX_MS);
const label = z.string().min(1).max(80);

/**
 * One call attempt, sent by the browser once it ends: when the character
 * first speaks, when the attempt fails, or when the caller leaves.
 */
export const callAttemptSchema = z.object({
  characterId: label.nullable(),
  durationMs: elapsedMs,
  /** Milliseconds from the caller's click to each milestone reached. */
  elapsedMs: z.partialRecord(z.enum(CALL_ATTEMPT_MILESTONES), elapsedMs),
  model: label.nullable(),
  network: z.object({
    downlinkMbps: z.number().min(0).max(100_000).optional(),
    effectiveType: label.optional(),
    /** Selected ICE route: `udp`, `tcp`, or `relay-<protocol>` through TURN. */
    ice: label.optional(),
    livekitRegion: label.optional(),
    /** Browser network estimate; Chromium only. */
    networkRttMs: elapsedMs.optional(),
    online: z.boolean(),
    reconnects: z.number().int().min(0).max(1000),
    /** Round trip to the LiveKit server on the selected ICE route. */
    rttMs: elapsedMs.optional(),
  }),
  outcome: z.enum(['spoke', 'failed', 'abandoned']),
  /** The last milestone reached; null when the microphone never opened. */
  reached: z.enum(CALL_ATTEMPT_MILESTONES).nullable(),
  reason: label.nullable(),
  room: z.string().min(1).max(100).nullable(),
  view: z.enum(['call', 'chat', 'voice-spike']),
});

export type CallAttempt = z.infer<typeof callAttemptSchema>;
