import { VOICE_CLONING_MODELS } from '@/lib/clone/constants';
import type {
  DailyStatsAudioFile,
  DailyStatsCallSession,
  DailyStatsCreditTransaction,
  DailyStatsProfile,
} from './queries';
import { isFreeUserCall, reduceAmountUsd, subtractDays } from './utils';

export const SIGNUP_CONVERSION_DAYS = 7;
export const SIGNUP_CONVERSION_AVERAGE_DAYS = 7;

/** One UTC day of the charts Mini App. */
export interface DailyChartRow {
  /** Audio files from models other than voice cloning. */
  audio: number;
  callMinutes: number;
  calls: number;
  /** Audio files from voice cloning models. */
  clonedAudio: number;
  /** `YYYY-MM-DD`. */
  date: string;
  freeCallMinutes: number;
  freeCalls: number;
  paidCallMinutes: number;
  paidCalls: number;
  profiles: number;
  /** The report's revenue: `dollarAmount` of purchases, top-ups and refunds. */
  revenueUsd: number;
}

export interface ChartSources {
  audioFiles: Pick<DailyStatsAudioFile, 'created_at' | 'model'>[];
  calls: Pick<
    DailyStatsCallSession,
    'duration_seconds' | 'free_call' | 'started_at'
  >[];
  creditTransactions: Pick<
    DailyStatsCreditTransaction,
    'created_at' | 'metadata' | 'type' | 'user_id'
  >[];
  profiles: Pick<DailyStatsProfile, 'created_at' | 'id'>[];
}

const utcDate = (timestamp: string | Date) =>
  new Date(timestamp).toISOString().slice(0, 10);

const round = (value: number, decimals: number) =>
  Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Totals per UTC day from `start`, with zeros for days without activity. */
export function buildDailyChartRows(
  sources: ChartSources,
  start: Date,
  days: number,
): DailyChartRow[] {
  const rows = Array.from({ length: days }, (_, i) => ({
    audio: 0,
    clonedAudio: 0,
    date: utcDate(subtractDays(start, -i)),
    freeCallSeconds: 0,
    freeCalls: 0,
    paidCallSeconds: 0,
    paidCalls: 0,
    profiles: 0,
    revenueUsd: 0,
  }));
  const rowsByDate = new Map(rows.map((row) => [row.date, row]));
  const rowFor = (timestamp: string | null) =>
    timestamp ? rowsByDate.get(utcDate(timestamp)) : undefined;

  for (const call of sources.calls) {
    const row = rowFor(call.started_at);
    if (!row) continue;
    if (isFreeUserCall(call)) {
      row.freeCalls += 1;
      row.freeCallSeconds += call.duration_seconds;
    } else {
      row.paidCalls += 1;
      row.paidCallSeconds += call.duration_seconds;
    }
  }
  for (const file of sources.audioFiles) {
    const row = rowFor(file.created_at);
    if (row) {
      if (VOICE_CLONING_MODELS.includes(file.model)) row.clonedAudio += 1;
      else row.audio += 1;
    }
  }
  for (const profile of sources.profiles) {
    const row = rowFor(profile.created_at);
    if (row) row.profiles += 1;
  }
  for (const transaction of sources.creditTransactions) {
    const row = rowFor(transaction.created_at);
    if (row) row.revenueUsd = reduceAmountUsd(row.revenueUsd, transaction);
  }

  return rows.map(({ freeCallSeconds, paidCallSeconds, ...row }) => ({
    ...row,
    callMinutes: round((freeCallSeconds + paidCallSeconds) / 60, 1),
    calls: row.freeCalls + row.paidCalls,
    freeCallMinutes: freeCallSeconds / 60,
    paidCallMinutes: paidCallSeconds / 60,
    revenueUsd: round(row.revenueUsd, 2),
  }));
}

export interface SignupConversionRow {
  date: string;
  movingAverage: number | null;
  rate: number | null;
}

/** First payments by signup day, for cohorts with a full conversion window. */
export function buildSignupConversionRows(
  {
    creditTransactions,
    profiles,
  }: Pick<ChartSources, 'creditTransactions' | 'profiles'>,
  days: Pick<DailyChartRow, 'date' | 'profiles'>[],
): SignupConversionRow[] {
  const cohorts = days
    .slice(0, -SIGNUP_CONVERSION_DAYS)
    .map(({ date, profiles }) => ({ date, profiles, converted: 0 }));
  const cohortsByDate = new Map(cohorts.map((cohort) => [cohort.date, cohort]));

  // The range starts before every signup in the chart, covering its first payment.
  const firstPayments = new Map<string, number>();
  for (const { created_at, type, user_id } of creditTransactions) {
    if (type !== 'purchase' && type !== 'topup') continue;
    const paidAt = Date.parse(created_at);
    if (paidAt < (firstPayments.get(user_id) ?? Number.POSITIVE_INFINITY)) {
      firstPayments.set(user_id, paidAt);
    }
  }

  for (const profile of profiles) {
    const paidAt = firstPayments.get(profile.id);
    if (!profile.created_at || paidAt === undefined) continue;
    const cohort = cohortsByDate.get(utcDate(profile.created_at));
    const signup = new Date(profile.created_at);
    const deadline = subtractDays(signup, -SIGNUP_CONVERSION_DAYS);
    if (cohort && paidAt >= signup.getTime() && paidAt <= deadline.getTime()) {
      cohort.converted += 1;
    }
  }

  return cohorts.map(({ date, profiles, converted }, index) => {
    const windowStart = index + 1 - SIGNUP_CONVERSION_AVERAGE_DAYS;
    const window = windowStart < 0 ? [] : cohorts.slice(windowStart, index + 1);
    const signups = window.reduce((sum, cohort) => sum + cohort.profiles, 0);
    const conversions = window.reduce(
      (sum, cohort) => sum + cohort.converted,
      0,
    );
    return {
      date,
      rate: profiles > 0 ? converted / profiles : null,
      movingAverage: signups > 0 ? conversions / signups : null,
    };
  });
}

function average(totals: number[]): number {
  if (totals.length === 0) return 0;
  return totals.reduce((sum, total) => sum + total, 0) / totals.length;
}

/** Average over the report window ending yesterday. */
export function baselineAverage(
  totals: number[],
  baselineDays: number,
): number {
  return average(totals.slice(-baselineDays));
}

/** Trailing daily averages, starting with the first full window. */
export function movingAverages(
  totals: number[],
  windowDays: number,
): (number | null)[] {
  return totals.map((_, index) => {
    const end = index + 1;
    return end < windowDays
      ? null
      : average(totals.slice(end - windowDays, end));
  });
}

/** Response of `GET /api/daily-stats/charts`. */
export interface ChartsResponse {
  /** Days in the report average for revenue, audio files and new profiles. */
  baselineDays: number;
  days: DailyChartRow[];
  signupConversions: SignupConversionRow[];
}
