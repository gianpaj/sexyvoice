import assert from 'node:assert/strict';
import { test } from 'node:test';

import analysis from '../apps/web/lib/ai/tts-analysis-batch.ts';
import jobs from '../apps/web/lib/ai/tts-analysis-jobs.ts';
import { preview } from './analyze-tts.mts';
import { createScriptAdminClient } from './lib/supabase.mts';

const { eligibleTtsFiles, prepareTtsRequests, resolveTtsGroups } = analysis;

function file(id: string, credits: number, user = 'owner') {
  return {
    id,
    user_id: user,
    credits_used: credits,
    created_at: '2026-12-01T00:00:00Z',
    voice_id: 'private-voice',
    text_content: 'Private script',
  };
}

const labels = {
  useCase: 'storytelling',
  format: 'dialogue',
  delivery: 'neutral',
  workflow: 'sequence',
  language: 'en',
};

test('requires strictly more than 50,000 new credits per owner', () => {
  const files = [file('a', 50_000), file('b', 49_999, 'other')];

  assert.deepEqual(eligibleTtsFiles(files, 50_000), []);
  files.push(file('c', 1));
  assert.deepEqual(
    eligibleTtsFiles(files, 50_000).map((row) => row.id),
    ['a', 'c'],
  );
});

test('bounds requests and isolates owners without truncating scripts or exposing identifiers', () => {
  const long = { ...file('first-file', 1), text_content: 'a'.repeat(60_000) };
  const files = [
    long,
    ...Array.from({ length: 101 }, (_, index) => ({
      ...file(String(index), 1),
      text_content: `Private script ${index}`,
    })),
    file('last', 1, 'other'),
  ];
  const jobs = [...prepareTtsRequests(files)];
  assert.deepEqual(
    jobs.map((job) => job.context.files.length),
    [1, 100, 1, 1],
  );
  assert.equal(
    JSON.parse(jobs[0].request.body.messages[1].content)[0].text,
    long.text_content,
  );
  assert.doesNotMatch(
    JSON.stringify(jobs[0].request),
    /private-voice|first-file|owner/,
  );
  assert.doesNotMatch(JSON.stringify(jobs[1].context), /Private script/);
});

test('groups exact repeats across requests by owner and restores every take', () => {
  const jobs = [
    ...prepareTtsRequests([
      file('a', 100),
      { ...file('space', 1), text_content: 'Private script ' },
      ...Array.from({ length: 1000 }, (_, i) => ({
        ...file(String(i), 1),
        text_content: String(i),
      })),
      file('b', 200),
      { ...file('c', 300), voice_id: 'other-voice' },
      file('d', 400, 'second'),
    ]),
  ];
  assert.equal(
    jobs.reduce((sum, job) => sum + job.scriptCount, 0),
    1003,
  );
  assert.deepEqual(
    jobs.at(-1)?.context.files.map((f) => f.id),
    ['d'],
  );
  const { request, context } = jobs[0];
  const inputs = JSON.parse(request.body.messages[1].content);
  assert.deepEqual(inputs[0], {
    index: 0,
    text: 'Private script',
    voices: { 0: 2, 1: 1 },
  });
  assert.equal(inputs[1].text, 'Private script ');
  assert.doesNotMatch(JSON.stringify(request), /private-voice|other-voice/);
  const groups = resolveTtsGroups(context, {
    customId: context.id,
    errorMessage: null,
    content: JSON.stringify({
      groups: [
        { ...labels, files: [0] },
        {
          ...labels,
          files: inputs.slice(1).map((item: { index: number }) => item.index),
        },
      ],
    }),
  });
  assert.deepEqual(groups?.[0], {
    ...labels,
    userId: 'owner',
    fileIds: ['a', 'b', 'c'],
    credits: 600,
    characters: 42,
  });
});

test('resumes checkpoints with one index per original file', () => {
  const context = {
    id: 'batch',
    userId: 'owner',
    files: ['a', 'b'].map((id) => ({ id, credits: 10, characters: 14 })),
  };
  const groups = resolveTtsGroups(context, {
    customId: context.id,
    errorMessage: null,
    content: JSON.stringify({ groups: [{ ...labels, files: [0, 1] }] }),
  });
  assert.deepEqual(groups?.[0].fileIds, ['a', 'b']);
});

test('requires a complete partition of inputs and computes group totals locally', () => {
  const [{ context }] = [
    ...prepareTtsRequests([
      file('a', 45_000),
      { ...file('b', 6000), text_content: 'Private Script' },
    ]),
  ];
  function resolve(groups: number[][]) {
    return resolveTtsGroups(context, {
      customId: context.id,
      errorMessage: null,
      content: JSON.stringify({
        groups: groups.map((files) => ({
          ...labels,
          files,
          credits: 999,
          quote: 'Private script',
        })),
      }),
    });
  }
  assert.equal(resolveTtsGroups(context), null);
  for (const groups of [[[0]], [[1, 1]], [[0, 2]], [[0, 1], [0]]])
    assert.equal(resolve(groups), null);
  assert.deepEqual(resolve([[1, 0]]), [
    {
      ...labels,
      userId: 'owner',
      fileIds: ['b', 'a'],
      credits: 51_000,
      characters: 28,
    },
  ]);
});

// biome-ignore lint/style/noDoneCallback: node:test supplies a TestContext.
test('submits independent batches without polling, then collects each once', async (t) => {
  const original = process.env;
  process.env = {
    ...original,
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SECRET_KEY: 'test',
    XAI_API_BASE_URL: 'https://example.invalid',
    XAI_API_KEY: 'test',
  };
  t.after(() => {
    process.env = original;
  });
  const rows = Array.from({ length: 1001 }, (_, i) => ({
    ...file(String(i).padStart(4, '0'), 60),
    text_content: `Private script ${i}`,
    credit_threshold: 50_000,
    owner_key: 'opaque',
    queued: true,
    failure: null,
  }));
  const batches = new Map<string, Tables<'tts_analysis_batches'>>();
  let uploads = 0;
  let polls = 0;
  let creates = 0;
  let cleaned = 0;
  let status = 0;
  let writes = 0;
  let slots = 0;
  let attempts = 0;
  let expired = false;
  let timeout = false;
  let pending = true;
  let failSave = true;
  const saved: {
    p_groups: { fileIds: string[] }[];
    p_failures: Record<string, string>;
  }[] = [];
  const queries: URLSearchParams[] = [];
  let queueArgs: unknown;
  let queueTimeout = true;
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | Request | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const { pathname, searchParams: params } = new URL(req.url);
      const id = params.get('id')?.slice(3) ?? '';
      if (pathname === '/rest/v1/tts_analysis_candidates') {
        queries.push(params);
        const text = params.get('select')?.includes('text_content');

        const page = rows
          .filter((row) => row.id > id)
          .slice(0, Number(params.get('limit')));
        return Response.json(
          text
            ? page
            : page.map((row) => ({ ...row, text_content: undefined })),
        );
      }
      if (pathname === '/rest/v1/rpc/queue_tts_analysis') {
        if (queueTimeout) {
          return Response.json(
            { code: '57014', message: 'private database details' },
            { status: 500 },
          );
        }
        queueArgs = await req.json();
        return Response.json(5);
      }
      if (pathname === '/rest/v1/tts_analysis_batches') {
        if (req.method === 'POST') {
          const data = (await req.json()) as Tables<'tts_analysis_batches'>;

          data.created_at = new Date().toISOString();
          batches.set(data.id, data);
        } else if (req.method === 'PATCH') {
          if (++writes === 1)
            return Response.json({ message: 'busy' }, { status: 500 });
          const batch = batches.get(id)!;
          Object.assign(batch, await req.json());
          return Response.json({ id });
        } else if (req.method === 'DELETE') batches.delete(id);
        else if (params.get('select') === '*')
          return Response.json([batches.get(id)]);
        else
          return Response.json(
            [...batches.values()]
              .filter((b) => b.id > id)
              .sort((a, b) => a.id.localeCompare(b.id)),
          );
        return new Response(null, { status: 204 });
      }
      if (pathname === '/v1/files')
        return Response.json({ id: String(++uploads) });
      if (req.method === 'DELETE') {
        cleaned++;
        return new Response(null, { status: 204 });
      }
      if (pathname === '/rest/v1/rpc/reserve_tts_create_slot') {
        slots++;
        return Response.json(0);
      }
      if (pathname === '/v1/batches') {
        attempts++;
        if (attempts === 1) return new Response('busy', { status: 429 });
        if (status) return new Response('Private script', { status });
        creates++;
        return Response.json({ batch_id: String(creates) });
      }
      if (pathname === '/rest/v1/rpc/finish_tts_batch') {
        if (failSave)
          return Response.json({ message: 'failed' }, { status: 500 });
        const data = (await req.json()) as (typeof saved)[number] & {
          p_id: string;
        };
        saved.push(data);
        batches.delete(data.p_id);
        return new Response(null, { status: 204 });
      }
      if (expired) return new Response('Private script', { status: 410 });
      const batch = [...batches.values()].find(
        (b) => b.provider_id === pathname.split('/')[3],
      )!;
      const contexts = batch.contexts as unknown as {
        id: string;
        files: unknown[];
      }[];
      if (!pathname.endsWith('/results')) {
        polls++;
        return Response.json(
          pending ? { num_pending: 1 } : { num_success: contexts.length },
        );
      }
      if (timeout) throw new Error('Private script');
      return Response.json({
        results: contexts.map((context) => ({
          custom_id: context.id,
          response: {
            choices: [
              {
                message: {
                  content:
                    context.files.length === 1
                      ? 'invalid'
                      : JSON.stringify({
                          groups: [
                            {
                              ...labels,
                              files: context.files.map((_, i) => i),
                            },
                          ],
                        }),
                },
              },
            ],
          },
        })),
      });
    },
  );
  const db = createScriptAdminClient();
  assert.deepEqual(await preview(db, 'owner'), [
    { userId: 'owner', files: 1001, credits: 60_060 },
  ]);
  await assert.rejects(jobs.queueAnalysis(db), {
    message:
      'Supabase cancelled the TTS queue query or it timed out (57014). No new batches were submitted.',
  });
  queueTimeout = false;
  assert.deepEqual(await jobs.queueAnalysis(db, 'owner', true), {
    reused: 5,
    owners: ['opaque'],
  });
  assert.equal(uploads, 0);
  const stats = await jobs.submitOwner(db, 'opaque');
  assert.deepEqual(
    stats.map((batch) => batch.files),
    [1000, 1],
  );
  assert.deepEqual(queueArgs, { p_user: 'owner', p_retry: true });
  assert.ok(
    queries.every((q) =>
      q.get('select')?.includes('text_content')
        ? q.get('owner_key') === 'eq.opaque'
        : q.get('user_id') === 'eq.owner',
    ),
  );
  assert.ok(
    queries
      .filter((q) => q.get('select')?.includes('text_content'))
      .every((q) => q.get('failure') === 'is.null'),
  );
  assert.doesNotMatch(JSON.stringify([...batches.values()]), /Private script/);
  assert.equal(creates, 2);
  assert.equal(writes, 3);
  assert.equal(slots, 3);
  assert.equal(attempts, 3);
  assert.equal(uploads, 2);
  assert.equal(polls, 0);
  const ids = (await jobs.listBatches(db)).map((b) => b.id);
  assert.equal(ids.length, 2);
  assert.equal((await jobs.collectBatch(db, ids[0])).status, 'pending');
  assert.equal(polls, 1);
  batches.get(ids[0])!.created_at = new Date(
    Date.now() - 86_400_000,
  ).toISOString();
  assert.equal((await jobs.collectBatch(db, ids[0])).status, 'overdue');
  assert.equal(batches.size, 2);
  pending = false;
  timeout = true;
  assert.deepEqual(await jobs.collectBatch(db, ids[0]), {
    id: ids[0],
    status: 'collection failed',
    stage: 'fetch results',
  });
  timeout = false;
  assert.deepEqual(await jobs.collectBatch(db, ids[0]), {
    id: ids[0],
    status: 'collection failed',
    stage: 'save',
  });
  assert.equal(cleaned, 0);
  failSave = false;
  await jobs.parallel(ids, (id) => jobs.collectBatch(db, id));
  assert.equal(
    saved.flatMap((s) => s.p_groups.flatMap((g) => g.fileIds)).length,
    1000,
  );
  assert.deepEqual(
    saved.flatMap((s) => Object.keys(s.p_failures)),
    ['1000'],
  );
  assert.equal(cleaned, 2);
  assert.equal(batches.size, 0);
  const staleId = 'stale';
  batches.set(staleId, {
    id: staleId,
    provider_id: 'expired',
    input_id: null,
    created_at: new Date().toISOString(),
    contexts: [{ id: 'expired', files: [{ id: 'lost' }] }],
  });
  expired = true;
  assert.deepEqual(await jobs.collectBatch(db, staleId), {
    id: staleId,
    status: 'collection failed',
    httpStatus: 410,
    stage: 'poll',
  });
  batches.get(staleId)!.created_at = new Date(
    Date.now() - 48 * 3_600_000,
  ).toISOString();
  assert.equal((await jobs.collectBatch(db, staleId)).status, 'collected');
  assert.deepEqual(saved.at(-1)?.p_failures, { lost: 'missing_result' });
  expired = false;
  status = 400;
  await assert.rejects(
    jobs.submitOwner(db, 'opaque'),
    /^AggregateError: xAI rejected batch creation \(HTTP 400\)\. Files remain queued\.\nxAI rejected batch creation \(HTTP 400\)\. Files remain queued\.$/,
  );
  assert.equal(batches.size, 0);
  status = 503;
  await assert.rejects(
    jobs.submitOwner(db, 'opaque'),
    /^AggregateError: Batch creation uncertain\. Check xAI for tts-analysis-[a-f0-9-]+ before resuming\.\nBatch creation uncertain\. Check xAI for tts-analysis-[a-f0-9-]+ before resuming\.$/,
  );
  assert.equal(batches.size, 2);
  assert.equal(attempts, 7);
});
