import {
  Calendar,
  FileAudio,
  Mic2,
  Phone,
  TrendingUp,
  Trophy,
  Type,
  Users,
  Zap,
} from 'lucide-react';
import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';

import { HeaderStatic } from '@/components/header-static';
import { Button } from '@/components/ui/button';

type PlatformWrappedStats = typeof stats;

interface MonthlyBar {
  breakdown?: string;
  label: string;
  secondaryValue?: number;
  value: number;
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
  const t = useTranslations('wrapped');
  const dateFormat = new Intl.DateTimeFormat(useLocale(), {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  });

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
            {t('title', { year: WRAPPED_YEAR })}
          </h1>

          <p className="text-muted-foreground mb-2 text-xl">SexyVoice.ai</p>
          <p className="text-muted-foreground mb-12">
            {dateFormat.formatRange(periodStart, periodEnd)} UTC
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
                {t('newUsers')}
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

function MonthlyBars({
  rows,
  formatValue,
}: {
  rows: MonthlyBar[];
  formatValue: (value: number) => string;
}) {
  const max = Math.max(1, ...rows.map((row) => row.value));

  return (
    <ol className="space-y-3">
      {rows.map(({ label, value, secondaryValue = 0, breakdown }) => (
        <li className="flex items-center gap-2 sm:gap-4" key={label}>
          <span className="text-muted-foreground w-20 shrink-0 text-xs">
            {label}
          </span>
          <div
            aria-hidden="true"
            className="bg-secondary flex h-3 min-w-0 flex-1 overflow-hidden rounded-full"
            title={breakdown}
          >
            <div
              className="bg-chart-2/80 h-full"
              style={{ width: `${((value - secondaryValue) / max) * 100}%` }}
            />
            {secondaryValue > 0 && (
              <div
                className="bg-chart-3 h-full"
                style={{ width: `${(secondaryValue / max) * 100}%` }}
              />
            )}
          </div>
          <span className="text-foreground w-12 text-right text-xs font-medium tabular-nums">
            {formatValue(value)}
          </span>
          {breakdown && <span className="sr-only">{breakdown}</span>}
        </li>
      ))}
    </ol>
  );
}

function MonthlyAudioSection({ rows }: { rows: MonthlyBar[] }) {
  const t = useTranslations('wrapped');

  return (
    <section className="border-border bg-card rounded-3xl border p-8">
      <div className="mb-4 flex items-center gap-3">
        <div className="bg-chart-2/10 flex size-10 items-center justify-center rounded-xl">
          <TrendingUp className="text-chart-2/80 size-5" />
        </div>
        <h2 className="text-foreground text-xl font-semibold">
          {t('monthlyAudio')}
        </h2>
      </div>
      <div className="text-muted-foreground mb-4 flex flex-wrap gap-x-4 gap-y-2 text-xs">
        <span className="inline-flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="bg-chart-2/80 size-2 rounded-full"
          />
          {t('catalogVoices')}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span aria-hidden="true" className="bg-chart-3 size-2 rounded-full" />
          {t('clonedVoices')}
        </span>
      </div>
      <MonthlyBars formatValue={formatNumber} rows={rows} />
    </section>
  );
}

function VoiceCallsSection({ rows }: { rows: MonthlyBar[] }) {
  const t = useTranslations('wrapped');
  const hourFormat = new Intl.NumberFormat(useLocale(), {
    maximumFractionDigits: 1,
  });
  const formatHours = (seconds: number) => hourFormat.format(seconds / 3600);
  const totalSeconds = rows.reduce((sum, row) => sum + row.value, 0);

  return (
    <section className="border-border bg-card rounded-3xl border p-8">
      <div className="mb-6 flex items-center gap-3">
        <div className="bg-brand-purple/10 flex size-10 items-center justify-center rounded-xl">
          <Phone className="text-brand-purple size-5" />
        </div>
        <h2 className="text-foreground text-xl font-semibold">
          {t('voiceCalls')}
        </h2>
      </div>
      <div className="grid gap-6 md:grid-cols-2 md:gap-12">
        <dl className="grid content-start gap-5 sm:grid-cols-2 md:grid-cols-1">
          <div className="flex flex-col-reverse gap-1">
            <dt className="text-muted-foreground text-sm">
              {t('hoursInConversation')}
            </dt>
            <dd className="text-foreground text-4xl font-bold tracking-tight tabular-nums">
              {formatHours(totalSeconds)}
            </dd>
          </div>
          <div className="flex flex-col-reverse gap-1">
            <dt className="text-muted-foreground text-sm">
              {t('completedCalls')}
            </dt>
            <dd className="text-foreground text-4xl font-bold tracking-tight tabular-nums">
              {hourFormat.format(stats.totalCompletedCalls)}
            </dd>
          </div>
        </dl>
        <div>
          <h3 className="text-foreground mb-4 text-sm font-medium">
            {t('monthlyCallHours')}
          </h3>
          <MonthlyBars formatValue={formatHours} rows={rows} />
        </div>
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

export const WRAPPED_YEAR = 2026;
const periodStart = new Date(Date.UTC(WRAPPED_YEAR, 0, 1));
const periodEnd = new Date(Date.UTC(WRAPPED_YEAR, 11, 10));
const launchDate = new Date('2025-04-25T00:00:00Z');
const daysSinceLaunch =
  (periodEnd.getTime() - launchDate.getTime()) / (1000 * 60 * 60 * 24);
const PLATFORM_LAUNCH_MONTH_LABEL = 'Apr 2025';

// Production snapshot through Dec 10 UTC. Usage events fill in audio rows
// removed by retention. The voice ranking includes only public voices.
// Call totals use completed sessions over 10 seconds, grouped by start month.
const stats = {
  averageTextLength: 470,
  monthlyStats: [
    {
      audioCount: 3966,
      callSeconds: 58_252,
      clonedCount: 219,
      month: '2026-01',
    },
    {
      audioCount: 2065,
      callSeconds: 259_860,
      clonedCount: 677,
      month: '2026-02',
    },
    {
      audioCount: 4475,
      callSeconds: 59_204,
      clonedCount: 1342,
      month: '2026-03',
    },
    {
      audioCount: 8594,
      callSeconds: 35_223,
      clonedCount: 2445,
      month: '2026-04',
    },
    {
      audioCount: 6255,
      callSeconds: 39_969,
      clonedCount: 2120,
      month: '2026-05',
    },
    {
      audioCount: 9411,
      callSeconds: 95_092,
      clonedCount: 807,
      month: '2026-06',
    },
    {
      audioCount: 13_761,
      callSeconds: 97_346,
      clonedCount: 1120,
      month: '2026-07',
    },
    {
      audioCount: 11_294,
      callSeconds: 88_879,
      clonedCount: 951,
      month: '2026-08',
    },
    {
      audioCount: 11_173,
      callSeconds: 135_340,
      clonedCount: 541,
      month: '2026-09',
    },
    {
      audioCount: 11_218,
      callSeconds: 141_333,
      clonedCount: 632,
      month: '2026-10',
    },
    {
      audioCount: 11_718,
      callSeconds: 136_253,
      clonedCount: 773,
      month: '2026-11',
    },
    {
      audioCount: 3587,
      callSeconds: 47_308,
      clonedCount: 146,
      month: '2026-12',
    },
  ],
  topVoices: [
    { count: 24_397, name: 'achernar' },
    { count: 10_104, name: 'aoede' },
    { count: 5898, name: 'zephyr' },
    { count: 5612, name: 'eve' },
    { count: 4762, name: 'callirrhoe' },
  ],
  totalAudioFiles: 97_517,
  totalCatalogVoicesUsed: 38,
  totalCharactersGenerated: 45_881_134,
  totalClonedAudioFiles: 11_773,
  totalCompletedCalls: 6669,
  totalPaidUsers: 544,
  totalUsers: 33_886,
};

export function PlatformWrappedClient() {
  const locale = useLocale();
  const t = useTranslations('wrapped');
  const monthFormat = new Intl.DateTimeFormat(locale, {
    month: 'short',
    timeZone: 'UTC',
  });
  const dayFormat = new Intl.DateTimeFormat(locale, {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
  const months = stats.monthlyStats.map((row) => {
    const monthStart = new Date(`${row.month}-01T00:00:00Z`);
    const label =
      monthStart.getUTCMonth() === periodEnd.getUTCMonth()
        ? dayFormat.formatRange(monthStart, periodEnd)
        : monthFormat.format(monthStart);
    return { ...row, label };
  });

  return (
    <div className="bg-background min-h-screen">
      <HeaderStatic />
      <div className="mx-auto max-w-5xl space-y-6 px-4 py-10 md:py-16">
        {/* Hero Section */}
        <HeroSection stats={stats} />

        {/* Featured Cards */}
        <div className="grid gap-6 md:grid-cols-2">
          <TopVoicesSection stats={stats} />
          <MonthlyAudioSection
            rows={months.map(({ audioCount, clonedCount, label }) => ({
              breakdown: t('audioBreakdown', {
                catalog: audioCount - clonedCount,
                cloned: clonedCount,
              }),
              label,
              secondaryValue: clonedCount,
              value: audioCount,
            }))}
          />
        </div>

        <VoiceCallsSection
          rows={months.map(({ callSeconds, label }) => ({
            label,
            value: callSeconds,
          }))}
        />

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
            title={t('newUsers')}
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
            icon={Mic2}
            title={t('catalogVoicesUsed')}
            value={formatNumber(stats.totalCatalogVoicesUsed)}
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
            subtitle={t('sinceLaunch', { days: daysSinceLaunch })}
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
