import { Buffer } from 'node:buffer';
import { getDeadline, upgradeWebSocket } from '@vercel/functions';
import { connection } from 'next/server';
import type { RawData } from 'ws';

import { APIErrorResponse } from '@/lib/error-ts';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { createClient } from '@/lib/supabase/server';
import { isLocalVoiceChatEnvironment } from '@/lib/voice-chat/access';
import { createVoiceProbe } from '@/lib/voice-websocket/probe';
import {
  MAX_BUFFERED_BYTES,
  MAX_FRAME_BYTES,
} from '@/lib/voice-websocket/protocol';
import { createProbeProviders } from '@/lib/voice-websocket/providers';
import { createAudioSender } from '@/lib/voice-websocket/transport';

export const runtime = 'nodejs';
// Start within the all-plan ceiling. Short leases expose teardown and rotation
// failures cheaply; extending an invocation does not add resumability.
export const maxDuration = 300;

export async function GET(request: Request) {
  const local = isLocalVoiceChatEnvironment();
  const previewAllowlist =
    process.env.VERCEL_ENV === 'preview' &&
    process.env.VOICE_WEBSOCKET_PROBE_ENABLED === 'true'
      ? process.env.VOICE_CHAT_PREVIEW_USER_IDS?.trim()
      : undefined;
  if (!(local || previewAllowlist)) return APIErrorResponse('Not found', 404);
  const url = new URL(request.url);
  if (request.headers.get('origin') !== url.origin)
    return APIErrorResponse('Invalid origin', 403);
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket')
    return APIErrorResponse('WebSocket required', 426);
  const supabase = await createClient();
  const claims = await getVerifiedClaims(supabase);
  if (!claims?.sub) return APIErrorResponse('Unauthorized', 401);
  if (
    !(
      local ||
      previewAllowlist?.split(',').some((id) => id.trim() === claims.sub)
    )
  )
    return APIErrorResponse('Not found', 404);
  const requestedSeconds = Number(url.searchParams.get('leaseSeconds') ?? 60);
  if (
    !Number.isInteger(requestedSeconds) ||
    requestedSeconds < 10 ||
    requestedSeconds > 240
  )
    return APIErrorResponse('Invalid lease', 400);
  const remainingMs =
    (getDeadline()?.getTime() ?? Date.now() + maxDuration * 1000) -
    Date.now() -
    10_000;
  const leaseMs = Math.min(requestedSeconds * 1000, remainingMs);
  if (leaseMs < 1000)
    return APIErrorResponse('Function deadline too close', 503);
  await connection();
  return upgradeWebSocket(
    (socket) =>
      new Promise<void>((resolve) => {
        let probe: ReturnType<typeof createVoiceProbe> | undefined;
        const end = () => {
          probe?.dispose();
          resolve();
        };
        socket.on('close', end);
        socket.on('error', () => {
          socket.close(1011, 'Transport failed');
          end();
        });
        probe = createVoiceProbe({
          leaseMs,
          providers: createProbeProviders(),
          emitAudio: createAudioSender(socket, () => {
            socket.close(1008, 'Client stalled');
            end();
          }),
          close: (code, reason) => {
            socket.close(code, reason);
            end();
          },
          emit: (event) => {
            if (socket.readyState !== 1) return;
            if (socket.bufferedAmount > MAX_BUFFERED_BYTES) {
              socket.close(1008, 'Client too slow');
              end();
              return;
            }
            socket.send(JSON.stringify(event));
          },
        });
        socket.on('message', (data: RawData, binary: boolean) => {
          const bytes = Array.isArray(data)
            ? Buffer.concat(data)
            : Buffer.from(data as ArrayBuffer);
          probe?.receive(binary ? bytes : bytes.toString('utf8'));
        });
      }),
    { maxPayload: MAX_FRAME_BYTES },
  );
}
