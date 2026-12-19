import { FinishReason, type GenerateContentResponse } from '@google/genai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

import { POST } from '@/app/api/generate-voice/route';
import { hasUserPaid, insertUsageEvent } from '@/lib/supabase/queries';
import {
  mockUploadFileToR2,
  resetMockGoogleGenAIFactory,
  setMockGoogleGenAIFactory,
} from './setup';

function createResponse(): GenerateContentResponse {
  return {
    candidates: [
      {
        content: {
          parts: [
            {
              inlineData: {
                data: 'UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=',
                mimeType: 'audio/wav',
              },
            },
          ],
        },
        finishReason: FinishReason.STOP,
      },
    ],
    usageMetadata: {
      candidatesTokenCount: 12,
      promptTokenCount: 11,
      totalTokenCount: 23,
    },
  } as GenerateContentResponse;
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(hasUserPaid).mockResolvedValueOnce(true);
});
afterEach(() => resetMockGoogleGenAIFactory());

async function generate() {
  const response = await POST(
    new Request('http://localhost/api/generate-voice', {
      body: JSON.stringify({
        text: 'Hello world',
        voiceId: 'voice-achernar-38-id',
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }),
  );
  return response;
}

it('stores generation tokens and dollar amount once, separately from customer credits', async () => {
  setMockGoogleGenAIFactory(() => ({
    models: {
      async generateContent() {
        return createResponse();
      },
    },
  }));
  expect((await generate()).status).toBe(200);
  const events = vi.mocked(insertUsageEvent).mock.calls.map(([event]) => event);
  expect(events).toHaveLength(2);
  expect(events[0]).toMatchObject({
    creditsUsed: 0,
    dollarAmount: 0.000_114,
    eventKind: 'provider_attempt',
    inputTokens: 11,
    outputTokens: 12,
    totalTokens: 23,
  });
  expect(events[1].dollarAmount).toBeUndefined();
  expect(events[1].creditsUsed).toBeGreaterThan(0);
  expect(events[0].requestId).toEqual(expect.any(String));
  expect(events[0].requestId).not.toBe('');
  expect(events[0].requestId).toBe(events[1].requestId);
});

it('records no-audio usage without falling back to retired models', async () => {
  const generateContent = vi.fn().mockResolvedValue({
    candidates: [{ finishReason: FinishReason.STOP }],
    usageMetadata: {
      candidatesTokenCount: 50,
      promptTokenCount: 100,
      totalTokenCount: 150,
    },
  });
  setMockGoogleGenAIFactory(() => ({ models: { generateContent } }));
  expect((await generate()).status).toBe(503);
  expect(generateContent).toHaveBeenCalledOnce();
  expect(insertUsageEvent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      creditsUsed: 0,
      inputTokens: 100,
      metadata: expect.objectContaining({ outcome: 'no_audio' }),
      model: 'gemini-3.8-flash-tts',
      outputTokens: 50,
      requestId: expect.any(String),
    }),
  );
});

it('retains provider usage when audio upload fails', async () => {
  setMockGoogleGenAIFactory(() => ({
    models: {
      async generateContent() {
        return createResponse();
      },
    },
  }));
  mockUploadFileToR2.mockRejectedValueOnce(new Error('upload unavailable'));
  expect((await generate()).status).toBe(500);
  expect(insertUsageEvent).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      creditsUsed: 0,
      dollarAmount: 0.000_114,
      eventKind: 'provider_attempt',
    }),
  );
});

it('charges the estimate while preserving zero provider tokens', async () => {
  setMockGoogleGenAIFactory(() => ({
    models: {
      async generateContent() {
        return {
          ...createResponse(),
          usageMetadata: {
            candidatesTokenCount: 0,
            promptTokenCount: 0,
            totalTokenCount: 0,
          },
        } as GenerateContentResponse;
      },
    },
  }));
  expect((await generate()).status).toBe(200);
  const events = vi.mocked(insertUsageEvent).mock.calls.map(([event]) => event);
  expect(events[0]).toMatchObject({
    inputTokens: 0,
    outputTokens: 0,
    totalTokens: 0,
  });
  expect(events[1].creditsUsed).toBeGreaterThan(0);
});
