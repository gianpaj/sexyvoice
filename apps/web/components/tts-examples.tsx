'use client';

import { Shuffle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useState } from 'react';

import { Button } from '@/components/ui/button';
import { initPostHog } from '@/lib/posthog-browser';
import { TTS_EXAMPLES_FLAG } from '@/lib/tts-examples';

const categories = ['flirty', 'whisper', 'romantic', 'story'] as const;
type Category = (typeof categories)[number];

export interface ExampleChoice {
  category: Category;
  preview: boolean;
  surprise: boolean;
  text: string;
}

export function trackExample(
  action: 'selected' | 'edited',
  { category, surprise, preview }: ExampleChoice,
) {
  if (preview) return;
  void initPostHog().then((client) =>
    client?.capture(`tts-example-${action}`, {
      product: 'tts',
      category,
      surprise,
    }),
  );
}

export function TtsExamples({
  onPick,
}: {
  onPick: (choice: ExampleChoice, keyboard: boolean) => void;
}) {
  const t = useTranslations('generate.examples');
  const searchParams = useSearchParams();
  const preview =
    process.env.NEXT_PUBLIC_VERCEL_ENV === 'preview' &&
    searchParams.get('examples') === '1';
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    if (preview) return;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    void initPostHog().then((client) => {
      if (!(client && active)) return;
      unsubscribe = client.onFeatureFlags((_keys, variants) => {
        setEnabled(variants[TTS_EXAMPLES_FLAG] === 'test');
      });
    });
    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [preview]);
  if (!(preview || enabled)) return null;
  function pick(key: Category | 'surprise', keyboard: boolean) {
    const surprise = key === 'surprise';
    const category =
      key === 'surprise'
        ? categories[Math.floor(Math.random() * categories.length)]
        : key;
    const text = t(`${category}.${Math.random() < 0.5 ? 'first' : 'second'}`);
    const choice = { category, preview, surprise, text };
    trackExample('selected', choice);
    onPick(choice, keyboard);
  }
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <span className="text-muted-foreground text-xs">{t('title')}</span>
      {([...categories, 'surprise'] as const).map((key) => (
        <Button
          className="h-8 rounded-full px-3 text-xs"
          key={key}
          onClick={(event) => pick(key, event.detail === 0)}
          type="button"
          variant="outline"
        >
          {key === 'surprise' && (
            <Shuffle aria-hidden="true" className="size-3.5" />
          )}
          {key === 'surprise' ? t('surprise') : t(`${key}.label`)}
        </Button>
      ))}
    </div>
  );
}
