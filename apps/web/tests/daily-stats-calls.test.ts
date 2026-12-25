import { describe, expect, it } from 'vitest';

import { formatCallsSection } from '@/app/api/daily-stats/calls';
import { formatMinutes, formatTrend } from '@/app/api/daily-stats/utils';
import { CLONED_VOICE_ID } from '@/lib/call-voices';

const TODAY = new Date('2026-09-12T00:00:00Z');
function call(
  startedAt: string,
  duration_seconds: number,
  {
    character_id = 'public-1',
    free_call = true,
    voice_id = 'voice-ara-id',
  }: {
    character_id?: string | null;
    free_call?: boolean;
    voice_id?: string;
  } = {},
) {
  return {
    character_id,
    duration_seconds,
    free_call,
    started_at: startedAt,
    voice_id,
  };
}

describe('formatTrend', () => {
  it.each([
    [0, 0, ''],
    [5, 0, 'new'],
    [124, 100, ''],
    // Rounds to 25% but stays below the threshold.
    [124.6, 100, ''],
    [125, 100, '↑25%'],
    [161.4, 100, '↑61%'],
    [76, 100, ''],
    [75, 100, '↓25%'],
    [0, 4, '↓100%'],
  ])('%s vs %s → %s', (current, baseline, expected) => {
    expect(formatTrend(current, baseline)).toBe(expected);
  });
});

it('takes a lower threshold for average call length', () => {
  expect(formatTrend(109, 100, 10)).toBe('');
  expect(formatTrend(110, 100, 10)).toBe('↑10%');
});

describe('formatMinutes', () => {
  it.each([
    [0, '0m'],
    [2814, '47m'],
    [3570, '1h 0m'],
    [29_400, '8h 10m'],
  ])('%ss → %s', (seconds, expected) => {
    expect(formatMinutes(seconds)).toBe(expected);
  });
});

describe('formatCallsSection', () => {
  it('compares yesterday with the prior 14 days and splits by user and character', () => {
    // One free 2-minute predefined-character call on each of the 14 prior days.
    const priorCalls = Array.from({ length: 14 }, (_, index) =>
      call(new Date(Date.UTC(2026, 7, 28 + index, 9)).toISOString(), 120),
    );
    const yesterdayCalls = [
      call('2026-09-11T00:00:00Z', 180),
      call('2026-09-11T10:00:00Z', 120),
      call('2026-09-11T11:00:00Z', 300, {
        character_id: 'mine',
        free_call: false,
      }),
      // Unsaved custom prompt on a saved Inworld voice.
      call('2026-09-11T23:59:59.999Z', 60, {
        character_id: null,
        free_call: false,
        voice_id: CLONED_VOICE_ID,
      }),
    ];

    const lines = formatCallsSection({
      aiCost: { baseline: 14 * 0.12, yesterday: 0.66 },
      baselineDays: 14,
      calls: [...priorCalls, ...yesterdayCalls],
      feedback: [
        // Before the 14-day window.
        { created_at: '2026-08-28T12:00:00Z', rating: 'down' },
        { created_at: '2026-08-30T12:00:00Z', rating: 'up' },
        { created_at: '2026-09-10T12:00:00Z', rating: 'down' },
        { created_at: '2026-09-11T08:00:00Z', rating: 'up' },
        { created_at: '2026-09-11T09:00:00Z', rating: 'up' },
        { created_at: '2026-09-11T10:00:00Z', rating: 'down' },
      ],
      inworldVoiceCount: 25,
      newCharactersYesterday: 2,
      publicCharacterIds: new Set(['public-1']),
      today: TODAY,
    });

    expect(lines).toEqual([
      '📞 Calls: 4 · 11m ↑450% · avg 2m 45s ↑38%',
      '  - 7d vs prior 7d: 10 · 23m ↑64% · avg 2m 18s ↑15%',
      '  - Free: 2 · 5m ↑150% · avg 2m 30s ↑25% · longest 3m 0s',
      '  - Paid: 2 · 6m new · avg 3m 0s · longest 5m 0s',
      '  - Characters: 2 predefined · 2 custom (1 cloned voice) · 2 created',
      '  - AI usage (est.): $0.66 ↑450% · $0.060/min',
      '  - Feedback: 👍 2 · 👎 1 · 14d: 👍 3 · 👎 2',
    ]);
  });

  it('counts a custom character by its voice, not its model', () => {
    const lines = formatCallsSection({
      aiCost: { baseline: 0, yesterday: 0 },
      baselineDays: 14,
      // An Inworld call on a built-in voice, with no saved clone.
      calls: [
        call('2026-09-11T12:00:00Z', 60, {
          character_id: 'mine',
          voice_id: 'voice-inworld-id',
        }),
      ],
      feedback: [],
      inworldVoiceCount: null,
      newCharactersYesterday: 0,
      publicCharacterIds: new Set(['public-1']),
      today: TODAY,
    });

    expect(lines).toContain(
      '  - Characters: 0 predefined · 1 custom (0 cloned voice) · 0 created',
    );
  });

  it('shows no arrow for a flat average call length', () => {
    const lines = formatCallsSection({
      aiCost: { baseline: 0, yesterday: 0 },
      baselineDays: 14,
      calls: [
        call('2026-09-10T12:00:00Z', 1300),
        call('2026-09-11T12:00:00Z', 1350),
      ],
      feedback: [],
      inworldVoiceCount: null,
      newCharactersYesterday: 0,
      publicCharacterIds: new Set(['public-1']),
      today: TODAY,
    });

    expect(lines).toContain(
      '  - Free: 1 · 23m ↑1354% · avg 22m 30s · longest 22m 30s',
    );
  });

  it('omits average, longest call, cost per minute and feedback on a day without them', () => {
    const lines = formatCallsSection({
      aiCost: { baseline: 1.4, yesterday: 0 },
      baselineDays: 14,
      calls: [call('2026-09-05T12:00:00Z', 600)],
      // Rated in the 14-day window, but not yesterday.
      feedback: [{ created_at: '2026-09-10T12:00:00Z', rating: 'up' }],
      inworldVoiceCount: null,
      newCharactersYesterday: 0,
      publicCharacterIds: new Set(['public-1']),
      today: TODAY,
    });

    expect(lines[0]).toBe('📞 Calls: 0 · 0m ↓100%');
    expect(lines).toContain('  - Paid: 0 · 0m');
    expect(lines).toContain('  - AI usage (est.): $0.00 ↓100%');
    expect(lines.join('\n')).not.toContain('Feedback');
  });

  it.each([
    [null, false],
    [2399, false],
    [2400, true],
  ])('with %s Inworld voices, warns: %s', (inworldVoiceCount, warns) => {
    const lines = formatCallsSection({
      aiCost: { baseline: 0, yesterday: 0 },
      baselineDays: 14,
      calls: [],
      feedback: [],
      inworldVoiceCount,
      newCharactersYesterday: 0,
      publicCharacterIds: new Set(),
      today: TODAY,
    });

    expect(lines.find((line) => line.includes('Inworld voices'))).toBe(
      warns ? '  - ⚠️ Inworld voices: 2,400 / 3,000' : undefined,
    );
  });
});
