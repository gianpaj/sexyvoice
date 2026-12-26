import { VOICE_CLONING_MODELS } from '@/lib/clone/constants';
import type {
  DailyStatsAudioFile,
  DailyStatsCallSession,
  DailyStatsCreditTransaction,
  DailyStatsProfile,
} from './queries';
import {
  isCompletedUserCall,
  isFreeUserCall,
  reduceAmountUsd,
  subtractDays,
} from './utils';

export const SIGNUP_CONVERSION_DAYS = 7;
export const SIGNUP_CONVERSION_AVERAGE_DAYS = 7;
export const LONG_AVERAGE_DAYS = 28;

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
  longAverage: number | null;
  movingAverage: number | null;
  payers: number;
  rate: number | null;
  signups: number;
}

function firstPaymentTimes(
  creditTransactions: ChartSources['creditTransactions'],
) {
  // The range starts before every signup in the chart, covering its first payment.
  const firstPayments = new Map<string, number>();
  for (const { created_at, type, user_id } of creditTransactions) {
    if (type !== 'purchase' && type !== 'topup') continue;
    const paidAt = Date.parse(created_at);
    if (paidAt < (firstPayments.get(user_id) ?? Number.POSITIVE_INFINITY)) {
      firstPayments.set(user_id, paidAt);
    }
  }

  return firstPayments;
}

export function buildSignupConversionRows(
  {
    profiles,
    creditTransactions,
  }: Pick<ChartSources, 'profiles' | 'creditTransactions'>,
  days: Pick<DailyChartRow, 'date' | 'profiles'>[],
): SignupConversionRow[] {
  const firstPayments = firstPaymentTimes(creditTransactions);
  const cohorts = days
    .slice(0, -SIGNUP_CONVERSION_DAYS)
    .map(({ date, profiles }) => ({ date, signups: profiles, payers: 0 }));
  const byDate = new Map(cohorts.map((row) => [row.date, row]));
  for (const { id, created_at } of profiles) {
    if (!created_at) continue;
    const cohort = byDate.get(utcDate(created_at));
    if (cohort && conversionTime(created_at, firstPayments.get(id)) !== null)
      cohort.payers++;
  }

  return cohorts.map((row, index) => {
    const weightedRate = (size: number) => {
      const start = index + 1 - size;
      if (start < 0) return null;
      let signups = 0;
      let payers = 0;
      for (const day of cohorts.slice(start, index + 1)) {
        signups += day.signups;
        payers += day.payers;
      }
      return signups ? payers / signups : null;
    };
    return {
      ...row,
      rate: weightedRate(1),
      movingAverage: weightedRate(SIGNUP_CONVERSION_AVERAGE_DAYS),
      longAverage: weightedRate(LONG_AVERAGE_DAYS),
    };
  });
}

function conversionTime(created: string, paidAt: number | undefined) {
  const signup = new Date(created);
  return paidAt !== undefined &&
    paidAt >= signup.getTime() &&
    paidAt <= subtractDays(signup, -SIGNUP_CONVERSION_DAYS).getTime()
    ? paidAt
    : null;
}

type Product = 'tts' | 'clone' | 'calls';
type Segment = Product | 'multiple' | 'none';
const segments: Segment[] = ['tts', 'clone', 'calls', 'multiple', 'none'];

export function buildProductConversions(
  {
    profiles,
    creditTransactions,
    audioFiles,
    calls,
  }: {
    profiles: ChartSources['profiles'];
    creditTransactions: ChartSources['creditTransactions'];
    audioFiles: Pick<DailyStatsAudioFile, 'user_id' | 'created_at' | 'model'>[];
    calls: Pick<
      DailyStatsCallSession,
      'user_id' | 'started_at' | 'status' | 'duration_seconds'
    >[];
  },
  today: Date,
) {
  const end = subtractDays(today, SIGNUP_CONVERSION_DAYS).getTime();
  const start = subtractDays(
    today,
    SIGNUP_CONVERSION_DAYS + LONG_AVERAGE_DAYS,
  ).getTime();
  const payments = firstPaymentTimes(creditTransactions);
  const users = new Map<
    string,
    { signup: number; cutoff: number; paid: boolean; products: Set<Product> }
  >();
  for (const { id, created_at } of profiles) {
    if (!created_at) continue;
    const signup = Date.parse(created_at);
    if (signup < start || signup >= end) continue;
    const payment = conversionTime(created_at, payments.get(id));
    users.set(id, {
      signup,
      cutoff:
        payment ??
        subtractDays(new Date(signup), -SIGNUP_CONVERSION_DAYS).getTime(),
      paid: payment !== null,
      products: new Set(),
    });
  }
  function record(id: string | null, time: string | null, product: Product) {
    const user = id && users.get(id);
    if (!(user && time)) return;
    const at = Date.parse(time);
    if (at >= user.signup && at < user.cutoff) user.products.add(product);
  }
  for (const file of audioFiles)
    record(
      file.user_id,
      file.created_at,
      VOICE_CLONING_MODELS.includes(file.model) ? 'clone' : 'tts',
    );
  for (const call of calls) {
    if (isCompletedUserCall(call))
      record(call.user_id, call.started_at, 'calls');
  }
  const rows = new Map(
    segments.map((segment) => [segment, { segment, signups: 0, payers: 0 }]),
  );
  for (const { products, paid } of users.values()) {
    const segment =
      products.size > 1
        ? 'multiple'
        : (products.values().next().value ?? 'none');
    const row = rows.get(segment)!;
    row.signups++;
    if (paid) row.payers++;
  }
  return Array.from(rows.values(), (row) => ({
    ...row,
    rate: row.signups ? row.payers / row.signups : null,
  }));
}

/** Trailing daily averages, starting with the first full window. */
export function movingAverages(
  totals: number[],
  windowDays: number,
): (number | null)[] {
  return totals.map((_, index) => {
    const end = index + 1;
    if (end < windowDays) return null;
    const sum = totals
      .slice(end - windowDays, end)
      .reduce((total, value) => total + value, 0);
    return sum / windowDays;
  });
}

/** Response of `GET /api/daily-stats/charts`. */
export interface ChartsResponse {
  /** Days in the Telegram report's baseline comparison. */
  baselineDays: number;
  days: DailyChartRow[];
  productConversions: ReturnType<typeof buildProductConversions>;
  signupConversions: SignupConversionRow[];
}
