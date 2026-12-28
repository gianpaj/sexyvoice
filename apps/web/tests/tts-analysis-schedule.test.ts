import { InngestTestEngine } from '@inngest/test';
import { afterEach, expect, it, vi } from 'vitest';

import {
  collectBatch,
  listBatches,
  queueAnalysis,
  submitOwner,
} from '@/lib/ai/tts-analysis-jobs';
import { collectTts, submitWeeklyTts } from '@/lib/inngest/tts-analysis';
import { createAdminClient } from '@/lib/supabase/admin';

vi.unmock('@/lib/inngest/client');
vi.mock('@/lib/ai/tts-analysis-jobs', () => ({
  collectBatch: vi.fn(),
  listBatches: vi.fn(),
  queueAnalysis: vi.fn(),
  submitOwner: vi.fn(),
}));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

afterEach(() => {
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});

function schedule(enabled: boolean) {
  vi.stubEnv('VERCEL_ENV', 'production');
  const single = vi.fn().mockResolvedValue({ data: { enabled }, error: null });
  vi.mocked(createAdminClient).mockReturnValue({
    from: () => ({ select: () => ({ single }) }),
  } as unknown as ReturnType<typeof createAdminClient>);
}

it('skips preview deployments and disabled production schedules', async () => {
  schedule(false);
  vi.stubEnv('VERCEL_ENV', 'preview');
  const preview = await new InngestTestEngine({
    function: submitWeeklyTts,
  }).execute();
  expect(preview.result).toEqual({ enabled: false });
  expect(createAdminClient).not.toHaveBeenCalled();
  schedule(false);
  const disabled = await new InngestTestEngine({
    function: collectTts,
  }).execute();
  expect(disabled.result).toEqual({ enabled: false });
  expect(listBatches).not.toHaveBeenCalled();
});

it('submits each eligible owner without waiting for any results', async () => {
  schedule(true);
  vi.mocked(queueAnalysis).mockResolvedValue({ owners: ['a', 'b'], reused: 9 });
  vi.mocked(submitOwner).mockResolvedValue([
    { files: 10, scripts: 7, requests: 1 },
  ]);
  const run = await new InngestTestEngine({
    function: submitWeeklyTts,
  }).execute({ disableImmediateExecution: true });
  expect(run.error).toBeUndefined();
  expect(run.result).toEqual({ reused: 9, batches: 2 });
  expect(
    vi
      .mocked(submitOwner)
      .mock.calls.map((call) => call[1])
      .sort(),
  ).toEqual(['a', 'b']);
  expect(collectBatch).not.toHaveBeenCalled();
});

it('checks outstanding batches once without submitting', async () => {
  schedule(true);
  vi.mocked(listBatches).mockResolvedValue([
    { id: 'b', provider_id: 'p', created_at: '2026-12-01' },
    { id: 'c', provider_id: 'q', created_at: '2026-12-02' },
  ]);
  vi.mocked(collectBatch).mockImplementation(async (_, id) =>
    id === 'b'
      ? { id, status: 'pending', finished: 0, requests: 2 }
      : { id, status: 'collection failed', stage: 'save' },
  );
  const run = await new InngestTestEngine({ function: collectTts }).execute({
    disableImmediateExecution: true,
  });
  expect(run.error).toBeUndefined();
  expect(run.result).toEqual([
    { id: 'b', status: 'pending', finished: 0, requests: 2 },
    { id: 'c', status: 'collection failed', stage: 'save' },
  ]);
  expect(collectBatch).toHaveBeenCalledTimes(2);
  expect(queueAnalysis).not.toHaveBeenCalled();
});
