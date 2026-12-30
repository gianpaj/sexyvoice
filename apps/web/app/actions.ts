'use server';
import { createHash } from 'node:crypto';
// biome-ignore lint/performance/noNamespaceImport: keep Sentry imports consistent with its Next.js integration
import * as Sentry from '@sentry/nextjs';
import { redirect } from 'next/navigation';
import { z } from 'zod';

import { deleteSavedVoice } from '@/lib/clone/delete-saved-voice';
import type { Locale } from '@/lib/i18n/i18n-config';
import { evictAudioUrlCache } from '@/lib/redis/audio-url-cache';
import { deleteFileFromR2 } from '@/lib/storage/upload';
import {
  AccountBillingError,
  acquireAccountBillingOperation,
  commitAccountDeletion,
  releaseAccountBillingOperation,
} from '@/lib/stripe/account-billing';
import {
  expireOpenCheckoutSessions,
  hasOngoingSubscription,
  stripe,
} from '@/lib/stripe/stripe-admin';
import { createAdminClient } from '@/lib/supabase/admin';
import { revokeApiKeys } from '@/lib/supabase/api-keys';
import { getSiteUrlOrigin } from '@/lib/supabase/auth-redirect';
import { cancelMemorySaves, deleteUserMemories } from '@/lib/supabase/memories';
import { getUserByIdWithError } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import { encodedRedirect } from '@/lib/utils';

const { logger, captureException } = Sentry;

const EMAIL_SCHEMA = z.email({ message: 'Invalid email' });

export const forgotPasswordAction = async (formData: FormData) => {
  const email = formData.get('email')?.toString();
  const lang = formData.get('lang')?.toString();

  const result = EMAIL_SCHEMA.safeParse(email);

  if (!result.success) {
    return encodedRedirect('error', `/${lang}/reset-password`, 'generic_error');
  }

  if (!email) {
    return encodedRedirect(
      'error',
      `/${lang}/reset-password`,
      'email_required',
    );
  }

  const supabase = await createClient();
  const origin = getSiteUrlOrigin();
  const callbackUrl = formData.get('callbackUrl')?.toString();
  const updatePasswordPath = `/${lang}/protected/update-password?email=${encodeURIComponent(email)}`;

  if (!origin) {
    return encodedRedirect('error', `/${lang}/reset-password`, 'generic_error');
  }

  const { error } = await supabase.auth.resetPasswordForEmail(email, {
    redirectTo: new URL(updatePasswordPath, origin).toString(),
  });

  if (error) {
    console.error(error.message);
    return encodedRedirect('error', `/${lang}/reset-password`, 'generic_error');
  }

  if (callbackUrl) {
    return redirect(callbackUrl);
  }

  return encodedRedirect('success', `/${lang}/reset-password`, '');
};

export const updatePasswordAction = async (formData: FormData) => {
  const supabase = await createClient();

  const password = formData.get('password') as string;
  const confirmPassword = formData.get('confirmPassword') as string;
  const lang = formData.get('lang')?.toString();

  if (!(password && confirmPassword)) {
    encodedRedirect(
      'error',
      `/${lang}/protected/update-password`,
      'passwords_required',
    );
  }

  if (password !== confirmPassword) {
    encodedRedirect(
      'error',
      `/${lang}/protected/update-password`,
      'passwords_do_not_match',
    );
  }

  const { error } = await supabase.auth.updateUser({
    password,
  });

  if (error) {
    console.error(error);
    let message = 'Password update failed';
    if (error.code === 'same_password') {
      message = 'You already have this password';
    }
    encodedRedirect('error', `/${lang}/protected/update-password`, message);
  }

  encodedRedirect('success', `/${lang}/dashboard`, 'passwords_updated');
};

type AudioFileObject = Pick<Tables<'audio_files'>, 'storage_key' | 'usage'>;

// /api/v1/speech stores its audio in a separate bucket and never uses the
// dashboard URL cache.
const isExternalApiAudio = ({ usage }: AudioFileObject) =>
  typeof usage === 'object' &&
  usage !== null &&
  !Array.isArray(usage) &&
  usage.sourceType === 'api_tts';

const deleteAudioFileObject = async (file: AudioFileObject) => {
  if (!isExternalApiAudio(file)) {
    await deleteFileFromR2(file.storage_key);
    return;
  }

  // Without this guard, deleteFileFromR2 would fall back to the main bucket.
  const speechApiBucket = process.env.R2_SPEECH_API_BUCKET_NAME;
  if (!speechApiBucket) {
    throw new Error('R2_SPEECH_API_BUCKET_NAME is not configured');
  }
  await deleteFileFromR2(file.storage_key, speechApiBucket);
};

export const handleDeleteAccountAction = async ({ lang }: { lang: Locale }) => {
  'use server';

  const supabase = await createClient();

  // biome-ignore lint/plugin/use-verified-claims: Confirm the Auth user before account-wide deletion.
  const { data } = await supabase.auth.getUser();
  const user = data?.user;

  if (!user) {
    throw new Error('User not found');
  }

  if (!user.email) throw new Error('User email not found');

  let stripeId: string | null;
  let billingOperation:
    | Awaited<ReturnType<typeof acquireAccountBillingOperation>>
    | undefined;
  try {
    try {
      billingOperation = await acquireAccountBillingOperation(
        user.id,
        'deletion',
      );
      const { data: profile, error: profileError } = await getUserByIdWithError(
        user.id,
      );

      if (profileError || !profile) {
        throw profileError ?? new Error('User profile not found');
      }

      if (await hasOngoingSubscription(profile.stripe_id)) {
        return { error: 'subscriptionExists' as const };
      }

      if (profile.stripe_id) {
        await expireOpenCheckoutSessions(profile.stripe_id);
        if (await hasOngoingSubscription(profile.stripe_id)) {
          return { error: 'subscriptionExists' as const };
        }
      }
      stripeId = profile.stripe_id;
      await commitAccountDeletion(billingOperation);
    } catch (error) {
      if (error instanceof AccountBillingError) {
        return { error: error.code };
      }
      captureException(error, {
        extra: { context: 'subscription check before account deletion' },
        user: { id: user.id },
      });
      return { error: 'subscriptionCheckFailed' as const };
    }

    const admin = createAdminClient();
    const { data: deletedConversations, error: conversationError } =
      await admin.rpc('erase_account_conversations', { p_user_id: user.id });

    if (conversationError?.code === 'SV409') {
      return { error: 'chatSettlementPending' as const };
    }

    if (conversationError) {
      captureException(conversationError, {
        extra: { context: 'conversation_account_cleanup' },
        user: { id: user.id },
      });
      throw new Error('User deletion failed');
    }

    const deletedAtIso = new Date().toISOString();

    const [
      { data: audio_files, error: audioFilesError },
      { data: customCharacters, error: customCharactersError },
      { data: apiKeys, error: apiKeysError },
      { count: retainedUsageEventsCount, error: usageEventsError },
      { data: voiceReferences, error: voiceReferencesError },
      { data: deletedMemories, error: memoriesDeleteError },
      { error: memorySavesCancelError },
      { data: clearedCallTranscripts, error: transcriptsClearError },
      { error: feedbackDeleteError },
    ] = await Promise.all([
      supabase.from('audio_files').select().eq('user_id', user.id),
      supabase
        .from('characters')
        .select('id, prompt_id')
        .eq('user_id', user.id),
      revokeApiKeys(supabase, user.id),
      supabase
        .from('usage_events')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id),
      supabase
        .from('audio_references')
        .select('id, sample_url, provider, voice_id')
        .eq('user_id', user.id),
      deleteUserMemories(supabase, user.id),
      cancelMemorySaves(admin, user.id),
      // Users cannot write call_sessions, so the verified user's transcripts
      // are cleared with the admin client.
      admin
        .from('call_sessions')
        .update({ transcript: [] })
        .eq('user_id', user.id)
        .select('id'),
      admin.from('feedback').delete().eq('user_id', user.id),
    ]);

    if (feedbackDeleteError) {
      captureException(feedbackDeleteError, {
        extra: { context: 'feedback_account_cleanup' },
        user: { id: user.id },
      });
      throw new Error('User deletion failed');
    }

    if (transcriptsClearError) {
      captureException(transcriptsClearError, {
        extra: { context: 'call_transcript_account_cleanup' },
        user: { id: user.id },
      });
      throw new Error('User deletion failed');
    }

    if (memorySavesCancelError) {
      captureException(memorySavesCancelError, {
        extra: { context: 'call_memory_save_account_cleanup' },
        user: { id: user.id },
      });
      throw new Error('User deletion failed');
    }

    if (memoriesDeleteError) {
      captureException(memoriesDeleteError, {
        extra: { context: 'call_memory_account_cleanup' },
        user: { id: user.id },
      });
      throw new Error('User deletion failed');
    }

    if (
      audioFilesError ||
      customCharactersError ||
      apiKeysError ||
      voiceReferencesError
    ) {
      throw new Error('User deletion failed');
    }

    if (usageEventsError) {
      captureException(usageEventsError, {
        extra: {
          context: 'retained usage event count during account deletion',
        },
        level: 'warning',
        user: { id: user.id },
      });
    }

    if (audio_files) {
      const deletionResults = await Promise.allSettled(
        audio_files.map((file) => deleteAudioFileObject(file)),
      );

      deletionResults.forEach((result, index) => {
        if (result.status === 'rejected') {
          const file = audio_files[index];
          captureException(
            new Error(
              result.reason || 'Failed to delete file from R2 storage.',
            ),
            {
              extra: {
                file,
              },
              user: { id: user.id },
            },
          );
          console.error(
            `Failed to delete file ${file.storage_key} from R2`,
            result.reason,
          );
        }
      });

      await evictAudioUrlCache(
        audio_files
          .filter((file) => !isExternalApiAudio(file))
          .map((file) => file.storage_key),
        { id: user.id },
      );
    }

    const sampleReferences = voiceReferences ?? [];
    const sampleDeletionResults = await Promise.allSettled(
      sampleReferences.map((reference) =>
        deleteSavedVoice(supabase, user.id, reference),
      ),
    );
    sampleDeletionResults.forEach((result, index) => {
      if (result.status === 'rejected') {
        captureException(result.reason, {
          extra: {
            context: 'call_voice_sample_account_cleanup',
            referenceId: sampleReferences[index].id,
          },
          user: { id: user.id },
        });
      }
    });

    const { error: deleteError, data: deleteData } = await admin
      .from('audio_files')
      .update({
        deleted_at: deletedAtIso,
        status: 'deleted',
      })
      .eq('user_id', user.id)
      .select('id');

    // Soft-delete audio first so a pending batch cannot recreate the analysis.
    const { error: analysisError } = await admin
      .from('tts_analysis')
      .delete()
      .eq('user_id', user.id);
    if (analysisError)
      throw new Error('User deletion failed', { cause: analysisError });

    if (customCharacters && customCharacters.length > 0) {
      const characterIds = customCharacters.map((character) => character.id);
      const promptIds = customCharacters
        .map((character) => character.prompt_id)
        .filter((promptId): promptId is string => Boolean(promptId));

      const { error: deleteCharactersError } = await supabase
        .from('characters')
        .delete()
        .in('id', characterIds)
        .eq('user_id', user.id);

      if (deleteCharactersError) {
        throw new Error('User deletion failed');
      }

      if (promptIds.length > 0) {
        const { error: deletePromptsError } = await supabase
          .from('prompts')
          .delete()
          .in('id', promptIds)
          .eq('user_id', user.id);

        if (deletePromptsError) {
          captureException(deletePromptsError, {
            extra: {
              context:
                'custom character prompt cleanup during account deletion',
              promptIds,
            },
            user: { id: user.id },
          });
        }
      }
    }

    if (deleteError) {
      throw new Error('User deletion failed');
    }
    const hash = createHash('sha256')
      .update(user.email.trim().toLowerCase())
      .digest('hex');
    const { data: previousDeletion, error: lookupError } = await admin
      .from('deleted_email_hashes')
      .select('hash')
      .eq('hash', hash)
      .maybeSingle();
    if (lookupError) throw lookupError;

    // Auth and profiles require unique addresses even on a second deletion.
    const suffix = previousDeletion ? user.id.replaceAll('-', '') : '';
    const email = `deleted+${hash.slice(0, 24)}${suffix}@deleted.sexyvoice.invalid`;
    if (stripeId) {
      const options = { timeout: 5000, maxNetworkRetries: 0 };
      try {
        await stripe.customers.update(
          stripeId,
          { email, name: email },
          options,
        );
      } catch (error) {
        const customer = await stripe.customers.retrieve(stripeId, options);
        if (!customer.deleted) throw error;
      }
    }

    // The Auth trigger records the hash and scrubs identities in this transaction.
    const { error: authError } = await admin.auth.admin.updateUserById(
      user.id,
      {
        app_metadata: { account_deleted: true },
        email,
        email_confirm: true,
      },
    );
    if (authError) throw authError;

    // The trigger revoked all sessions. Clear the browser cookies too.
    try {
      const { error: signOutError } = await supabase.auth.signOut({
        scope: 'global',
      });
      if (signOutError) throw signOutError;
    } catch (error) {
      captureException(error, {
        user: { id: user.id },
        extra: { context: 'account_deletion_sign_out' },
      });
    }

    logger.info('User deleted', {
      apiKeysRevoked: apiKeys?.length ?? 0,
      clearedCallTranscripts: clearedCallTranscripts?.length ?? 0,
      deleted: deleteData?.length,
      deletedConversations,
      deletedCustomCharacters: customCharacters?.length ?? 0,
      deletedMemories: deletedMemories?.length ?? 0,
      // usage_events is an immutable audit log protected from deletion by the
      // database. Report retained rows instead of claiming they were removed.
      usageEventsRetained: retainedUsageEventsCount,
      userId: user.id,
    });

    console.log('User deleted', {
      apiKeysRevoked: apiKeys?.length ?? 0,
      clearedCallTranscripts: clearedCallTranscripts?.length ?? 0,
      deleted: deleteData?.length,
      deletedConversations,
      deletedCustomCharacters: customCharacters?.length ?? 0,
      deletedMemories: deletedMemories?.length ?? 0,
      usageEventsRetained: retainedUsageEventsCount,
      userId: user.id,
    });

    return { deleted: true as const, locale: lang };
  } finally {
    if (billingOperation) {
      await releaseAccountBillingOperation(billingOperation);
    }
  }
};
