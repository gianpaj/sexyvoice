// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { NextIntlClientProvider } from 'next-intl';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CallEndedView } from '@/components/call/call-ended-view';
import { defaultSessionConfig } from '@/data/default-config';
import type { Preset } from '@/data/presets';
import type { CallRecordingFiles } from '@/hooks/use-call-recording';
import { convertCallVideo } from '@/lib/call-video-export';
import messages from '@/messages/en.json';

vi.mock('@/lib/call-video-export', () => ({ convertCallVideo: vi.fn() }));

const preset: Preset = {
  id: '6f1d9c2a-0000-4000-8000-000000000001',
  instructions: '',
  isPublic: true,
  localizedDescriptions: { en: 'Shy, warm, and playful.' },
  name: 'Lily',
  sessionConfig: { ...defaultSessionConfig, voice: 'Ara' },
  voiceName: 'Ara',
  voiceSampleUrl: 'https://cdn.example.com/ara.mp3',
};

function renderView(recording?: CallRecordingFiles) {
  return render(
    <NextIntlClientProvider locale="en" messages={messages}>
      <CallEndedView
        connecting={false}
        duration="01:42"
        onBack={vi.fn()}
        onCallAgain={vi.fn()}
        onEdit={vi.fn()}
        preset={preset}
        recording={recording}
      />
    </NextIntlClientProvider>,
  );
}

describe('CallEndedView recording downloads', () => {
  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('links each recorded file for download', () => {
    renderView({
      audio: { filename: 'Lily - SexyVoice.m4a', url: 'blob:audio' },
      video: {
        filename: 'Lily - SexyVoice.mp4',
        url: 'blob:video',
        durationMs: 10_000,
        needsConversion: false,
      },
    });

    const audio = screen.getByRole('link', { name: 'Download audio' });
    expect(audio).toHaveAttribute('href', 'blob:audio');
    expect(audio).toHaveAttribute('download', 'Lily - SexyVoice.m4a');
    const video = screen.getByRole('link', { name: 'Download video' });
    expect(video).toHaveAttribute('href', 'blob:video');
    expect(video).toHaveAttribute('download', 'Lily - SexyVoice.mp4');
    expect(convertCallVideo).not.toHaveBeenCalled();
  });

  it('prepares and downloads an MP4 on demand for a WebM recording', async () => {
    const { promise, resolve } = Promise.withResolvers<Blob>();
    vi.mocked(convertCallVideo).mockReturnValue(promise);
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = () => 'blob:prepared';
        static revokeObjectURL = revokeObjectURL;
      },
    );
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, 'click')
      .mockImplementation(() => undefined);
    const { unmount } = renderView({
      video: {
        filename: 'Lily - SexyVoice.webm',
        url: 'blob:video',
        durationMs: 10_000,
        needsConversion: true,
      },
    });

    expect(convertCallVideo).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Download video' }));
    expect(
      screen.getByRole('button', { name: 'Preparing MP4…' }),
    ).toBeDisabled();
    await waitFor(() =>
      expect(convertCallVideo).toHaveBeenCalledWith(
        'blob:video',
        expect.any(AbortSignal),
        expect.any(Function),
      ),
    );

    const [, , onProgress] = vi.mocked(convertCallVideo).mock.calls[0];
    act(() => onProgress(5420));
    act(() => onProgress(1200));
    expect(
      screen.getByRole('button', { name: 'Preparing MP4… 50%' }),
    ).toBeDisabled();

    resolve(new Blob(['mp4'], { type: 'video/mp4' }));
    const download = await screen.findByRole('link', {
      name: 'Download video',
    });
    expect(download).toHaveAttribute('href', 'blob:prepared');
    expect(download).toHaveAttribute('download', 'Lily - SexyVoice.mp4');
    expect(click).toHaveBeenCalledOnce();
    unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:prepared');
  });

  it('keeps the original downloadable if conversion fails', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(convertCallVideo).mockRejectedValue(new Error('Encoder failed'));
    renderView({
      video: {
        filename: 'Lily - SexyVoice.webm',
        url: 'blob:video',
        durationMs: 10_000,
        needsConversion: true,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Download video' }));

    const original = await screen.findByRole('link', {
      name: 'Download original',
    });
    expect(original).toHaveAttribute('download', 'Lily - SexyVoice.webm');
    expect(original).toHaveAttribute('href', 'blob:video');
    expect(
      screen.getByRole('button', { name: 'Download video' }),
    ).toBeEnabled();
  });

  it('aborts conversion and skips the download when the summary closes', async () => {
    const { promise, resolve } = Promise.withResolvers<Blob>();
    vi.mocked(convertCallVideo).mockReturnValue(promise);
    const createObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = createObjectURL;
      },
    );
    const { unmount } = renderView({
      video: {
        filename: 'Lily - SexyVoice.webm',
        url: 'blob:video',
        durationMs: 10_000,
        needsConversion: true,
      },
    });

    fireEvent.click(screen.getByRole('button', { name: 'Download video' }));
    await waitFor(() => expect(convertCallVideo).toHaveBeenCalledOnce());
    const [, signal] = vi.mocked(convertCallVideo).mock.calls[0];
    unmount();
    expect(signal.aborted).toBe(true);
    await act(async () => resolve(new Blob(['mp4'], { type: 'video/mp4' })));
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('shows no downloads before a recording is ready', () => {
    renderView();

    expect(screen.queryByRole('link')).not.toBeInTheDocument();
  });
});
