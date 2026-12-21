'use client';

import {
  AudioLines,
  Film,
  Loader2,
  MessageSquare,
  Pencil,
  PhoneCall,
} from 'lucide-react';
import { useTranslations } from 'next-intl';
import { type ReactNode, useEffect, useRef, useState } from 'react';

import type { Preset } from '@/data/presets';
import type {
  CallRecordingFiles,
  CallVideoRecordingFile,
} from '@/hooks/use-call-recording';
import { downloadUrl } from '@/lib/download';
import { Link } from '@/lib/i18n/navigation';
import { CharacterAvatar } from './character-avatar';

interface CallEndedViewProps {
  callDisabled?: boolean;
  children?: ReactNode;
  connecting: boolean;
  duration: string;
  feedback?: ReactNode;
  onBack?: () => void;
  onCallAgain: () => void;
  onChat?: () => void;
  onEdit?: () => void;
  /** Omitted when the user cannot make another character. */
  onRemix?: () => void;
  preset: Preset;
  /** Files recorded in the browser during the call. */
  recording?: CallRecordingFiles;
}

const downloadLink =
  'inline-flex h-9 items-center gap-1.5 rounded-[10px] px-3 font-medium text-sm text-violet-300 hover:bg-violet-950/40';

const secondaryButton =
  'inline-flex h-[46px] items-center gap-2 rounded-[10px] border border-slate-700/70 bg-slate-800/60 px-[18px] font-semibold text-[15px] text-slate-200 hover:bg-slate-800';

const backButton =
  'inline-flex h-[46px] items-center rounded-[10px] px-4 font-medium text-[15px] text-violet-300 hover:bg-violet-950/40';

interface VideoExportJob {
  controller: AbortController;
  url?: string;
}

type VideoExportState =
  | { status: 'idle' | 'failed' }
  | { status: 'preparing'; progress: number }
  | { status: 'ready'; url: string };

function VideoDownload({ file }: { file: CallVideoRecordingFile }) {
  const t = useTranslations('call.ended');
  const [state, setState] = useState<VideoExportState>({ status: 'idle' });
  const exportJob = useRef<VideoExportJob | null>(null);
  const filename = file.filename.replace(/\.[^.]+$/, '.mp4');

  useEffect(
    () => () => {
      const job = exportJob.current;
      job?.controller.abort();
      if (job?.url) URL.revokeObjectURL(job.url);
    },
    [],
  );

  async function prepareDownload() {
    if (exportJob.current) return;
    const controller = new AbortController();
    const job: VideoExportJob = { controller };
    exportJob.current = job;
    setState({ status: 'preparing', progress: 0 });

    let url: string;
    try {
      const { convertCallVideo } = await import('@/lib/call-video-export');
      const mp4 = await convertCallVideo(
        file.url,
        controller.signal,
        (encodedMs) => {
          const ratio = encodedMs / file.durationMs;
          if (controller.signal.aborted || !Number.isFinite(ratio)) return;
          const progress = Math.min(0.99, Math.floor(ratio * 20) / 20);
          setState((current) =>
            current.status === 'preparing' && progress > current.progress
              ? { status: 'preparing', progress }
              : current,
          );
        },
      );
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(mp4);
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn('Could not prepare call video for download', error);
      exportJob.current = null;
      setState({ status: 'failed' });
      return;
    }

    job.url = url;
    setState({ status: 'ready', url });
    // Keep the link available if the browser requires another click to save.
    await downloadUrl(url, document.createElement('a'), filename).catch(
      () => undefined,
    );
  }

  if (state.status === 'ready' || !file.needsConversion) {
    return (
      <a
        className={downloadLink}
        download={filename}
        href={state.status === 'ready' ? state.url : file.url}
      >
        <Film aria-hidden="true" className="size-4" />
        {t('downloadVideo')}
      </a>
    );
  }

  const preparing = state.status === 'preparing';
  return (
    <div>
      <button
        className={`${downloadLink} disabled:opacity-60`}
        disabled={preparing}
        onClick={prepareDownload}
        type="button"
      >
        <Film aria-hidden="true" className="size-4" />
        <span aria-live="polite">
          {preparing
            ? t('preparingVideo', { progress: state.progress })
            : t('downloadVideo')}
        </span>
      </button>
      {state.status === 'failed' && (
        <p className="text-sm text-slate-400" role="alert">
          {t('videoExportFailed')}{' '}
          <a
            className="text-violet-300 underline"
            download={file.filename}
            href={file.url}
          >
            {t('downloadOriginalVideo')}
          </a>
        </p>
      )}
    </div>
  );
}

export function CallEndedView({
  callDisabled,
  children,
  connecting,
  duration,
  feedback,
  onBack,
  onChat,
  onCallAgain,
  onEdit,
  onRemix,
  preset,
  recording = {},
}: CallEndedViewProps) {
  const t = useTranslations('call.ended');
  const chat = useTranslations('voiceChat');
  const isOwn = !preset.isPublic;
  const { name } = preset;

  return (
    <div
      className="flex min-h-[calc(100dvh-12rem)] flex-col items-center justify-center gap-4 px-4 py-12 text-center"
      data-testid="call-ended-view"
    >
      <CharacterAvatar
        image={preset.image}
        name={name}
        seed={preset.id}
        size="2xl"
      />
      <h1 className="mt-2 text-[26px] leading-tight font-bold">
        {t('title', { duration, name })}
      </h1>
      {feedback}
      {isOwn && onEdit && (
        <p className="max-w-[420px] text-[15px] text-slate-400">
          {t('editHint')}
        </p>
      )}
      {children}
      <div className="mt-2 flex flex-wrap justify-center gap-2.5">
        <button
          className="inline-flex h-[46px] items-center gap-2 rounded-[10px] bg-linear-to-r from-violet-600 via-indigo-600 to-blue-600 px-5 text-[15px] font-semibold text-white hover:opacity-90 disabled:pointer-events-none disabled:opacity-50"
          disabled={connecting || callDisabled}
          onClick={onCallAgain}
          type="button"
        >
          {connecting ? (
            <Loader2 aria-hidden="true" className="size-4 animate-spin" />
          ) : (
            <PhoneCall aria-hidden="true" className="size-4" />
          )}
          {t('callAgain')}
        </button>
        {isOwn && onEdit && (
          <button className={secondaryButton} onClick={onEdit} type="button">
            <Pencil aria-hidden="true" className="size-4" />
            {t('edit', { name })}
          </button>
        )}
        {!isOwn && onRemix && (
          <button className={secondaryButton} onClick={onRemix} type="button">
            {t('makeYourOwn')}
          </button>
        )}
        {onChat && (
          <button className={secondaryButton} onClick={onChat} type="button">
            <MessageSquare aria-hidden="true" className="size-4" />
            {chat('openChat')}
          </button>
        )}
        {onBack ? (
          <button className={backButton} onClick={onBack} type="button">
            {t('back')}
          </button>
        ) : (
          <Link className={backButton} href="/dashboard/call">
            {t('back')}
          </Link>
        )}
      </div>
      <CallRecordingDownloads recording={recording} />
    </div>
  );
}

export function CallRecordingDownloads({
  recording,
}: {
  recording: CallRecordingFiles;
}) {
  const t = useTranslations('call.ended');
  if (!(recording.audio || recording.video)) return null;

  return (
    <div className="flex flex-wrap justify-center gap-2">
      {recording.audio && (
        <a
          className={downloadLink}
          download={recording.audio.filename}
          href={recording.audio.url}
        >
          <AudioLines aria-hidden="true" className="size-4" />
          {t('downloadAudio')}
        </a>
      )}
      {recording.video && (
        <VideoDownload file={recording.video} key={recording.video.url} />
      )}
    </div>
  );
}
