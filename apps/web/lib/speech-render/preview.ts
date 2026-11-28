export const SPEECH_RENDER_MODEL = 'gpro31';
export const MAX_RENDER_SCRIPT_LENGTH = 6000;
export const MAX_RENDER_SEGMENTS = 16;

export function canPreviewSpeechRender(userId: string): boolean {
  const isPreview = process.env.VERCEL_ENV === 'preview';
  const isLocal =
    !process.env.VERCEL_ENV && process.env.NODE_ENV === 'development';
  return (
    (isPreview || isLocal) &&
    (process.env.SPEECH_RENDER_TEST_USER_IDS ?? '')
      .split(',')
      .some((id) => id.trim() === userId)
  );
}

export function speechRenderKey(jobId: string, file: string): string {
  return `speech-render/${jobId}/${file}`;
}
