// 'use client';

import {
  Calendar,
  FileAudio,
  Flame,
  Mic2,
  TrendingUp,
  Trophy,
  Type,
  Users,
  Zap,
} from 'lucide-react';
import Link from 'next/link';

import { HeaderStatic } from '@/components/header-static';
import { Button } from '@/components/ui/button';

interface PlatformWrappedStats {
  averageTextLength: number;
  daysSinceLaunch: number;
  longestTextCharacters: number;
  monthlyStats: Array<{
    month: string;
    audioCount: number;
    userCount: number;
    revenue: number;
  }>;
  netRevenue: number;
  platformLaunchDate: string;
  topVoices: Array<{
    name: string;
    count: number;
  }>;
  totalAudioFiles: number;
  totalCharactersGenerated: number;
  totalClonedAudioFiles: number;
  totalDurationSeconds: number;
  totalPaidUsers: number;
  totalRefunds: number;
  totalRevenue: number;
  totalUniqueVoicesUsed: number;
  totalUsers: number;
  totalVoiceClones: number;
}

function formatNumber(num: number): string {
  if (num >= 1_000_000) return `${(num / 1_000_000).toFixed(1)}M`;
  if (num >= 1000) return `${(num / 1000).toFixed(1)}K`;
  return num.toLocaleString();
}

function StatCard({
  title,
  value,
  subtitle,
  icon: Icon,
}: {
  title: string;
  value: string | number;
  subtitle?: string;
  icon: React.ElementType;
}) {
  return (
    <div className="group border-border bg-card hover:border-primary/50 hover:bg-secondary relative overflow-hidden rounded-2xl border p-6 transition-all duration-300">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-muted-foreground mb-1 flex items-center gap-2 text-sm">
            <Icon className="size-4" />
            {title}
          </p>
          <div className="text-foreground text-4xl font-bold tracking-tight">
            {value}
          </div>
          {subtitle && (
            <p className="text-muted-foreground mt-2 text-xs">{subtitle}</p>
          )}
        </div>
      </div>
      <div className="bg-primary/5 pointer-events-none absolute -top-4 -right-4 size-24 rounded-full transition-transform duration-500 group-hover:scale-150" />
    </div>
  );
}

function HeroSection({ stats }: { stats: PlatformWrappedStats }) {
  return (
    <section className="border-border bg-card relative overflow-hidden rounded-3xl border">
      <div className="bg-radial-tr-via from-brand-purple/20 to-brand-red/20 absolute inset-0 via-transparent" />
      <div className="bg-radial-bl-via from-chart-2/10 absolute inset-0 via-transparent to-transparent" />

      <div className="relative px-8 py-16 md:px-16 md:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <div className="border-primary/30 bg-primary/10 text-primary mb-6 inline-flex items-center gap-2 rounded-full border px-4 py-1.5 text-sm font-semibold">
            <Mic2 className="size-4" />
            Platform Year in Review
          </div>

          <h1 className="text-foreground mb-4 text-5xl font-bold tracking-tight md:text-7xl">
            2025 Wrapped
          </h1>

          <p className="text-muted-foreground mb-2 text-xl">SexyVoice.ai</p>
          <p className="text-muted-foreground mb-12">
            A year of expressive voices
          </p>

          <div className="grid grid-cols-2 gap-8 md:gap-16">
            <div className="text-center">
              <div className="text-foreground text-4xl font-bold md:text-6xl">
                {formatNumber(stats.totalAudioFiles)}
              </div>
              <div className="text-muted-foreground mt-2 text-sm tracking-wider uppercase">
                Audio Files
              </div>
            </div>
            <div className="text-center">
              <div className="text-foreground text-4xl font-bold md:text-6xl">
                {formatNumber(stats.totalUsers)}
              </div>
              <div className="text-muted-foreground mt-2 text-sm tracking-wider uppercase">
                Users
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

function TopVoicesSection({ stats }: { stats: PlatformWrappedStats }) {
  if (stats.topVoices.length === 0) return null;

  const maxCount = Math.max(...stats.topVoices.map((v) => v.count));

  return (
    <section className="border-border bg-card rounded-3xl border p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="bg-brand-purple/10 flex size-10 items-center justify-center rounded-xl">
          <Trophy className="text-brand-purple size-5" />
        </div>
        <h2 className="text-foreground text-xl font-semibold">Top Voices</h2>
      </div>

      <div className="space-y-4">
        {stats.topVoices.map((voice, index) => (
          <div className="group" key={voice.name}>
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-3">
                <span
                  className={`flex size-8 items-center justify-center rounded-lg text-sm font-bold ${
                    index === 0
                      ? 'bg-brand-purple/90 text-primary-foreground'
                      : 'bg-secondary text-foreground'
                  }`}
                >
                  {index + 1}
                </span>
                <span className="text-foreground font-medium capitalize">
                  {voice.name}
                </span>
              </div>
              <span className="text-muted-foreground text-sm">
                {formatNumber(voice.count)} uses
              </span>
            </div>
            <div className="bg-secondary h-2 overflow-hidden rounded-full">
              <div
                className="bg-brand-purple/80 h-full rounded-full transition-all duration-700"
                style={{ width: `${(voice.count / maxCount) * 100}%` }}
              />
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

function MonthlyGrowthSection({ stats }: { stats: PlatformWrappedStats }) {
  if (stats.monthlyStats.length === 0) return null;

  const maxAudio = Math.max(...stats.monthlyStats.map((m) => m.audioCount));

  return (
    <section className="border-border bg-card rounded-3xl border p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="bg-chart-2/10 flex size-10 items-center justify-center rounded-xl">
          <TrendingUp className="text-chart-2/80 size-5" />
        </div>
        <h2 className="text-foreground text-xl font-semibold">
          Monthly Growth
        </h2>
      </div>

      <div className="space-y-3">
        {stats.monthlyStats.map((month) => (
          <div
            className="group flex items-center gap-1 md:gap-4"
            key={month.month}
          >
            <span className="text-muted-foreground w-18 shrink-0 text-xs">
              {month.month}
            </span>
            <div className="bg-secondary h-3 flex-1 overflow-hidden rounded-full">
              <div
                className="bg-chart-2/70 h-full rounded-full transition-all duration-500"
                style={{
                  width: `${maxAudio > 0 ? (month.audioCount / maxAudio) * 100 : 0}%`,
                }}
              />
            </div>
            <span className="text-foreground w-12 text-right text-xs font-medium">
              {formatNumber(month.audioCount)}
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function CTASection() {
  return (
    <section className="bg-primary relative overflow-hidden rounded-3xl p-8 md:p-12">
      <div className="bg-radial-tr-via from-brand-purple absolute inset-0 via-transparent to-transparent" />

      <div className="relative text-center">
        <h2 className="text-primary-foreground mb-3 text-2xl font-bold md:text-3xl">
          Ready to create your own voice?
        </h2>
        <p className="text-primary-foreground/80 mb-6">
          Join thousands of creators using SexyVoice.ai
        </p>
        <Button
          asChild
          className="bg-background text-foreground hover:bg-background/90 font-semibold"
          size="lg"
        >
          <Link href="/en/signup" prefetch={false}>
            Get Started Free
          </Link>
        </Button>
      </div>
    </section>
  );
}

const launchDate = new Date('2025-04-25');
const daysSinceLaunch = Math.floor(
  (Date.now() - launchDate.getTime()) / (1000 * 60 * 60 * 24),
);
const PLATFORM_LAUNCH_MONTH_LABEL = 'Apr 2025';

const stats = {
  averageTextLength: 615,
  daysSinceLaunch,
  longestTextCharacters: 8206,
  monthlyStats: [
    { audioCount: 150, month: 'Apr 2025', revenue: 0, userCount: 39 },
    { audioCount: 372, month: 'May 2025', revenue: 0, userCount: 205 },
    { audioCount: 1182, month: 'Jun 2025', revenue: 5, userCount: 609 },
    { audioCount: 4587, month: 'Jul 2025', revenue: 50, userCount: 1226 },
    { audioCount: 3614, month: 'Aug 2025', revenue: 494, userCount: 936 },
    { audioCount: 3625, month: 'Sep 2025', revenue: 399, userCount: 1099 },
    { audioCount: 7062, month: 'Oct 2025', revenue: 868, userCount: 2000 },
    { audioCount: 10_844, month: 'Nov 2025', revenue: 1584.6, userCount: 2288 },
    { audioCount: 7317, month: 'Dec 2025', revenue: 1419, userCount: 2754 },
  ],
  netRevenue: 4819.6,
  platformLaunchDate: '2025-04-25',
  topVoices: [
    { count: 14_999, name: 'zephyr' },
    { count: 6870, name: 'tara' },
    { count: 4867, name: 'kore' },
    { count: 2908, name: 'sulafat' },
    { count: 2391, name: 'gacrux' },
  ],
  totalAudioFiles: 38_765,
  totalCharactersGenerated: 23_848_157,
  totalClonedAudioFiles: 368,
  totalDurationSeconds: 54_323.691_367_347_41,
  totalPaidUsers: 185,
  totalRefunds: 97.4,
  totalRevenue: 4917,
  totalUniqueVoicesUsed: 18,
  totalUsers: 11_171,
  totalVoiceClones: 2,
};

export function PlatformWrappedClient() {
  return (
    <div className="bg-background min-h-screen">
      <HeaderStatic />
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 md:py-16">
        {/* Hero Section */}
        <HeroSection stats={stats} />

        {/* Featured Cards */}
        <div className="grid gap-6 md:grid-cols-2">
          <TopVoicesSection stats={stats} />
          <MonthlyGrowthSection stats={stats} />
        </div>

        {/* Core Stats Grid */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <StatCard
            icon={FileAudio}
            subtitle="Generated on the platform"
            title="Total Audio Files"
            value={formatNumber(stats.totalAudioFiles)}
          />
          <StatCard
            icon={Users}
            subtitle="Creators on the platform"
            title="Total Users"
            value={formatNumber(stats.totalUsers)}
          />
          <StatCard
            icon={Type}
            subtitle="Total characters spoken"
            title="Characters Generated"
            value={formatNumber(stats.totalCharactersGenerated)}
          />
          <StatCard
            icon={Zap}
            subtitle="Generated with cloned voices"
            title="Cloned Audio Files"
            value={formatNumber(stats.totalClonedAudioFiles)}
          />
        </div>

        {/* Fun Stats */}
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <StatCard
            icon={Flame}
            subtitle="Characters in one generation"
            title="Longest Text"
            value={formatNumber(stats.longestTextCharacters)}
          />
          <StatCard
            icon={Type}
            subtitle="Characters per generation"
            title="Avg Text Length"
            value={formatNumber(stats.averageTextLength)}
          />
          <StatCard
            icon={Users}
            subtitle="Customers who paid"
            title="Paid Users"
            value={formatNumber(stats.totalPaidUsers)}
          />
          <StatCard
            icon={Calendar}
            subtitle={`${stats.daysSinceLaunch} days ago`}
            title="Platform Launch"
            value={PLATFORM_LAUNCH_MONTH_LABEL}
          />
        </div>

        {/* CTA Section */}
        <CTASection />

        {/* Footer */}
        <footer className="pt-8 text-center">
          <p className="text-muted-foreground text-sm">
            SexyVoice.ai — Expressive Voices, Limitless Possibilities
          </p>
        </footer>
      </div>
    </div>
  );
}
