import { Globe2, Lock, Mic, Phone, Smile } from 'lucide-react';
import Image from 'next/image';
import { getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';

import { Link } from '@/lib/i18n/navigation';
import { FREE_USER_CALL_LIMIT_SECONDS } from '@/lib/supabase/constants';
import { cn } from '@/lib/utils';

// The cloning preview shows one line in other languages, so these lines stay
// the same in every locale.
const CLONE_SAMPLE_LINES = [
  {
    lang: 'es',
    language: 'Español',
    line: 'Llegas justo cuando pensaba en ti.',
  },
  {
    lang: 'it',
    language: 'Italiano',
    line: 'Eccoti, proprio mentre pensavo a te.',
  },
  {
    lang: 'de',
    language: 'Deutsch',
    line: 'Da bist du ja, gerade habe ich an dich gedacht.',
  },
];

interface Bar {
  height: number;
  id: number;
}

// Deterministic bar heights, tapered at both ends like a spoken phrase.
function waveformBars(count: number, seed: number): Bar[] {
  let state = seed;
  return Array.from({ length: count }, (_, id) => {
    state = (state * 9301 + 49_297) % 233_280;
    const envelope = Math.sin((id / (count - 1)) * Math.PI) * 0.6 + 0.4;
    return { height: 0.18 + (state / 233_280) * 0.82 * envelope, id };
  });
}

const CALL_BARS = waveformBars(34, 3);
const RECORDING_BARS = waveformBars(22, 7);

function Waveform({
  animated = false,
  barClassName,
  bars,
  className,
}: {
  animated?: boolean;
  barClassName: string;
  bars: Bar[];
  className: string;
}) {
  return (
    <div className={cn('flex items-center gap-[3px]', className)}>
      {bars.map((bar) => (
        <span
          className={cn(
            'min-w-0.5 flex-1 rounded-xs',
            animated && 'motion-safe:animate-talk',
            barClassName,
          )}
          key={bar.id}
          style={{
            animationDelay: animated ? `${bar.id * -97}ms` : undefined,
            height: `${bar.height * 100}%`,
          }}
        />
      ))}
    </div>
  );
}

const emotionTag = (chunks: ReactNode) => (
  <span className="inline-block whitespace-nowrap rounded-md border border-brand-purple/35 bg-brand-purple/15 px-1.5 font-medium text-[0.85em] text-violet-200">
    {chunks}
  </span>
);

const panelClassName =
  'group flex flex-col overflow-hidden rounded-2xl bg-white/3 ring-1 ring-fuchsia-400/20 ring-inset transition-colors hover:bg-fuchsia-400/5 hover:ring-fuchsia-400/50 focus-visible:outline-2 focus-visible:outline-brand-purple focus-visible:outline-offset-3';
const stageClassName =
  'm-2 flex-1 rounded-xl bg-[#110d1a] bg-linear-160 from-brand-purple/20 to-70% to-brand-red/8 p-5';
const actionClassName =
  'inline-flex h-11 items-center rounded-lg px-5 font-semibold text-[15px] transition-transform duration-150 ease-out group-active:scale-[0.97]';

export async function LandingFeatures() {
  const t = await getTranslations('landing.features');

  const facts = [
    { icon: Smile, key: 'emotion' },
    { icon: Globe2, key: 'multiLanguage' },
    { icon: Lock, key: 'security' },
  ] as const;

  return (
    <section
      aria-labelledby="landing-features-title"
      className="mx-auto max-w-5xl py-16 md:py-24"
    >
      <h2
        className="max-w-[16ch] text-balance font-semibold text-[2rem] text-white leading-[1.12] tracking-[-0.025em] md:text-[2.75rem]"
        id="landing-features-title"
      >
        {t('title')}
      </h2>

      <div className="mt-8 grid gap-4 md:mt-12 md:grid-cols-2 md:gap-5">
        <Link className={panelClassName} href="/voice-call" prefetch>
          <div aria-hidden className={stageClassName}>
            <div className="flex items-center gap-3">
              <Image
                alt=""
                className="size-12 rounded-full object-cover outline outline-white/15 -outline-offset-1"
                height={48}
                src="/characters/ramona.webp"
                width={48}
              />
              <div>
                <p className="font-semibold text-white">Ramona</p>
                <p className="flex items-center gap-1.5 text-[13px] text-zinc-400">
                  <span className="size-1.5 rounded-full bg-green-400 ring-3 ring-green-400/20" />
                  {t('voiceCalling.previewStatus')}
                  <span className="tabular-nums">02:14</span>
                </p>
              </div>
              <span className="ml-auto grid size-10 place-items-center rounded-full bg-brand-red text-white">
                <Phone className="size-[18px] rotate-135" />
              </span>
            </div>
            <Waveform
              animated
              barClassName="bg-linear-to-b from-brand-purple to-brand-red"
              bars={CALL_BARS}
              className="mt-5 mb-4 h-11"
            />
            <p className="text-[15px] text-white leading-normal">
              <span className="mb-0.5 block text-xs text-zinc-400">Ramona</span>
              {t.rich('voiceCalling.previewCaption', { tag: emotionTag })}
            </p>
          </div>
          <div className="px-5 pt-4 pb-6">
            <h3 className="text-balance font-semibold text-pink-200 text-xl">
              {t('voiceCalling.title')}
            </h3>
            <p className="mt-2 text-pretty text-zinc-300 leading-relaxed">
              {t('voiceCalling.description')}
            </p>
            <div className="mt-5 flex flex-wrap items-center gap-x-3.5 gap-y-2">
              <span className={cn(actionClassName, 'bg-white text-zinc-950')}>
                {t('voiceCalling.action')}
              </span>
              <span className="text-[13px] text-zinc-400">
                {t('voiceCalling.freeMinutes', {
                  minutes: FREE_USER_CALL_LIMIT_SECONDS / 60,
                })}
              </span>
            </div>
          </div>
        </Link>

        <Link className={panelClassName} href="/voice-cloning" prefetch>
          <div aria-hidden className={stageClassName}>
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white">
                <Mic className="size-5" />
              </span>
              <p className="text-[13px] text-zinc-400">
                <span className="block font-semibold text-[15px] text-white">
                  {t('voiceCloneDemo.previewRecording')}
                </span>
                <span className="tabular-nums">0:10</span>
              </p>
              <Waveform
                barClassName="bg-white"
                bars={RECORDING_BARS}
                className="h-7 flex-1 opacity-55"
              />
            </div>
            <ul className="mt-4 grid gap-2">
              {CLONE_SAMPLE_LINES.map((sample) => (
                <li
                  className="grid grid-cols-[72px_1fr] items-baseline gap-2.5 rounded-lg bg-white/5 px-3 py-2.5 text-sm text-white leading-snug"
                  key={sample.lang}
                  lang={sample.lang}
                >
                  <span className="font-medium text-[13px] text-violet-300">
                    {sample.language}
                  </span>
                  {sample.line}
                </li>
              ))}
            </ul>
          </div>
          <div className="px-5 pt-4 pb-6">
            <h3 className="text-balance font-semibold text-pink-200 text-xl">
              {t('voiceCloneDemo.title')}
            </h3>
            <p className="mt-2 text-pretty text-zinc-300 leading-relaxed">
              {t('voiceCloneDemo.description')}
            </p>
            <div className="mt-5">
              <span
                className={cn(
                  actionClassName,
                  'bg-white/8 text-white ring-1 ring-white/15 ring-inset',
                )}
              >
                {t('voiceCloneDemo.action')}
              </span>
            </div>
          </div>
        </Link>
      </div>

      <ul className="mt-10 grid gap-6 md:mt-14 md:grid-cols-3 md:gap-8">
        {facts.map(({ icon: Icon, key }) => (
          <li className="grid grid-cols-[40px_1fr] gap-3.5" key={key}>
            <span
              aria-hidden
              className="grid size-10 place-items-center rounded-[10px] bg-fuchsia-500/15 text-fuchsia-300"
            >
              <Icon className="size-5" />
            </span>
            <div>
              <h3 className="text-balance font-semibold text-[17px] text-pink-200 leading-snug">
                {t(`${key}.title`)}
              </h3>
              <p className="mt-1 text-pretty text-[15px] text-zinc-300 leading-relaxed">
                {t.rich(`${key}.description`, { tag: emotionTag })}
              </p>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
