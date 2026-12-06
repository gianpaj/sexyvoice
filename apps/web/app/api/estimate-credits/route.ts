import { NextResponse } from 'next/server';

import { getCharactersLimit } from '@/lib/ai';
import { APIErrorResponse } from '@/lib/error-ts';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getVoiceById, hasUserPaid } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import { buildGeminiTtsPrompt } from '@/lib/tts/gemini-prompt';
import { estimateCredits, getTtsProvider } from '@/lib/utils';

type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; response: NextResponse };

async function validateRequestBody(
  request: Request,
): Promise<
  ValidationResult<{ text: string; voiceId: string; styleVariant: string }>
> {
  if (request.body === null) {
    return {
      ok: false,
      response: APIErrorResponse('Request body is empty', 400),
    };
  }

  try {
    const body = await request.json();
    const text: string = body.text || '';
    const voiceId: string = body.voiceId || '';
    const styleVariant: string = body.styleVariant || '';

    if (!(text && voiceId)) {
      return {
        ok: false,
        response: APIErrorResponse('Missing required parameters', 400),
      };
    }

    return { data: { styleVariant, text, voiceId }, ok: true };
  } catch (error) {
    if (error instanceof SyntaxError) {
      return {
        ok: false,
        response: APIErrorResponse('Invalid JSON in request body', 400),
      };
    }
    throw error;
  }
}

async function validateUser(): Promise<ValidationResult<{ id: string }>> {
  const supabase = await createClient();
  const claims = await getVerifiedClaims(supabase);

  if (!claims?.sub) {
    return {
      ok: false,
      response: APIErrorResponse('User not found', 401),
    };
  }

  return { data: { id: claims.sub }, ok: true };
}

async function validateVoice(
  voiceId: string,
): Promise<ValidationResult<{ model: string; name: string }>> {
  const voiceObj = await getVoiceById(voiceId);

  if (!voiceObj) {
    return {
      ok: false,
      response: APIErrorResponse('Voice not found', 404),
    };
  }

  const provider = getTtsProvider(voiceObj.model);

  if (!(provider === 'gemini' || provider === 'grok')) {
    return {
      ok: false,
      response: APIErrorResponse(
        'Credit estimation currently supports only gpro and grok voices',
        400,
      ),
    };
  }

  return { data: voiceObj, ok: true };
}

function validateTextLength(
  text: string,
  model: string,
  isPaidUser: boolean,
): ValidationResult<null> {
  const maxLength = getCharactersLimit(model, isPaidUser);

  if (text.length > maxLength) {
    return {
      ok: false,
      response: APIErrorResponse(
        `Text exceeds the maximum length of ${maxLength} characters`,
        400,
      ),
    };
  }

  return { data: null, ok: true };
}

export async function POST(request: Request) {
  try {
    const bodyResult = await validateRequestBody(request);
    if (!bodyResult.ok) {
      return bodyResult.response;
    }

    const { text, voiceId, styleVariant } = bodyResult.data;

    const userResult = await validateUser();
    if (!userResult.ok) {
      return userResult.response;
    }

    const voiceResult = await validateVoice(voiceId);
    if (!voiceResult.ok) {
      return voiceResult.response;
    }

    const isPaidUser = await hasUserPaid(userResult.data.id);

    const model = voiceResult.data.model;
    const textError = validateTextLength(text, model, isPaidUser);
    if (!textError.ok) {
      return textError.response;
    }

    // Use the generation route's reservation estimate so the number shown
    // here is the number held when the user generates.
    const prompt =
      getTtsProvider(model) === 'gemini'
        ? buildGeminiTtsPrompt({ model, styleVariant, text })
        : text;
    const estimatedCredits = estimateCredits(
      prompt,
      voiceResult.data.name,
      model,
      isPaidUser,
    );

    return NextResponse.json({ estimatedCredits });
  } catch (error) {
    console.error('Estimate credits error:', error);
    return APIErrorResponse('Failed to estimate credits', 500);
  }
}
