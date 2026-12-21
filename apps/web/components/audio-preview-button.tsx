import { Play, Square } from 'lucide-react';
import {
  AnimatePresence,
  type MotionValue,
  motion,
  useTransform,
} from 'motion/react';

import { IconSwap } from '@/components/motion-primitives/icon-swap';
import { cn } from '@/lib/utils';

function AudioPreviewProgress({ progress }: { progress: MotionValue<number> }) {
  // A round cap still paints a dot when the stroke has zero length.
  const strokeLinecap = useTransform(progress, (value) =>
    value > 0 ? 'round' : 'butt',
  );

  return (
    <motion.circle
      animate={{ opacity: 1 }}
      cx="16"
      cy="16"
      exit={{ opacity: 0 }}
      r="14.5"
      stroke="currentColor"
      strokeLinecap={strokeLinecap}
      strokeWidth="2"
      style={{ pathLength: progress }}
      transition={{ duration: 0.3 }}
    />
  );
}

export interface AudioPreviewButtonProps {
  ariaLabel: string;
  className?: string;
  disabled?: boolean;
  /** Optional text beside the play or stop icon. */
  label?: string;
  onClick: () => void;
  playing: boolean;
  progress: MotionValue<number>;
}

export function AudioPreviewButton({
  ariaLabel,
  className,
  disabled,
  label,
  onClick,
  playing,
  progress,
}: AudioPreviewButtonProps) {
  return (
    <button
      aria-label={ariaLabel}
      aria-pressed={playing}
      className={cn(
        'bg-background text-foreground focus-visible:ring-ring relative flex shrink-0 items-center justify-center rounded-full transition-[scale] focus-visible:ring-2 focus-visible:outline-none disabled:pointer-events-none disabled:opacity-50 motion-safe:active:scale-[0.96] motion-reduce:transition-none',
        label ? 'h-11 gap-2 pr-4 pl-1.5' : 'size-8',
        className,
      )}
      disabled={disabled}
      onClick={onClick}
      type="button"
    >
      <span
        className={cn(
          'relative grid shrink-0 place-items-center',
          label ? 'size-8' : 'size-full',
        )}
      >
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full -rotate-90"
          fill="none"
          viewBox="0 0 32 32"
        >
          <circle
            className="text-border"
            cx="16"
            cy="16"
            r="14.5"
            stroke="currentColor"
          />
          <AnimatePresence>
            {playing && <AudioPreviewProgress progress={progress} />}
          </AnimatePresence>
        </svg>
        <IconSwap swapKey={playing ? 'stop' : 'play'}>
          {playing ? (
            <Square className="size-3.5 fill-current" />
          ) : (
            <Play className="size-3.5 translate-x-px fill-current" />
          )}
        </IconSwap>
      </span>
      {label && <span>{label}</span>}
    </button>
  );
}
