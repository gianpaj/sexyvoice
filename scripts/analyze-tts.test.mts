import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import analysis from '../apps/web/lib/ai/tts-analysis-batch.ts';
import { analyzeTts } from './analyze-tts.mts';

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
  const files = [
    file('prior', 1),
    file('a', 50_000),
    file('b', 49_999, 'other'),
  ];
  const seen = new Set(['prior']);
  assert.deepEqual(eligibleTtsFiles(files, seen), []);
  files.push(file('c', 1));
  assert.deepEqual(
    eligibleTtsFiles(files, seen).map((row) => row.id),
    ['a', 'c'],
  );
});

test('bounds requests and isolates owners without truncating scripts or exposing identifiers', () => {
  const long = { ...file('first-file', 1), text_content: 'a'.repeat(60_000) };
  const files = [
    long,
    ...Array.from({ length: 101 }, (_, index) => file(String(index), 1)),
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

test('requires a complete partition of inputs and computes group totals locally', () => {
  const [{ context }] = [
    ...prepareTtsRequests([file('a', 45_000), file('b', 6000)]),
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
test('previews metadata, resumes a submitted batch, and retries only failed files', async (t) => {
  function checkSpeechQuery(req: Request, params: URLSearchParams) {
    assert.equal(req.method, 'GET');
    assert.equal(params.get('tts_analysis_files'), 'is.null');
    assert.equal(params.get('status'), 'eq.active');
    assert.equal(params.get('deleted_at'), 'is.null');
    assert.equal(params.get('storage_key'), 'like.generated-audio/%');
    assert.equal(params.get('usage->>userHasPaid'), 'eq.true');
    assert.equal(params.get('credits_used'), 'gt.0');
    assert.equal(params.get('text_content'), 'not.match.^[[:space:]]*$');
  }

  const directory = await mkdtemp(join(tmpdir(), 'tts-analysis-'));
  const path = join(directory, 'report.json');
  const originalEnv = process.env;
  process.env = {
    ...originalEnv,
    NEXT_PUBLIC_SUPABASE_URL: 'http://localhost:54321',
    SUPABASE_SECRET_KEY: 'test',
    XAI_API_BASE_URL: 'https://example.invalid',
    XAI_API_KEY: 'test',
  };
  t.after(async () => {
    process.env = originalEnv;
    await rm(directory, { force: true, recursive: true });
  });
  const files = [
    file('a', 50_001),
    file('b', 60_000, 'second'),
    file('c', 50_000, 'third'),
  ];
  let textReads = 0;
  let batches = 0;
  let deleted = 0;
  let requests: {
    custom_id: string;
    body: { messages: { content: string }[] };
  }[] = [];
  let createStatus = 429;
  const started = Date.now();
  let cutoff = 0;
  let interrupt = true;
  let failWrite = true;
  const saved: { fileIds: string[] }[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (input: string | Request | URL, init?: RequestInit) => {
      const req = new Request(input, init);
      const { pathname, searchParams: params } = new URL(req.url);
      if (pathname === '/rest/v1/rpc/save_tts_analysis') {
        if (failWrite)
          return Response.json({ message: 'write failed' }, { status: 500 });
        const { p_groups } = (await req.json()) as { p_groups: typeof saved };
        saved.push(...p_groups);
        return new Response(null, { status: 204 });
      }
      if (pathname === '/rest/v1/tts_analytics') return Response.json([]);
      if (pathname === '/rest/v1/audio_files') {
        checkSpeechQuery(req, params);
        if (params.get('select')?.includes('text_content')) {
          textReads++;
          return Response.json(
            files.filter((row) => params.get('id')?.includes(row.id)),
          );
        }
        cutoff = Date.parse(params.get('created_at')?.slice(4) ?? '');
        const owner = params
          .getAll('user_id')
          .find((value) => value.startsWith('eq.'))
          ?.slice(3);
        const cursor = params.get('id')?.slice(3) ?? '';
        return Response.json(
          files
            .filter(
              (row) =>
                (!owner || row.user_id === owner) &&
                row.id > cursor &&
                !saved.some((group) => group.fileIds.includes(row.id)),
            )
            .slice(0, 1)
            .map(({ id, created_at, credits_used, user_id }) => ({
              id,
              created_at,
              credits_used,
              user_id,
            })),
        );
      }
      if (pathname === '/v1/files/upload' && req.method === 'DELETE') {
        deleted++;
        return new Response(null, { status: 204 });
      }
      if (pathname === '/v1/files') {
        const upload = (await req.formData()).get('file') as File;
        requests = (await upload.text())
          .trim()
          .split('\n')
          .map((line) => JSON.parse(line));
        return Response.json({ id: 'upload' });
      }
      if (pathname === '/v1/batches') {
        if (createStatus)
          return new Response('Private script', { status: createStatus });
        batches++;
        return Response.json({ batch_id: 'batch' });
      }
      if (pathname === '/v1/batches/batch') {
        if (interrupt) return new Response('Private script', { status: 503 });
        return Response.json({ num_success: requests.length });
      }
      assert.equal(pathname, '/v1/batches/batch/results');
      const indices = JSON.parse(requests[0].body.messages[1].content).map(
        (input: { index: number }) => input.index,
      );
      const content = JSON.stringify({
        groups: [{ ...labels, files: indices }],
      });
      return Response.json({
        results: requests.map(({ custom_id }, i) => ({
          custom_id,
          response: {
            choices: [{ message: { content: i === 0 ? content : 'invalid' } }],
          },
        })),
      });
    },
  );
  const options = { path, submit: true, retry: false };
  const preview = t.mock.method(console, 'table', () => undefined);
  await analyzeTts({ ...options, submit: false });
  assert.deepEqual(preview.mock.calls[0].arguments[0], [
    { userId: 'owner', files: 1, credits: 50_001 },
    { userId: 'second', files: 1, credits: 60_000 },
  ]);
  preview.mock.restore();
  assert.equal(textReads, 0);
  assert.equal(existsSync(path), false);
  assert.equal(batches, 0);
  assert.ok(
    cutoff >= started - 30 * 86_400_000 &&
      cutoff <= Date.now() - 30 * 86_400_000,
  );
  await assert.rejects(analyzeTts({ ...options, userId: 'second' }), {
    message:
      'xAI rejected batch creation (HTTP 429). Files restored to the checkpoint.',
  });
  const rejected = JSON.parse(await readFile(path, 'utf8'));
  assert.equal(rejected.pending, undefined);
  assert.deepEqual(rejected.remaining, ['b']);
  assert.equal(requests.length, 1);
  assert.equal(deleted, 1);
  createStatus = 503;
  const uncertain = { ...options, path: join(directory, 'uncertain.json') };
  await assert.rejects(analyzeTts(uncertain), /Batch creation uncertain/);
  createStatus = 0;
  await assert.rejects(analyzeTts(uncertain), /batch ID was not recorded/);
  assert.equal(batches, 0);
  await assert.rejects(analyzeTts(options), /failed to poll the batch/);
  assert.equal(requests.length, 2);
  assert.doesNotMatch(await readFile(path, 'utf8'), /Private script/);
  interrupt = false;
  await assert.rejects(analyzeTts(options), /Failed to save TTS analysis/);
  assert.equal(
    JSON.parse(await readFile(path, 'utf8')).pending.batchId,
    'batch',
  );
  assert.equal(
    JSON.parse(await readFile(path, 'utf8')).pending.fileId,
    'upload',
  );
  assert.equal(deleted, 1);
  failWrite = false;
  await assert.rejects(analyzeTts(options), /Analysis failed for 1 file/);
  await analyzeTts(options);
  assert.equal(batches, 1);
  assert.equal(deleted, 2);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).failed, ['b']);
  assert.deepEqual(JSON.parse(await readFile(path, 'utf8')).failureReasons, {
    b: 'invalid_response',
  });
  await analyzeTts({ ...options, retry: true });
  assert.equal(requests.length, 1);
  await analyzeTts(options);
  assert.equal(batches, 2);
  const report = JSON.parse(await readFile(path, 'utf8'));
  assert.deepEqual(
    saved.map((group) => group.fileIds),
    [['a'], ['b']],
  );
  assert.equal(report.groups, undefined);
  assert.doesNotMatch(JSON.stringify(saved), /Private script/);
  assert.deepEqual(report.failed, []);
  assert.deepEqual(report.failureReasons, {});
  assert.deepEqual(report.remaining, []);
  await analyzeTts({ ...options, path: join(directory, 'fresh.json') });
  assert.equal(batches, 2);
  files.push(file('d', 50_000));
  await analyzeTts(options);
  assert.equal(batches, 2);
  files.push(file('e', 1));
  await analyzeTts(options);
  assert.equal(batches, 3);
  assert.deepEqual(saved.at(-1)?.fileIds, ['d', 'e']);
});
