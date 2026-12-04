'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  ReferenceLine,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';

import {
  baselineAverage,
  type ChartsResponse,
  type DailyChartRow,
  movingAverages,
  SIGNUP_CONVERSION_AVERAGE_DAYS,
  SIGNUP_CONVERSION_DAYS,
  type SignupConversionRow,
} from '@/app/api/daily-stats/charts';
import {
  type ChartConfig,
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
} from '@/components/ui/chart';

type Metric = Exclude<keyof DailyChartRow, 'date'>;

interface ChartSpec {
  format: (value: number) => string;
  heightClassName?: string;
  movingAverageDays?: number;
  /** Stacked bottom to top. */
  series: { color: string; key: Metric; label: string }[];
  showSeriesAverages?: boolean;
  title: string;
  tooltip?: (props: TooltipContentProps) => React.ReactNode;
  totalKey?: Metric;
}

const formatNumber = (value: number) =>
  value.toLocaleString('en', { maximumFractionDigits: 1 });

const formatUsd = (value: number) =>
  `$${value.toLocaleString('en', { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`;

const formatPercent = (value: number) =>
  value.toLocaleString('en', { maximumFractionDigits: 1, style: 'percent' });

function formattedTooltip(format: (value: number) => string) {
  return ({ active, label, payload }: TooltipContentProps) => (
    <ChartTooltipContent
      active={active}
      label={label}
      payload={payload.map((item) => ({
        ...item,
        value: typeof item.value === 'number' ? format(item.value) : undefined,
      }))}
    />
  );
}

const conversionTooltip = formattedTooltip(formatPercent);

const freeUsersSeries = { color: 'var(--chart-1)', label: 'Free users' };
const payingUsersSeries = { color: 'var(--chart-2)', label: 'Paying users' };
const CALL_MOVING_AVERAGE_DAYS = 7;

const movingAverageLine = {
  activeDot: false,
  dot: false,
  isAnimationActive: false,
  strokeDasharray: '4 4',
  strokeWidth: 1.5,
  tooltipType: 'none',
} as const;

const CHARTS: ChartSpec[] = [
  {
    format: formatUsd,
    movingAverageDays: 14,
    series: [{ color: 'var(--chart-2)', key: 'revenueUsd', label: 'Revenue' }],
    title: 'Revenue',
  },
  {
    format: formatNumber,
    heightClassName: 'h-51',
    movingAverageDays: CALL_MOVING_AVERAGE_DAYS,
    series: [
      { ...freeUsersSeries, key: 'freeCalls' },
      { ...payingUsersSeries, key: 'paidCalls' },
    ],
    showSeriesAverages: true,
    title: 'Calls',
  },
  {
    format: (value) => `${formatNumber(value)} min`,
    heightClassName: 'h-51',
    movingAverageDays: CALL_MOVING_AVERAGE_DAYS,
    series: [
      { ...freeUsersSeries, key: 'freeCallMinutes' },
      { ...payingUsersSeries, key: 'paidCallMinutes' },
    ],
    showSeriesAverages: true,
    title: 'Call minutes',
    tooltip: formattedTooltip(formatNumber),
    totalKey: 'callMinutes',
  },
  {
    format: formatNumber,
    series: [
      { color: 'var(--chart-3)', key: 'audio', label: 'TTS' },
      { color: 'var(--chart-4)', key: 'clonedAudio', label: 'Cloned voice' },
    ],
    title: 'Audio files',
  },
  {
    format: formatNumber,
    movingAverageDays: 7,
    series: [{ color: 'var(--chart-5)', key: 'profiles', label: 'Profiles' }],
    title: 'New profiles',
  },
];

type State = ChartsResponse | { error: string } | null;

async function fetchCharts(initData: string): Promise<State> {
  const response = await fetch('/api/daily-stats/charts', {
    headers: { Authorization: `tma ${initData}` },
  });
  if (!response.ok) return { error: `Request failed (${response.status})` };
  return response.json();
}

function DailyChart({
  baselineDays,
  days,
  spec,
}: {
  baselineDays: number;
  days: DailyChartRow[];
  spec: ChartSpec;
}) {
  const t = useTranslations('telegramStats');
  const total = (day: DailyChartRow) =>
    spec.totalKey
      ? day[spec.totalKey]
      : spec.series.reduce((sum, { key }) => sum + day[key], 0);
  const yesterday = days.at(-1);
  const { movingAverageDays } = spec;
  const averagesFor = (metric: (day: DailyChartRow) => number) =>
    movingAverageDays
      ? movingAverages(days.map(metric), movingAverageDays)
      : [];
  const overallAverages = averagesFor(total);
  const seriesAverages = spec.showSeriesAverages
    ? spec.series.map((series) => ({
        ...series,
        averages: averagesFor((day) => day[series.key]),
      }))
    : [];
  const chartDays = movingAverageDays
    ? days.map((day, index) => ({
        ...day,
        overallAverage: overallAverages[index],
        seriesAverages: Object.fromEntries(
          seriesAverages.map(({ key, averages }) => [key, averages[index]]),
        ),
      }))
    : days;
  const latestAverage = overallAverages.at(-1);
  const reportAverage = movingAverageDays
    ? null
    : baselineAverage(days.map(total), baselineDays);
  let averageSummary: string | undefined;
  if (movingAverageDays && typeof latestAverage === 'number') {
    averageSummary = t('latestMovingAverage', {
      days: movingAverageDays,
      average: spec.format(latestAverage),
    });
  } else if (reportAverage !== null) {
    averageSummary = `${baselineDays}d avg ${spec.format(reportAverage)}`;
  }
  const Chart = movingAverageDays ? ComposedChart : BarChart;
  const config: ChartConfig = Object.fromEntries(
    spec.series.map(({ color, key, label }) => [key, { color, label }]),
  );

  return (
    <section className="mt-6">
      <h2 className="font-semibold">{spec.title}</h2>
      <p className="text-muted-foreground text-sm">
        Yesterday {spec.format(yesterday ? total(yesterday) : 0)}
        {averageSummary && ` · ${averageSummary}`}
      </p>
      <ChartContainer
        className={`mt-2 aspect-auto ${spec.heightClassName ?? 'h-44'}`}
        config={config}
      >
        <Chart data={chartDays} margin={{ left: -16, right: 4 }}>
          <XAxis
            axisLine={false}
            dataKey="date"
            minTickGap={24}
            tickFormatter={(date: string) => date.slice(5)}
            tickLine={false}
          />
          <YAxis axisLine={false} tickLine={false} />
          <ChartTooltip
            content={spec.tooltip ?? <ChartTooltipContent />}
            cursor={false}
          />
          {spec.series.length > 1 && (
            <ChartLegend
              content={
                spec.showSeriesAverages ? (
                  () => (
                    <div className="flex flex-wrap justify-center gap-x-4 gap-y-1 pt-3 tabular-nums">
                      {seriesAverages.map(({ averages, color, key, label }) => {
                        const latest = averages.at(-1);
                        return (
                          <div className="flex items-center gap-1.5" key={key}>
                            <span
                              aria-hidden="true"
                              className="size-2 shrink-0 rounded-[2px]"
                              style={{ backgroundColor: color }}
                            />
                            {typeof latest === 'number'
                              ? t('seriesAverage', {
                                  label,
                                  average: spec.format(latest),
                                })
                              : label}
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : (
                  <ChartLegendContent />
                )
              }
            />
          )}
          {seriesAverages.map(({ color, key }, index) => (
            <Line
              {...movingAverageLine}
              dataKey={`seriesAverages.${key}`}
              key={key}
              stroke={color}
              strokeDashoffset={index * 4}
            />
          ))}
          {reportAverage === null ? (
            <Line
              {...movingAverageLine}
              dataKey="overallAverage"
              stroke="var(--color-muted-foreground)"
            />
          ) : (
            <ReferenceLine
              stroke="var(--color-muted-foreground)"
              strokeDasharray="4 4"
              y={reportAverage}
            />
          )}
          {spec.series.map(({ key }, index) => (
            <Bar
              dataKey={key}
              fill={`var(--color-${key})`}
              key={key}
              radius={index === spec.series.length - 1 ? [3, 3, 0, 0] : 0}
              stackId="day"
            >
              {days.map((day) => (
                <Cell
                  fillOpacity={day === yesterday ? 1 : 0.45}
                  key={day.date}
                />
              ))}
            </Bar>
          ))}
        </Chart>
      </ChartContainer>
    </section>
  );
}

function SignupConversionChart({ days }: { days: SignupConversionRow[] }) {
  const t = useTranslations('telegramStats.signupConversion');
  const config = {
    rate: { color: 'hsl(var(--muted-foreground))', label: t('dailyRate') },
    movingAverage: {
      color: 'var(--chart-2)',
      label: t('movingAverage', { days: SIGNUP_CONVERSION_AVERAGE_DAYS }),
    },
  } satisfies ChartConfig;
  const latest = days.at(-1)?.movingAverage;

  return (
    <section className="mt-6">
      <h2 className="font-semibold">
        {t('title', { days: SIGNUP_CONVERSION_DAYS })}
      </h2>
      <p className="text-muted-foreground text-sm">
        {t('description', { days: SIGNUP_CONVERSION_DAYS })}
      </p>
      {typeof latest === 'number' && (
        <p className="mt-1 text-sm tabular-nums">
          {t('latestAverage', { rate: formatPercent(latest) })}
        </p>
      )}
      <ChartContainer className="mt-2 aspect-auto h-51" config={config}>
        <LineChart
          accessibilityLayer
          data={days}
          margin={{ left: -12, right: 8 }}
        >
          <CartesianGrid vertical={false} />
          <XAxis
            axisLine={false}
            dataKey="date"
            minTickGap={24}
            tickFormatter={(date: string) => date.slice(5)}
            tickLine={false}
          />
          <YAxis
            axisLine={false}
            domain={[0, 'auto']}
            tickFormatter={formatPercent}
            tickLine={false}
            width={48}
          />
          <ChartTooltip content={conversionTooltip} cursor={false} />
          <ChartLegend content={<ChartLegendContent />} />
          <Line
            dataKey="rate"
            dot={false}
            isAnimationActive={false}
            stroke="var(--color-rate)"
            strokeOpacity={0.55}
          />
          <Line
            dataKey="movingAverage"
            dot={false}
            isAnimationActive={false}
            stroke="var(--color-movingAverage)"
            strokeWidth={2}
          />
        </LineChart>
      </ChartContainer>
    </section>
  );
}

// Opened from the daily report's charts message. Telegram passes the signed
// init data in the URL fragment, so the page needs no Telegram script.
export default function TelegramStatsPage() {
  const t = useTranslations('telegramStats');
  const [state, setState] = useState<State>(null);

  useEffect(() => {
    const initData = new URLSearchParams(window.location.hash.slice(1)).get(
      'tgWebAppData',
    );
    if (!initData) {
      setState({ error: 'Open this page from the Telegram daily report.' });
      return;
    }
    fetchCharts(initData).then(setState, () =>
      setState({ error: 'Network error' }),
    );
  }, []);

  if (!state) return <p className="p-4 text-muted-foreground">Loading…</p>;
  if ('error' in state) return <p className="p-4">{state.error}</p>;

  return (
    <main className="p-4">
      <h1 className="font-semibold text-lg">SexyVoice stats</h1>
      <p className="text-muted-foreground text-sm">
        {t('chartDescription', {
          days: state.days.length,
        })}
      </p>
      {CHARTS.map((spec) => (
        <DailyChart
          baselineDays={state.baselineDays}
          days={state.days}
          key={spec.title}
          spec={spec}
        />
      ))}
      <SignupConversionChart days={state.signupConversions} />
    </main>
  );
}
