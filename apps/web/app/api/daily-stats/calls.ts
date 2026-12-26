import { CLONED_VOICE_ID } from '@/lib/call-voices';
import { INWORLD_WORKSPACE_VOICE_LIMIT } from '@/lib/clone/inworld';
import type { DailyStatsCallFeedback, DailyStatsCallSession } from './queries';
import {
  filterByDateRange,
  formatDuration,
  formatMinutes,
  formatTrend,
  isFreeUserCall,
  subtractDays,
} from './utils';

const TREND_DAYS = 7;
// Share of the Inworld voice limit at which the report warns.
const INWORLD_VOICES_WARN_RATIO = 0.8;

type Call = Pick<
  DailyStatsCallSession,
  'character_id' | 'duration_seconds' | 'free_call' | 'started_at' | 'voice_id'
>;

interface CallTotals {
  count: number;
  seconds: number;
}

interface CallsSectionInput {
  /** Estimated AI cost yesterday, and in total over the baseline days. */
  aiCost: { baseline: number; yesterday: number };
  /** UTC days before yesterday that form the baseline; at least 13. */
  baselineDays: number;
  /** Calls started yesterday and in the baseline days before it. */
  calls: Call[];
  /** Post-call ratings from the `baselineDays` ending yesterday. */
  feedback: Pick<DailyStatsCallFeedback, 'created_at' | 'rating'>[];
  /** Voices in the Inworld workspace; null when the count failed. */
  inworldVoiceCount: number | null;
  newCharactersYesterday: number;
  publicCharacterIds: ReadonlySet<string>;
  today: Date;
}

const totals = (calls: Call[]): CallTotals => ({
  count: calls.length,
  seconds: calls.reduce((sum, call) => sum + call.duration_seconds, 0),
});

const perDay = ({ count, seconds }: CallTotals, days: number): CallTotals => ({
  count: count / days,
  seconds: seconds / days,
});

const formatRatings = (ratings: Pick<DailyStatsCallFeedback, 'rating'>[]) => {
  const up = ratings.filter(({ rating }) => rating === 'up').length;
  return `👍 ${up} · 👎 ${ratings.length - up}`;
};

const averageSeconds = ({ count, seconds }: CallTotals) =>
  count > 0 ? Math.round(seconds / count) : 0;

// Average call length carries an arrow from this change.
const AVERAGE_TREND_PCT = 10;

const withTrend = (value: string, trend: string) =>
  trend ? `${value} ${trend}` : value;

// Minutes carry an arrow only for a large change: they drive both AI cost and
// engagement, and counts mostly move with them.
function formatTotals(current: CallTotals, baseline: CallTotals): string {
  const parts = [
    `${current.count}`,
    withTrend(
      formatMinutes(current.seconds),
      formatTrend(current.seconds, baseline.seconds),
    ),
  ];
  if (current.count > 0) {
    const average = averageSeconds(current);
    // Without baseline calls, the minutes already read as `new`.
    const trend =
      baseline.count > 0
        ? formatTrend(average, averageSeconds(baseline), AVERAGE_TREND_PCT)
        : '';
    parts.push(withTrend(`avg ${formatDuration(average)}`, trend));
  }
  return parts.join(' · ');
}

/**
 * The report's Calls section. Daily figures compare yesterday with the daily
 * average of the days before it, so yesterday never dilutes its own baseline.
 * The weekly line shows the direction a single noisy day can't.
 */
export function formatCallsSection({
  aiCost,
  baselineDays,
  calls,
  feedback,
  inworldVoiceCount,
  newCharactersYesterday,
  publicCharacterIds,
  today,
}: CallsSectionInput): string[] {
  const yesterdayStart = subtractDays(today, 1);
  const yesterdayCalls = filterByDateRange(
    calls,
    yesterdayStart,
    today,
    'started_at',
  );
  const priorCalls = filterByDateRange(
    calls,
    subtractDays(yesterdayStart, baselineDays),
    yesterdayStart,
    'started_at',
  );
  const yesterday = totals(yesterdayCalls);
  const priorDaily = perDay(totals(priorCalls), baselineDays);

  const weekStart = subtractDays(today, TREND_DAYS);
  const lastWeek = totals(
    filterByDateRange(calls, weekStart, today, 'started_at'),
  );
  const previousWeek = totals(
    filterByDateRange(
      calls,
      subtractDays(weekStart, TREND_DAYS),
      weekStart,
      'started_at',
    ),
  );

  const isPublic = (call: Call) =>
    call.character_id !== null && publicCharacterIds.has(call.character_id);
  // SexyCall records a saved voice as the shared cloned-voice row.
  const isCloned = (call: Call) => call.voice_id === CLONED_VOICE_ID;
  const customCalls = yesterdayCalls.filter((call) => !isPublic(call));

  const formatUserLine = (label: string, matches: (call: Call) => boolean) => {
    const current = yesterdayCalls.filter(matches);
    const baseline = perDay(totals(priorCalls.filter(matches)), baselineDays);
    const line = `  - ${label}: ${formatTotals(totals(current), baseline)}`;
    if (current.length === 0) {
      return line;
    }
    const longest = Math.max(...current.map((call) => call.duration_seconds));
    return `${line} · longest ${formatDuration(longest)}`;
  };

  const ratingsYesterday = filterByDateRange(feedback, yesterdayStart, today);

  const aiCostParts = [
    withTrend(
      `$${aiCost.yesterday.toFixed(2)}`,
      formatTrend(aiCost.yesterday, aiCost.baseline / baselineDays),
    ),
  ];
  if (yesterday.seconds > 0) {
    const perMinute = aiCost.yesterday / (yesterday.seconds / 60);
    aiCostParts.push(`$${perMinute.toFixed(3)}/min`);
  }

  return [
    `📞 Calls: ${formatTotals(yesterday, priorDaily)}`,
    `  - ${TREND_DAYS}d vs prior ${TREND_DAYS}d: ${formatTotals(lastWeek, previousWeek)}`,
    formatUserLine('Free', isFreeUserCall),
    formatUserLine('Paid', (call) => !isFreeUserCall(call)),
    `  - Characters: ${yesterdayCalls.length - customCalls.length} predefined · ${customCalls.length} custom (${customCalls.filter(isCloned).length} cloned voice) · ${newCharactersYesterday} created`,
    `  - AI usage (est.): ${aiCostParts.join(' · ')}`,
    ...(ratingsYesterday.length > 0
      ? [
          `  - Feedback: ${formatRatings(ratingsYesterday)} · ${baselineDays}d: ${formatRatings(filterByDateRange(feedback, subtractDays(today, baselineDays), today))}`,
        ]
      : []),
    ...(inworldVoiceCount !== null &&
    inworldVoiceCount >=
      INWORLD_WORKSPACE_VOICE_LIMIT * INWORLD_VOICES_WARN_RATIO
      ? [
          `  - ⚠️ Inworld voices: ${inworldVoiceCount.toLocaleString()} / ${INWORLD_WORKSPACE_VOICE_LIMIT.toLocaleString()}`,
        ]
      : []),
  ];
}
