import {
  AudioPreviewButton,
  type AudioPreviewButtonProps,
} from '@/components/audio-preview-button';
import { useSamplePlayer } from '@/hooks/use-sample-player';
import { cn } from '@/lib/utils';

/** Four static bars that mark a sample as playing. */
export function PlayingBars({ className }: { className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={cn('inline-flex h-3.5 items-end gap-0.5', className)}
    >
      {['h-1.5', 'h-[13px]', 'h-[9px]', 'h-3'].map((height) => (
        <span
          className={cn('w-[3px] rounded-sm bg-violet-300', height)}
          key={height}
        />
      ))}
    </span>
  );
}

/** Reads playback progress from the enclosing SamplePlayerProvider. */
export function ListenButton({
  className,
  ...props
}: Omit<AudioPreviewButtonProps, 'progress'>) {
  const { progress } = useSamplePlayer();

  return (
    <AudioPreviewButton
      {...props}
      className={cn(
        'bg-slate-800/60 text-sm font-medium text-slate-200 transition-[scale,background-color] hover:bg-slate-800 focus-visible:ring-violet-400',
        props.label ? 'border border-slate-700/70' : 'size-11',
        className,
      )}
      progress={progress}
    />
  );
}
