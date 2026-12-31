import { NextResponse } from 'next/server';

import { APIErrorResponse } from '@/lib/error-ts';
import { createAdminClient } from '@/lib/supabase/admin';
import { getAudioCounts } from '@/lib/supabase/audio-counts';
import { PAGE_SIZE, readAllRows } from '@/lib/supabase/read-all-rows.mts';
import { getSignupCounts, utcMonthKey } from '@/lib/supabase/signup-counts';

interface CreditTransaction {
  created_at: string;
  id: string;
  metadata: {
    dollarAmount?: number;
  } | null;
}

interface PlatformWrappedStats {
  averageTextLength: number;
  daysSinceLaunch: number;

  // Fun stats
  longestTextCharacters: number;

  // Monthly activity
  monthlyStats: Array<{
    month: string;
    audioCount: number;
    userCount: number;
    revenue: number;
  }>;
  netRevenue: number;

  // Platform age
  platformLaunchDate: string;
  // Top voices
  topVoices: Array<{
    name: string;
    count: number;
  }>;
  // Core stats
  totalAudioFiles: number;
  totalCharactersGenerated: number;
  totalClonedAudioFiles: number;
  totalDurationSeconds: number;
  totalPaidUsers: number;
  totalRefunds: number;

  // Revenue stats
  totalRevenue: number;
  totalUniqueVoicesUsed: number;

  // User stats
  totalUsers: number;

  // Voice stats
  totalVoiceClones: number;

  voiceCoverage: string;
}

const PLATFORM_LAUNCH_DATE = '2025-04-25';

function fetchRetainedVoices(supabase: ReturnType<typeof createAdminClient>) {
  return readAllRows('voice usage', (afterId) => {
    const query = supabase
      .from('audio_files')
      .select('id, voice_id, voices(name)')
      .order('id')
      .limit(PAGE_SIZE);
    return afterId ? query.gt('id', afterId) : query;
  });
}

function calculateTopVoices(
  audioFiles: Awaited<ReturnType<typeof fetchRetainedVoices>>,
  limit = 5,
) {
  const voiceCounts = new Map<string, { name: string; count: number }>();
  for (const audio of audioFiles) {
    const voiceName = audio.voices?.name;
    if (voiceName && voiceName !== 'Cloned voice') {
      const existing = voiceCounts.get(voiceName);
      if (existing) {
        existing.count += 1;
      } else {
        voiceCounts.set(voiceName, { count: 1, name: voiceName });
      }
    }
  }
  return [...voiceCounts.values()]
    .sort((a, b) => b.count - a.count)
    .slice(0, limit);
}

function calculateMonthlyStats(
  monthlyAudio: Awaited<ReturnType<typeof getAudioCounts>>['monthly'],
  monthlyUsers: Map<string, number>,
  creditTransactions: CreditTransaction[],
) {
  const monthlyRevenue = new Map<string, number>();

  for (const transaction of creditTransactions) {
    if (transaction.created_at && transaction.metadata) {
      const { dollarAmount } = transaction.metadata;
      if (typeof dollarAmount === 'number') {
        const monthKey = utcMonthKey(transaction.created_at);
        monthlyRevenue.set(
          monthKey,
          (monthlyRevenue.get(monthKey) ?? 0) + dollarAmount,
        );
      }
    }
  }

  // Get all unique months and sort them
  const allMonths = new Set([
    ...monthlyAudio.keys(),
    ...monthlyUsers.keys(),
    ...monthlyRevenue.keys(),
  ]);
  const sortedMonths = [...allMonths].sort((a, b) => a.localeCompare(b));

  // Take last 12 months
  const last12Months = sortedMonths.slice(-12);

  return last12Months.map((monthKey) => {
    const date = new Date(`${monthKey}-01`);
    const monthName = date.toLocaleDateString('en-US', {
      month: 'short',
      timeZone: 'UTC',
      year: 'numeric',
    });
    return {
      audioCount: monthlyAudio.get(monthKey)?.files ?? 0,
      month: monthName,
      revenue: monthlyRevenue.get(monthKey) ?? 0,
      userCount: monthlyUsers.get(monthKey) ?? 0,
    };
  });
}

function calculateRevenueStats(creditTransactions: CreditTransaction[]) {
  let totalRevenue = 0;
  let totalRefunds = 0;

  for (const transaction of creditTransactions) {
    if (transaction.metadata) {
      const { dollarAmount } = transaction.metadata;
      if (typeof dollarAmount === 'number') {
        if (dollarAmount < 0) {
          totalRefunds += Math.abs(dollarAmount);
        } else {
          totalRevenue += dollarAmount;
        }
      }
    }
  }

  return {
    netRevenue: totalRevenue - totalRefunds,
    totalRefunds,
    totalRevenue,
  };
}

export async function GET() {
  try {
    const isProd = process.env.NODE_ENV === 'production';

    if (isProd) {
      return APIErrorResponse('Unauthorized', 401);
    }

    const supabase = createAdminClient();

    // Fetch data - paginated queries run separately, others in parallel
    const [
      audio,
      retainedVoices,
      signups,
      voicesResult,
      paidUsersResult,
      creditTransactionsResult,
    ] = await Promise.all([
      getAudioCounts(supabase, { p_include_internal: true }),
      fetchRetainedVoices(supabase),
      getSignupCounts(supabase),
      // All cloned voices (non-public) - unlikely to exceed 1000
      supabase.from('voices').select('id').eq('is_public', false),
      // Users with payment transactions
      supabase
        .from('credit_transactions')
        .select('user_id')
        .in('type', ['purchase', 'topup']),
      // All credit transactions for revenue calculation
      supabase
        .from('credit_transactions')
        .select('id, created_at, metadata')
        .in('type', ['purchase', 'topup', 'refund']),
    ]);

    if (voicesResult.error) throw voicesResult.error;
    if (paidUsersResult.error) throw paidUsersResult.error;
    if (creditTransactionsResult.error) throw creditTransactionsResult.error;

    const userVoices = voicesResult.data ?? [];
    const paidTransactions = paidUsersResult.data ?? [];
    const creditTransactions = (creditTransactionsResult.data ??
      []) as CreditTransaction[];

    // Calculate stats
    const topVoices = calculateTopVoices(retainedVoices);
    const revenueStats = calculateRevenueStats(creditTransactions);
    const monthlyStats = calculateMonthlyStats(
      audio.monthly,
      signups.monthly,
      creditTransactions,
    );

    // Unique paid users
    const uniquePaidUsers = new Set(paidTransactions.map((t) => t.user_id))
      .size;

    // Platform age
    const launchDate = new Date(PLATFORM_LAUNCH_DATE);
    const daysSinceLaunch = Math.floor(
      (Date.now() - launchDate.getTime()) / (1000 * 60 * 60 * 24),
    );

    const stats: PlatformWrappedStats = {
      ...audio.totals,
      voiceCoverage: 'retained files only',
      totalUniqueVoicesUsed: new Set(
        retainedVoices.map((row) => row.voice_id).filter(Boolean),
      ).size,
      totalPaidUsers: uniquePaidUsers,
      totalUsers: signups.count,
      totalVoiceClones: userVoices.length,
      ...revenueStats,
      daysSinceLaunch,
      monthlyStats,
      platformLaunchDate: PLATFORM_LAUNCH_DATE,
      topVoices,
    };

    // Cache for 5 minutes
    return NextResponse.json(stats, {
      headers: {
        'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
      },
    });
  } catch (error) {
    console.error('Error fetching platform wrapped stats:', error);
    return APIErrorResponse('Failed to fetch platform stats', 500);
  }
}
