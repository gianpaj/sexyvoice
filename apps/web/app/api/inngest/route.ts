import { serve } from 'inngest/next';

import { inngest } from '@/lib/inngest/client';
import { runSpeechGenerationJob } from '@/lib/inngest/speech-generation';
import { collectTts, submitWeeklyTts } from '@/lib/inngest/tts-analysis';

export const runtime = 'nodejs';
export const maxDuration = 240;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [runSpeechGenerationJob, submitWeeklyTts, collectTts],
});
