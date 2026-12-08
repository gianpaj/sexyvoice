'use client';

import { Loader2 } from 'lucide-react';
import { useTranslations } from 'next-intl';

import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

interface Props {
  disabled: boolean;
  isConverting: boolean;
  onClick: () => void;
  progress: number;
}

export function ConvertButton({
  onClick,
  isConverting,
  disabled,
  progress,
}: Props) {
  const t = useTranslations('audioConverter.convertButton');

  return (
    <div className="space-y-2">
      <Button
        className={cn(
          'text-md relative h-14 w-full overflow-hidden font-semibold transition-all duration-300',
          'gradient-bg hover:shadow-glow hover:opacity-90',
          'disabled:cursor-not-allowed disabled:opacity-50',
          isConverting && 'cursor-wait',
        )}
        disabled={disabled || isConverting}
        onClick={onClick}
      >
        {isConverting && (
          <div
            className="bg-primary-foreground/20 absolute inset-0 transition-all duration-300 ease-out"
            style={{ width: `${progress}%` }}
          />
        )}
        {isConverting ? (
          <span className="relative flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            {t('converting')} {progress > 0 && `${Math.round(progress)}%`}
          </span>
        ) : (
          <span>{t('convert')}</span>
        )}
      </Button>
    </div>
  );
}
