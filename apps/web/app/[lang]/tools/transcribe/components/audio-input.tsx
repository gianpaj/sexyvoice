'use client';

import { FileAudio, Mic, Square, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';
import { AUDIO_FILE_ACCEPT, isAudioFile } from '@/lib/audio-file-picker';
import { cn } from '@/lib/utils';

interface Props {
  disabled?: boolean;
  onAudioReady: (audio: Float32Array) => void;
  onFileSelected?: (file: File) => void;
  onRemove?: () => void;
}

/**
 * Resample audio to 16kHz mono Float32Array as required by Whisper.
 */
async function decodeAudioFile(file: File): Promise<Float32Array> {
  const audioContext = new AudioContext({ sampleRate: 16_000 });
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await audioContext.decodeAudioData(arrayBuffer);
    // Take first channel (mono)
    const audioData = audioBuffer.getChannelData(0);
    return audioData;
  } finally {
    await audioContext.close();
  }
}

export function AudioInput({
  onAudioReady,
  onFileSelected,
  onRemove,
  disabled = false,
}: Props) {
  const t = useTranslations('transcribe.audioInput');
  const [isDragging, setIsDragging] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);

  const processFile = async (file: File) => {
    setAudioFile(file);
    onFileSelected?.(file);
    try {
      const audioData = await decodeAudioFile(file);
      onAudioReady(audioData);
    } catch (error) {
      setAudioFile(null);
      console.error('Failed to decode audio file:', error);
      toast.error(t('decodeError'));
    }
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && (isAudioFile(file) || file.type.startsWith('video/'))) {
      processFile(file).catch((error) => {
        console.error('Failed to process dropped audio file:', error);
      });
    }
  };

  const handleFileInput = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processFile(file).catch((error) => {
        console.error('Failed to process selected audio file:', error);
      });
    }
  };

  const startRecording = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mediaRecorder = new MediaRecorder(stream);
      mediaRecorderRef.current = mediaRecorder;
      chunksRef.current = [];

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) {
          chunksRef.current.push(e.data);
        }
      };

      mediaRecorder.onstop = async () => {
        const blob = new Blob(chunksRef.current, { type: 'audio/webm' });
        const file = new File([blob], 'recording.webm', {
          type: 'audio/webm',
        });
        for (const track of stream.getTracks()) {
          track.stop();
        }
        await processFile(file);
      };

      mediaRecorder.start();
      setIsRecording(true);
    } catch (error) {
      console.error('Microphone access denied or not available:', error);
      toast.error(t('microphoneError'));
    }
  };

  // Cleanup MediaRecorder on unmount
  useEffect(
    () => () => {
      if (mediaRecorderRef.current?.state === 'recording') {
        mediaRecorderRef.current.stop();
      }
    },
    [],
  );

  const stopRecording = () => {
    if (mediaRecorderRef.current?.state === 'recording') {
      mediaRecorderRef.current.stop();
      setIsRecording(false);
    }
  };

  const handleRemove = () => {
    setAudioFile(null);
    onRemove?.();
  };

  if (audioFile) {
    return (
      <div className="border-border bg-muted/30 flex items-center justify-between rounded-xl border p-4">
        <div className="flex items-center gap-3">
          <FileAudio className="text-primary h-5 w-5" />
          <div>
            <p className="text-foreground text-sm font-medium">
              {audioFile.name}
            </p>
            <p className="text-muted-foreground text-xs">
              {(audioFile.size / (1024 * 1024)).toFixed(2)} MB
            </p>
          </div>
        </div>
        <Button
          disabled={disabled}
          onClick={handleRemove}
          size="sm"
          variant="ghost"
        >
          {t('remove')}
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* biome-ignore lint/a11y/useSemanticElements: we need a div for drag-and-drop */}
      <div
        className={cn(
          'group relative cursor-pointer transition-all duration-300 ease-out',
          'rounded-2xl border-2 border-dashed',
          'p-8 md:p-12',
          disabled && 'cursor-not-allowed opacity-50',
          isDragging
            ? 'border-primary bg-primary/10 shadow-glow scale-[1.02]'
            : 'border-border hover:border-primary/50 hover:bg-muted/50',
        )}
        onClick={(e) => {
          if (disabled) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          document.getElementById('transcribe-file-input')?.click();
        }}
        onDragEnter={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (disabled) {
            return;
          }
          if (e.dataTransfer.items?.length) setIsDragging(true);
        }}
        onDragLeave={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (disabled) {
            return;
          }
          setIsDragging(false);
        }}
        onDragOver={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onDrop={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (disabled) {
            return;
          }
          handleDrop(e);
        }}
        onKeyDown={(e) => {
          if (disabled) {
            e.preventDefault();
            e.stopPropagation();
            return;
          }
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            document.getElementById('transcribe-file-input')?.click();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <input
          accept={`${AUDIO_FILE_ACCEPT},video/*`}
          className="hidden"
          id="transcribe-file-input"
          onChange={handleFileInput}
          type="file"
        />
        <div className="pointer-events-none flex flex-col items-center gap-4">
          <div className="relative h-20 w-20">
            <div
              className={cn(
                'gradient-bg absolute inset-0 rounded-full opacity-20 blur-xl transition-all duration-300',
                isDragging && 'scale-125 opacity-40',
              )}
            />
            <div
              className={cn(
                'from-primary/20 to-accent/20 relative flex h-20 w-20 items-center justify-center rounded-full bg-linear-to-br',
                'transition-transform duration-300',
                isDragging ? 'scale-110' : 'group-hover:scale-105',
              )}
            >
              {isDragging ? (
                <FileAudio className="animate-bounce-subtle text-primary h-10 w-10" />
              ) : (
                <Upload className="text-primary group-hover:animate-bounce-subtle h-10 w-10" />
              )}
            </div>
          </div>

          <div className="space-y-2 text-center">
            <p className="text-foreground text-lg font-semibold md:text-xl">
              {t('dropTitle')}
            </p>
            <p className="text-primary text-sm font-medium hover:underline">
              {t('dropDescription')}
            </p>
          </div>

          <div className="mt-2 flex flex-wrap justify-center gap-2">
            {['MP3', 'WAV', 'M4A', 'OGG', 'FLAC', 'WEBM'].map((format) => (
              <span
                className="bg-muted text-muted-foreground rounded-full px-2 py-1 text-xs font-medium"
                key={format}
              >
                {format}
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="flex items-center justify-center gap-3">
        <div className="bg-border h-px flex-1" />
        <span className="text-muted-foreground text-xs">{t('or')}</span>
        <div className="bg-border h-px flex-1" />
      </div>

      <div className="flex justify-center">
        <Button
          className={cn(
            'gap-2 transition-shadow',
            isRecording && 'recording-pulse',
          )}
          disabled={disabled}
          onClick={isRecording ? stopRecording : startRecording}
          size="lg"
          variant={isRecording ? 'destructive' : 'outline'}
        >
          {isRecording ? (
            <>
              <Square className="h-4 w-4" />
              {t('stopRecording')}
            </>
          ) : (
            <>
              <Mic className="h-4 w-4" />
              {t('startRecording')}
            </>
          )}
        </Button>
      </div>
    </div>
  );
}
