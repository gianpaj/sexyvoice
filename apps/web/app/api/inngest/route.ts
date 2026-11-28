import { serve } from 'inngest/next';

import { inngest } from '@/lib/inngest/client';
import { renderSpeech } from '@/lib/inngest/speech-render';

export const runtime = 'nodejs';
export const maxDuration = 240;

export const { GET, POST, PUT } = serve({
  client: inngest,
  functions: [renderSpeech],
});
