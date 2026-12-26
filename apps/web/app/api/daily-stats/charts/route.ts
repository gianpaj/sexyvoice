import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';

import { APIErrorResponse } from '@/lib/error-ts';
import { createAdminClient } from '@/lib/supabase/admin';
import {
  getTelegramBotToken,
  TELEGRAM_ADMIN_CHAT_ID,
  verifyTelegramInitData,
} from '@/lib/telegram';
import {
  buildDailyChartRows,
  buildProductConversions,
  buildSignupConversionRows,
  type ChartsResponse,
  LONG_AVERAGE_DAYS,
  SIGNUP_CONVERSION_DAYS,
} from '../charts';
import {
  getAudioFilesInRange,
  getCallSessionsInRange,
  getCreditTransactionsInRange,
  getInternalUserIds,
  getProfilesInRange,
} from '../queries';
import {
  CHART_DAYS,
  ROLLING_WINDOW_DAYS,
  startOfDay,
  subtractDays,
} from '../utils';

/**
 * Daily totals for the report's charts Mini App, up to yesterday, excluding
 * internal users. The Mini App authenticates with Telegram init data:
 * `Authorization: tma <init data>`.
 */
export async function GET(request: NextRequest) {
  const botToken = getTelegramBotToken();
  const initData = request.headers
    .get('authorization')
    ?.match(/^tma (.+)$/)?.[1];
  const userId =
    botToken && initData ? verifyTelegramInitData(initData, botToken) : null;
  if (userId !== TELEGRAM_ADMIN_CHAT_ID) {
    return APIErrorResponse('Unauthorized', 401);
  }

  const supabase = createAdminClient();
  const today = startOfDay(new Date());
  const historyDays = CHART_DAYS + LONG_AVERAGE_DAYS - 1;
  const start = subtractDays(today, historyDays);
  const usageStart = subtractDays(
    today,
    LONG_AVERAGE_DAYS + SIGNUP_CONVERSION_DAYS,
  );
  const internalUserIds = await getInternalUserIds(supabase);
  const [audioFiles, calls, creditTransactions, profiles] = await Promise.all([
    getAudioFilesInRange(supabase, usageStart, today, internalUserIds),
    getCallSessionsInRange(supabase, usageStart, today, internalUserIds),
    getCreditTransactionsInRange(supabase, start, today, internalUserIds),
    getProfilesInRange(supabase, start, today, internalUserIds),
  ]);

  const sources = { audioFiles, calls, creditTransactions, profiles };
  const days = buildDailyChartRows(sources, start, historyDays);
  return NextResponse.json<ChartsResponse>(
    {
      baselineDays: ROLLING_WINDOW_DAYS,
      days: days.slice(-CHART_DAYS),
      productConversions: buildProductConversions(sources, today),
      signupConversions: buildSignupConversionRows(sources, days).slice(
        LONG_AVERAGE_DAYS - 1,
      ),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
