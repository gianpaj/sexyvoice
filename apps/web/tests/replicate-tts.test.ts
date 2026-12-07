import { HttpResponse, http } from 'msw';
import { afterEach, expect, it, vi } from 'vitest';

import { TTS_MODEL_CATALOG } from '@/lib/tts/model-catalog';
import { requestReplicateTts } from '@/lib/tts/replicate';
import { server } from './setup';

vi.unmock('replicate');

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('sets a provider deadline even when prediction creation times out', async () => {
  vi.stubEnv('REPLICATE_API_TOKEN', 'unit-test-key');
  const controller = new AbortController();
  const timeout = vi
    .spyOn(AbortSignal, 'timeout')
    .mockReturnValueOnce(controller.signal);
  let headers: Headers | undefined;
  server.use(
    http.post('https://api.replicate.com/v1/predictions', ({ request }) => {
      headers = request.headers;
      controller.abort(new DOMException('Timed out', 'TimeoutError'));
      return HttpResponse.json({ id: 'prediction', status: 'starting' });
    }),
  );

  await expect(
    requestReplicateTts({
      model: TTS_MODEL_CATALOG.orpheus.dbModelIds[0],
      text: 'Opening briefing.',
      voiceName: 'tara',
      timeoutSeconds: 90,
    }),
  ).rejects.toMatchObject({ name: 'TimeoutError' });
  expect(timeout).toHaveBeenCalledWith(90_000);
  expect(headers?.get('cancel-after')).toBe('90');
  expect(headers?.get('authorization')).toBe('Bearer unit-test-key');
});
