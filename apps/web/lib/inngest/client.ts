import { eventType, Inngest } from 'inngest';
import { z } from 'zod';

export const speechGenerationRequested = eventType(
  'speech/generation.requested',
  {
    schema: z.object({ jobId: z.uuid() }),
  },
);

export const inngest = new Inngest({
  id: 'my-app',
  checkpointing: { maxRuntime: '100s' },
});
