'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  LineChart,
  type TooltipContentProps,
  XAxis,
  YAxis,
} from 'recharts';

import {
  type ChartsResponse,
  type DailyChartRow,
  LONG_AVERAGE_DAYS,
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
  movingAverageDays: number;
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

const CALL_MOVING_AVERAGE_DAYS = 7;

const movingAverageLine = {
  activeDot: false,
  dot: false,
  isAnimationActive: false,
  legendType: 'none',
  strokeDasharray: '4 4',
  strokeWidth: 1.5,
  tooltipType: 'none',
} as const;

function getCharts(
  freeUsersLabel: string,
  payingUsersLabel: string,
): ChartSpec[] {
  const freeUsersSeries = { color: 'var(--chart-1)', label: freeUsersLabel };
  const payingUsersSeries = {
    color: 'var(--chart-2)',
    label: payingUsersLabel,
  };
  return [
    {
      format: formatUsd,
      movingAverageDays: 14,
      series: [
        { color: 'var(--chart-2)', key: 'revenueUsd', label: 'Revenue' },
      ],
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
      movingAverageDays: 7,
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
}

type State = ChartsResponse | { error: string } | null;

async function fetchCharts(initData: string): Promise<State> {
  const response = await fetch('/api/daily-stats/charts', {
    headers: { Authorization: `tma ${initData}` },
  });
  if (!response.ok) return { error: `Request failed (${response.status})` };
  return response.json();
}

function DailyChart({
  days,
  spec,
}: {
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
    movingAverages(days.map(metric), movingAverageDays);
  const overallAverages = averagesFor(total);
  const seriesAverages = spec.showSeriesAverages
    ? spec.series.map((series) => ({
        ...series,
        averages: averagesFor((day) => day[series.key]),
      }))
    : [];
  const chartDays = days.map((day, index) => ({
    ...day,
    overallAverage: overallAverages[index],
    seriesAverages: Object.fromEntries(
      seriesAverages.map(({ key, averages }) => [key, averages[index]]),
    ),
  }));
  const latestAverage = overallAverages.at(-1);
  const averageSummary =
    typeof latestAverage === 'number'
      ? t('latestMovingAverage', {
          days: movingAverageDays,
          average: spec.format(latestAverage),
        })
      : undefined;
  const config: ChartConfig = Object.fromEntries(
    spec.series.map(({ color, key, label }) => [key, { color, label }]),
  );

  return (
    <section className="mt-6">
      <h2 className="font-semibold">{spec.title}</h2>
      <p className="text-muted-foreground text-sm">
        {t('yesterdayValue', {
          value: spec.format(yesterday ? total(yesterday) : 0),
        })}
        {averageSummary && ` · ${averageSummary}`}
      </p>
      <ChartContainer
        className={`mt-2 aspect-auto ${spec.heightClassName ?? 'h-44'}`}
        config={config}
      >
        <ComposedChart data={chartDays} margin={{ left: -16, right: 4 }}>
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
          <Line
            {...movingAverageLine}
            dataKey="overallAverage"
            stroke="var(--color-muted-foreground)"
          />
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
        </ComposedChart>
      </ChartContainer>
    </section>
  );
}

function SignupConversionChart({
  days,
  products,
}: {
  days: SignupConversionRow[];
  products: ChartsResponse['productConversions'];
}) {
  const t = useTranslations('telegramStats.signupConversion');
  const config = {
    longAverage: {
      color: 'var(--chart-3)',
      label: t('movingAverage', { days: LONG_AVERAGE_DAYS }),
    },
    rate: { color: 'hsl(var(--muted-foreground))', label: t('dailyRate') },
    movingAverage: {
      color: 'var(--chart-2)',
      label: t('movingAverage', { days: SIGNUP_CONVERSION_AVERAGE_DAYS }),
    },
  } satisfies ChartConfig;
  const latest = days.at(-1);

  return (
    <section className="mt-6">
      <h2 className="font-semibold">
        {t('title', { days: SIGNUP_CONVERSION_DAYS })}
      </h2>
      <p className="text-muted-foreground text-sm">
        {t('description', { days: SIGNUP_CONVERSION_DAYS })}
      </p>
      <p className="mt-1 text-sm tabular-nums">
        {(['rate', 'movingAverage', 'longAverage'] as const).map((key) => {
          const rate = latest?.[key];
          return (
            <span
              className="mr-3 inline-block"
              key={key}
              style={{ color: config[key].color }}
            >
              {config[key].label}{' '}
              {typeof rate === 'number' ? formatPercent(rate) : '—'}
            </span>
          );
        })}
      </p>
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
          <ChartTooltip
            content={(props) => {
              const row: SignupConversionRow | undefined =
                props.payload[0]?.payload;
              if (!row) return null;
              return conversionTooltip({
                ...props,
                label: `${row.date} · ${t('signups')} ${row.signups} · ${t('payers')} ${row.payers}`,
              });
            }}
            cursor={false}
          />
          <Line
            dataKey="longAverage"
            dot={false}
            isAnimationActive={false}
            stroke="var(--color-longAverage)"
            strokeWidth={2}
          />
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
      <table className="mt-4 w-full text-right text-xs tabular-nums">
        <caption className="mb-2 text-left font-medium">
          {t('breakdown', { days: LONG_AVERAGE_DAYS })}
        </caption>
        <thead>
          <tr>
            <th className="text-left">{t('product')}</th>
            <th>{t('signups')}</th>
            <th>{t('payers')}</th>
            <th>%</th>
          </tr>
        </thead>
        <tbody>
          {products.map(({ segment, signups, payers, rate }) => (
            <tr className="border-t" key={segment}>
              <th className="py-2 text-left font-normal" scope="row">
                {t(segment)}
              </th>
              <td>{signups}</td>
              <td>{payers}</td>
              <td>{rate === null ? '—' : formatPercent(rate)}</td>
            </tr>
          ))}
        </tbody>
      </table>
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

  if (!state) return <p className="text-muted-foreground p-4">Loading…</p>;
  if ('error' in state) return <p className="p-4">{state.error}</p>;

  const charts = getCharts(t('freeUsers'), t('payingUsers'));
  return (
    <main className="p-4">
      <h1 className="text-lg font-semibold">SexyVoice stats</h1>
      <p className="text-muted-foreground text-sm">
        {t('chartDescription', {
          days: state.days.length,
        })}
      </p>
      {charts.map((spec) => (
        <DailyChart days={state.days} key={spec.title} spec={spec} />
      ))}
      <SignupConversionChart
        days={state.signupConversions}
        products={state.productConversions}
      />
    </main>
  );
}
