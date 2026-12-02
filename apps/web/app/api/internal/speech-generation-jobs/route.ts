import { captureException } from '@sentry/nextjs';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { APIErrorResponse } from '@/lib/error-ts';
import { inngest, speechGenerationRequested } from '@/lib/inngest/client';
import {
  canPreviewSpeechGeneration,
  MAX_SCRIPT_LENGTH,
  speechGenerationJobKey,
  splitSpeechGenerationScript,
} from '@/lib/speech-generation/preview';
import { signJobDownload } from '@/lib/speech-generation/storage';
import { createAdminClient } from '@/lib/supabase/admin';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getVoiceByIdAdmin } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import {
  resolveTtsCatalogModel,
  TTS_MODEL_CATALOG,
} from '@/lib/tts/model-catalog';

const requestSchema = z.strictObject({
  id: z.uuid(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i)
    .max(35),
  script: z.string().trim().min(1).max(MAX_SCRIPT_LENGTH),
  style: z.string().trim().max(300).optional(),
  voiceId: z.uuid(),
});

async function getPreviewUser() {
  const supabase = await createClient();
  const claims = await getVerifiedClaims(supabase);
  if (!(claims?.sub && canPreviewSpeechGeneration(claims.sub))) return null;
  return { supabase, userId: claims.sub };
}

export async function POST(request: Request) {
  try {
    const user = await getPreviewUser();
    if (!user) return APIErrorResponse('Not found', 404);
    const result = requestSchema.safeParse(
      await request.json().catch(() => null),
    );
    if (!result.success)
      return APIErrorResponse('Invalid speech generation request', 400);
    const input = result.data;
    const { data: existing, error: lookupError } = await user.supabase
      .from('speech_generation_jobs')
      .select('script, language, voice_id, style, status')
      .eq('id', input.id)
      .maybeSingle();
    if (lookupError) throw lookupError;

    if (existing) {
      if (
        existing.script !== input.script ||
        existing.language !== input.language ||
        existing.voice_id !== input.voiceId ||
        existing.style !== (input.style ?? null)
      ) {
        return APIErrorResponse('Job ID already used', 409);
      }
      if (existing.status !== 'queued') {
        return NextResponse.json({ id: input.id, status: existing.status });
      }
    } else {
      const voice = await getVoiceByIdAdmin(input.voiceId).catch((error) => {
        if (error?.code === 'PGRST116') return null;
        throw error;
      });
      const model = voice && resolveTtsCatalogModel(voice.model);
      if (!(voice && model)) {
        return APIErrorResponse('Select a supported public speech voice', 400);
      }
      if (!splitSpeechGenerationScript(input.script, model)) {
        return APIErrorResponse('Invalid speech segment length or count', 400);
      }
      if (input.style && TTS_MODEL_CATALOG[model].provider !== 'gemini') {
        return APIErrorResponse(
          'This speech voice does not support style',
          400,
        );
      }
      const { error } = await createAdminClient()
        .from('speech_generation_jobs')
        .insert({
          id: input.id,
          user_id: user.userId,
          script: input.script,
          language: input.language,
          voice_id: voice.id,
          voice_name: voice.name,
          model: voice.model,
          style: input.style,
        });
      if (error?.code === '23505')
        return APIErrorResponse('Speech generation job already exists', 409);
      if (error) throw error;
    }

    await inngest.send(
      speechGenerationRequested.create(
        { jobId: input.id },
        { id: `speech-generation-${input.id}` },
      ),
    );
    return NextResponse.json(
      { id: input.id, status: 'queued' },
      { status: 202 },
    );
  } catch (error) {
    captureException(error);
    return APIErrorResponse('Could not queue speech generation job', 503);
  }
}

export async function GET(request: Request) {
  try {
    const user = await getPreviewUser();
    if (!user) return APIErrorResponse('Not found', 404);
    const id = new URL(request.url).searchParams.get('id');
    if (!(z.uuid().safeParse(id).success && id)) {
      return APIErrorResponse('Invalid job ID', 400);
    }
    const { data: job, error } = await user.supabase
      .from('speech_generation_jobs')
      .select('id, status, script, language')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!job) return APIErrorResponse('Not found', 404);

    return NextResponse.json(
      job.status === 'succeeded'
        ? {
            id,
            status: job.status,
            transcript: job.script,
            language: job.language,
            downloadUrl: await signJobDownload(
              speechGenerationJobKey(id, 'speech.mp3'),
            ),
          }
        : { id, status: job.status },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  } catch (error) {
    captureException(error);
    return APIErrorResponse('Could not read speech generation job', 503);
  }
}
