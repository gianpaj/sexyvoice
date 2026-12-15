import { captureException } from '@sentry/nextjs';
import { NextResponse } from 'next/server';
import { z } from 'zod';

import { normalizeModelId } from '@/data/models';
import { CLONED_VOICE_ID } from '@/lib/call-voices';
import { MAX_CUSTOM_CHARACTERS } from '@/lib/characters';
import { APIErrorResponse } from '@/lib/error-ts';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { resolveCallVoice } from '@/lib/supabase/call-voices';
import { countUserCallCharacters, hasUserPaid } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';

const MAX_NAME_LENGTH = 50;
const MAX_PROMPT_LENGTH = 5000;

// ── Zod Schemas ──

const sessionConfigSchema = z.object({
  audioReferenceId: z.uuid().optional(),
  maxOutputTokens: z.number().nullable(),
  // Normalized before it is spread into the session_config JSONB, so a stale
  // client cannot write a retired model id back into a row that was just
  // cleaned up.
  model: z.string().min(1, 'Model is required').transform(normalizeModelId),
  temperature: z.number().min(0).max(1.2),
  voice: z.string().min(1, 'Voice is required'),
});

const createOrUpdateSchema = z.object({
  id: z.uuid().optional(),
  localizedDescriptions: z.record(z.string(), z.string()).optional(),
  localizedPrompts: z.record(z.string(), z.string()).optional(),
  name: z
    .string()
    .trim()
    .min(1, 'Name is required')
    .max(
      MAX_NAME_LENGTH,
      `Name must be ${MAX_NAME_LENGTH} characters or fewer`,
    ),
  prompt: z
    .string({ message: 'Prompt is required' })
    .max(
      MAX_PROMPT_LENGTH,
      `Prompt must be ${MAX_PROMPT_LENGTH} characters or fewer`,
    ),
  sessionConfig: sessionConfigSchema,
  voiceName: z.string().min(1, 'Voice name is required'),
});

const deleteSchema = z.object({
  id: z.uuid(),
});

type CreateOrUpdateBody = z.infer<typeof createOrUpdateSchema>;

/** Human-readable labels for top-level body fields. */
const fieldLabels: Record<string, string> = {
  id: 'Character ID',
  sessionConfig: 'Session config',
};

function formatZodError(error: z.ZodError): string {
  const issue = error.issues[0];
  if (!issue) return 'Validation error';

  // For "expected X, received undefined" on a top-level key, produce a
  // friendlier "<Label> is required" message.
  if (
    issue.code === 'invalid_type' &&
    issue.message.includes('received undefined') &&
    issue.path.length === 1
  ) {
    const label = fieldLabels[String(issue.path[0])];
    if (label) return `${label} is required`;
  }

  return issue.message;
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const claims = await getVerifiedClaims(supabase);

    if (!claims?.sub) {
      return APIErrorResponse('Unauthorized', 401);
    }

    // Check if user has paid
    const isPaid = await hasUserPaid(claims.sub);
    if (!isPaid) {
      return APIErrorResponse('Custom characters require a paid account', 403);
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return APIErrorResponse('Invalid JSON in request body', 400);
    }

    const parsed = createOrUpdateSchema.safeParse(rawBody);
    if (!parsed.success) {
      return APIErrorResponse(formatZodError(parsed.error), 400);
    }

    const body: CreateOrUpdateBody = parsed.data;

    const resolvedVoice = await resolveCallVoice(
      { ...body.sessionConfig, voice: body.voiceName },
      claims.sub,
    );
    if (!resolvedVoice)
      return APIErrorResponse('Voice no longer available', 400);
    // A saved voice is an audio reference, not a voices row.
    const voiceObj = {
      id: body.sessionConfig.audioReferenceId
        ? CLONED_VOICE_ID
        : resolvedVoice.id,
    };

    const isUpdate = !!body.id;

    if (isUpdate) {
      // ── UPDATE existing character ──

      // Verify character exists, is not predefined, and belongs to user
      const { data: existingCharacter, error: fetchError } = await supabase
        .from('characters')
        .select('id, prompt_id, user_id, is_public')
        .eq('id', body.id!)
        .single();

      if (fetchError || !existingCharacter) {
        return APIErrorResponse('Character not found', 404);
      }
      if (existingCharacter.is_public) {
        return APIErrorResponse('Cannot modify predefined characters', 403);
      }
      if (existingCharacter.user_id !== claims.sub) {
        return APIErrorResponse('Character not found', 404);
      }

      // Update prompt
      const { error: promptUpdateError } = await supabase
        .from('prompts')
        .update({
          localized_prompts: body.localizedPrompts ?? {},
          prompt: body.prompt,
        })
        .eq('id', existingCharacter.prompt_id);

      if (promptUpdateError) {
        captureException(promptUpdateError, {
          extra: { characterId: body.id, userId: claims.sub },
        });
        return APIErrorResponse('Failed to update prompt', 500);
      }

      // Update character
      const { data: updatedCharacter, error: charUpdateError } = await supabase
        .from('characters')
        .update({
          localized_descriptions: body.localizedDescriptions ?? {},
          name: body.name,
          session_config: {
            ...body.sessionConfig,
            voice: body.voiceName,
          },
          voice_id: voiceObj.id,
        })
        .eq('id', body.id!)
        .select(
          `
          id, name, localized_descriptions, image, session_config, sort_order, is_public,
          voice_id,
          voices ( name, sample_url ),
          prompt_id,
          prompts ( prompt, localized_prompts )
        `,
        )
        .single();

      if (charUpdateError) {
        captureException(charUpdateError, {
          extra: { characterId: body.id, userId: claims.sub },
        });
        return APIErrorResponse('Failed to update character', 500);
      }

      return NextResponse.json(updatedCharacter);
    }

    // ── CREATE new character ──

    // Check limit
    const currentCount = await countUserCallCharacters(claims.sub);
    if (currentCount >= MAX_CUSTOM_CHARACTERS) {
      return APIErrorResponse(
        `Maximum of ${MAX_CUSTOM_CHARACTERS} custom characters reached`,
        400,
      );
    }

    // Insert prompt first
    const { data: newPrompt, error: promptInsertError } = await supabase
      .from('prompts')
      .insert({
        is_public: false,
        localized_prompts: body.localizedPrompts ?? {},
        prompt: body.prompt,
        type: 'call' as const,
        user_id: claims.sub,
      })
      .select('id')
      .single();

    if (promptInsertError || !newPrompt) {
      captureException(promptInsertError, {
        extra: { userId: claims.sub },
      });
      return APIErrorResponse('Failed to create prompt', 500);
    }

    // Insert character
    const { data: newCharacter, error: charInsertError } = await supabase
      .from('characters')
      .insert({
        is_public: false,
        localized_descriptions: body.localizedDescriptions ?? {},
        name: body.name,
        prompt_id: newPrompt.id,
        session_config: {
          ...body.sessionConfig,
          voice: body.voiceName,
        },
        sort_order: currentCount,
        user_id: claims.sub,
        voice_id: voiceObj.id,
      })
      .select(
        `
        id, name, localized_descriptions, image, session_config, sort_order, is_public,
        voice_id,
        voices ( name, sample_url ),
        prompt_id,
        prompts ( prompt, localized_prompts )
      `,
      )
      .single();

    if (charInsertError || !newCharacter) {
      captureException(charInsertError, {
        extra: { promptId: newPrompt.id, userId: claims.sub },
      });
      // Clean up orphaned prompt
      await supabase.from('prompts').delete().eq('id', newPrompt.id);
      return APIErrorResponse('Failed to create character', 500);
    }

    return NextResponse.json(newCharacter, { status: 201 });
  } catch (error) {
    captureException(error);
    return APIErrorResponse('Internal server error', 500);
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = await createClient();
    const claims = await getVerifiedClaims(supabase);

    if (!claims?.sub) {
      return APIErrorResponse('Unauthorized', 401);
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return APIErrorResponse('Invalid JSON in request body', 400);
    }

    const parsed = deleteSchema.safeParse(rawBody);
    if (!parsed.success) {
      return APIErrorResponse(formatZodError(parsed.error), 400);
    }

    const { id } = parsed.data;

    // Fetch character to get prompt_id and verify ownership
    const { data: character, error: fetchError } = await supabase
      .from('characters')
      .select('id, prompt_id, user_id, is_public')
      .eq('id', id)
      .single();

    if (fetchError || !character) {
      return APIErrorResponse('Character not found', 404);
    }
    if (character.is_public) {
      return APIErrorResponse('Cannot delete predefined characters', 403);
    }
    if (character.user_id !== claims.sub) {
      return APIErrorResponse('Character not found', 404);
    }

    // Delete character first
    const { error: charDeleteError } = await supabase
      .from('characters')
      .delete()
      .eq('id', id)
      .eq('user_id', claims.sub)
      .eq('is_public', false);

    if (charDeleteError) {
      captureException(charDeleteError, {
        extra: { characterId: id, userId: claims.sub },
      });
      return APIErrorResponse('Failed to delete character', 500);
    }

    // Delete the orphaned prompt
    const { error: promptDeleteError } = await supabase
      .from('prompts')
      .delete()
      .eq('id', character.prompt_id)
      .eq('user_id', claims.sub);

    if (promptDeleteError) {
      // Non-critical: log but don't fail the request
      captureException(promptDeleteError, {
        extra: {
          characterId: id,
          context: 'orphaned prompt cleanup',
          promptId: character.prompt_id,
          userId: claims.sub,
        },
      });
    }

    return NextResponse.json({ success: true });
  } catch (error) {
    captureException(error);
    return APIErrorResponse('Internal server error', 500);
  }
}
