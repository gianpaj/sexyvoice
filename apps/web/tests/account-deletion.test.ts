import { captureException, logger } from '@sentry/nextjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { handleDeleteAccountAction } from '@/app/actions';
import { deleteInworldVoice } from '@/lib/clone/inworld';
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
import { getUserByIdWithError } from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import { encodedRedirect } from '@/lib/utils';

vi.mock('@/lib/storage/upload', () => ({
  deleteFileFromR2: vi.fn(),
}));
vi.mock('@/lib/redis/audio-url-cache', () => ({
  evictAudioUrlCache: vi.fn(),
}));
vi.mock('@/lib/clone/inworld', () => ({ deleteInworldVoice: vi.fn() }));
const deleteMistralVoice = vi.hoisted(() => vi.fn());
vi.mock('@/lib/clone/mistral', () => ({
  getMistralClient: () => ({
    audio: { voices: { delete: deleteMistralVoice } },
  }),
}));

vi.mock('@/lib/stripe/stripe-admin', () => ({
  expireOpenCheckoutSessions: vi.fn(),
  hasOngoingSubscription: vi.fn(),
  stripe: { customers: { retrieve: vi.fn(), update: vi.fn() } },
}));

vi.mock('@/lib/stripe/account-billing', async (importOriginal) => {
  const { AccountBillingError } =
    await importOriginal<typeof import('@/lib/stripe/account-billing')>();
  return {
    AccountBillingError,
    acquireAccountBillingOperation: vi.fn(),
    commitAccountDeletion: vi.fn(),
    releaseAccountBillingOperation: vi.fn(),
  };
});

vi.mock('@/lib/supabase/queries', () => ({
  getUserByIdWithError: vi.fn(),
}));

vi.mock('@/lib/supabase/admin', () => ({
  createAdminClient: vi.fn(),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: vi.fn(),
}));

vi.mock('@/lib/utils', () => ({
  encodedRedirect: vi.fn(),
}));

function createReadQuery(result: object) {
  const query = {
    eq: vi.fn(),
    select: vi.fn(),
  };
  query.select.mockReturnValue(query);
  query.eq.mockResolvedValue(result);
  return query;
}

function createUpdateQuery(result: object) {
  const query = {
    eq: vi.fn(),
    select: vi.fn().mockResolvedValue(result),
    update: vi.fn(),
  };
  query.eq.mockReturnValue(query);
  query.update.mockReturnValue(query);
  return query;
}

function setupAccountDeletion({
  conversationResult = { data: 2, error: null },
  audioFiles = [{ id: 'audio-1', storage_key: 'audio/one.mp3', usage: null }],
  feedbackResult = { error: null },
  usageResult = { count: 3, error: null },
  memoryResult = { data: [{ id: 1 }, { id: 2 }], error: null },
  transcriptResult = { data: [{ id: 'call-1' }], error: null },
  apiKeysResult = { data: [{ id: 'key-1' }, { id: 'key-2' }], error: null },
  references = [],
}: {
  conversationResult?: {
    data: number | null;
    error: (Error & { code?: string }) | null;
  };
  audioFiles?: { id: string; storage_key: string; usage: object | null }[];
  feedbackResult?: { error: Error | null };
  usageResult?: { count: number | null; error: Error | null };
  memoryResult?: { data: { id: number }[] | null; error: Error | null };
  transcriptResult?: { data: { id: string }[] | null; error: Error | null };
  apiKeysResult?: { data: { id: string }[] | null; error: Error | null };
  references?: {
    id: string;
    sample_url: string | null;
    provider?: string;
    voice_id?: string;
  }[];
} = {}) {
  const audioRead = createReadQuery({ data: audioFiles, error: null });
  const charactersRead = createReadQuery({ data: [], error: null });
  const apiKeysUpdate = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockResolvedValue(apiKeysResult),
  };
  const usageRead = createReadQuery(usageResult);
  const transcriptUpdate = {
    update: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockResolvedValue(transcriptResult),
  };
  const memoryDelete = {
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    select: vi.fn().mockResolvedValue(memoryResult),
  };
  const referenceUpdate = {
    eq: vi.fn().mockReturnThis(),
    then: (resolve: (value: object) => unknown) => resolve({ error: null }),
  };
  const referenceRead = {
    ...createReadQuery({ data: references, error: null }),
    delete: vi.fn(() => referenceUpdate),
  };
  const sessionSupabase = {
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user: { email: 'user@example.com', id: 'user-1' } },
      }),
      signOut: vi.fn().mockResolvedValue({ error: null }),
    },
    from: vi.fn((table: string) => {
      if (table === 'audio_files') return audioRead;
      if (table === 'characters') return charactersRead;
      if (table === 'api_keys') return apiKeysUpdate;
      if (table === 'usage_events') return usageRead;
      if (table === 'audio_references') return referenceRead;
      if (table === 'agent_memories') return memoryDelete;
      throw new Error(`Unexpected table: ${table}`);
    }),
  };

  const audioUpdate = createUpdateQuery({
    data: audioFiles.map(({ id }) => ({ id })),
    error: null,
  });
  const analysisDelete = {
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockResolvedValue({ error: null }),
  };
  const feedbackDelete = {
    delete: vi.fn().mockReturnThis(),
    eq: vi.fn().mockResolvedValue(feedbackResult),
  };
  const hashes = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null, error: null }),
  };
  const updateUserById = vi.fn().mockResolvedValue({ error: null });
  const adminSupabase = {
    auth: { admin: { updateUserById } },
    from: vi.fn((table: string) => {
      if (table === 'deleted_email_hashes') return hashes;
      if (table === 'call_sessions') return transcriptUpdate;
      if (table === 'tts_analysis') return analysisDelete;
      if (table === 'feedback') return feedbackDelete;
      return audioUpdate;
    }),
    rpc: vi.fn().mockResolvedValue(conversationResult),
  };

  vi.mocked(createClient).mockResolvedValue(sessionSupabase as never);
  vi.mocked(createAdminClient).mockReturnValue(adminSupabase as never);

  return {
    adminSupabase,
    hashes,
    updateUserById,
    apiKeysUpdate,
    audioUpdate,
    feedbackDelete,
    analysisDelete,
    memoryDelete,
    transcriptUpdate,
    sessionSupabase,
    referenceRead,
    referenceUpdate,
  };
}

describe('account deletion', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(acquireAccountBillingOperation).mockResolvedValue({
      checkoutExpiresAt: 0,
      token: 'deletion-token',
      userId: 'user-1',
    });
    vi.mocked(commitAccountDeletion).mockResolvedValue(undefined);
    vi.mocked(expireOpenCheckoutSessions).mockResolvedValue(undefined);
    vi.mocked(deleteFileFromR2).mockResolvedValue(undefined);
    vi.mocked(deleteInworldVoice).mockResolvedValue(undefined);
    vi.mocked(getUserByIdWithError).mockResolvedValue({
      data: { stripe_id: 'cus_123' },
      error: null,
    } as never);
    vi.mocked(hasOngoingSubscription).mockResolvedValue(false);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('blocks subscribers before any account or file changes', async () => {
    const { sessionSupabase, updateUserById } = setupAccountDeletion();
    vi.mocked(hasOngoingSubscription).mockResolvedValue(true);

    await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
      error: 'subscriptionExists',
    });

    expect(getUserByIdWithError).toHaveBeenCalledWith('user-1');
    expect(hasOngoingSubscription).toHaveBeenCalledWith('cus_123');
    expect(updateUserById).not.toHaveBeenCalled();
    expect(sessionSupabase.from).not.toHaveBeenCalled();
    expect(deleteFileFromR2).not.toHaveBeenCalled();
    expect(createAdminClient).not.toHaveBeenCalled();
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(encodedRedirect).not.toHaveBeenCalled();
    expect(expireOpenCheckoutSessions).not.toHaveBeenCalled();
    expect(commitAccountDeletion).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('blocks a subscription that appears while open sessions are closed', async () => {
    const { updateUserById } = setupAccountDeletion();
    vi.mocked(hasOngoingSubscription)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);

    await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
      error: 'subscriptionExists',
    });

    expect(expireOpenCheckoutSessions).toHaveBeenCalledWith('cus_123');
    expect(commitAccountDeletion).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
    expect(deleteFileFromR2).not.toHaveBeenCalled();
  });

  it.each(['reservation', 'expiration', 'commit'] as const)(
    'makes no account changes when %s fails',
    async (failure) => {
      const { updateUserById } = setupAccountDeletion();
      const error = new Error('Billing coordination failed');
      const operation = {
        commit: commitAccountDeletion,
        expiration: expireOpenCheckoutSessions,
        reservation: acquireAccountBillingOperation,
      }[failure];
      vi.mocked(operation).mockRejectedValueOnce(error);

      await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
        error: 'subscriptionCheckFailed',
      });

      expect(updateUserById).not.toHaveBeenCalled();
      expect(deleteFileFromR2).not.toHaveBeenCalled();
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(captureException).toHaveBeenCalledWith(error, expect.any(Object));
    },
  );

  it.each(['accountBillingBlocked', 'accountBillingBusy'] as const)(
    'returns %s without reporting an exception or changing account data',
    async (code) => {
      const { sessionSupabase, updateUserById } = setupAccountDeletion();
      vi.mocked(acquireAccountBillingOperation).mockRejectedValueOnce(
        new AccountBillingError(code),
      );

      await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
        error: code,
      });

      expect(captureException).not.toHaveBeenCalled();
      expect(getUserByIdWithError).not.toHaveBeenCalled();
      expect(hasOngoingSubscription).not.toHaveBeenCalled();
      expect(updateUserById).not.toHaveBeenCalled();
      expect(deleteFileFromR2).not.toHaveBeenCalled();
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
      expect(releaseAccountBillingOperation).not.toHaveBeenCalled();
    },
  );

  it.each(['profile error', 'missing profile', 'Stripe error'])(
    'blocks deletion when the subscription check fails with %s',
    async (failure) => {
      const { sessionSupabase, updateUserById } = setupAccountDeletion();
      const error = new Error('Lookup failed');
      if (failure === 'Stripe error') {
        vi.mocked(hasOngoingSubscription).mockRejectedValueOnce(error);
      } else {
        vi.mocked(getUserByIdWithError).mockResolvedValueOnce({
          data: null,
          error: failure === 'profile error' ? error : null,
        } as never);
      }

      await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
        error: 'subscriptionCheckFailed',
      });

      expect(captureException).toHaveBeenCalled();
      expect(updateUserById).not.toHaveBeenCalled();
      expect(sessionSupabase.from).not.toHaveBeenCalled();
      expect(deleteFileFromR2).not.toHaveBeenCalled();
      expect(createAdminClient).not.toHaveBeenCalled();
      expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
      expect(encodedRedirect).not.toHaveBeenCalled();
    },
  );

  it('rejects unauthenticated requests before checking subscriptions', async () => {
    const { sessionSupabase, updateUserById } = setupAccountDeletion();
    sessionSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: null },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User not found',
    );

    expect(getUserByIdWithError).not.toHaveBeenCalled();
    expect(hasOngoingSubscription).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('allows deletion when the profile has no Stripe customer', async () => {
    const { sessionSupabase, updateUserById } = setupAccountDeletion();
    vi.mocked(getUserByIdWithError).mockResolvedValueOnce({
      data: { stripe_id: null },
      error: null,
    } as never);

    const result = await handleDeleteAccountAction({ lang: 'en' });

    expect(hasOngoingSubscription).toHaveBeenCalledWith(null);
    expect(expireOpenCheckoutSessions).not.toHaveBeenCalled();
    expect(commitAccountDeletion).toHaveBeenCalled();
    expect(stripe.customers.update).not.toHaveBeenCalled();
    expect(updateUserById).toHaveBeenCalled();
    expect(sessionSupabase.auth.signOut).toHaveBeenCalledWith({
      scope: 'global',
    });
    expect(result).toEqual({ deleted: true, locale: 'en' });
  });

  it('anonymizes Stripe and Auth after cleanup, then signs out all sessions', async () => {
    const { audioUpdate, hashes, sessionSupabase, updateUserById } =
      setupAccountDeletion();
    sessionSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { email: ' User@Example.com ', id: 'user-1' } },
    });
    await handleDeleteAccountAction({ lang: 'en' });
    const email = 'deleted+b4c9a289323b21a01c3e940f@deleted.sexyvoice.invalid';
    expect(hashes.eq).toHaveBeenCalledWith(
      'hash',
      'b4c9a289323b21a01c3e940f150eb9b8c542587f1abfd8f0e1cc1ffc5e475514',
    );
    expect(stripe.customers.update).toHaveBeenCalledAfter(audioUpdate.update);
    expect(stripe.customers.update).toHaveBeenCalledWith(
      'cus_123',
      {
        email,
        name: email,
      },
      { timeout: 5000, maxNetworkRetries: 0 },
    );
    expect(updateUserById).toHaveBeenCalledWith('user-1', {
      app_metadata: { account_deleted: true },
      email,
      email_confirm: true,
    });
    expect(sessionSupabase.auth.signOut).toHaveBeenCalledAfter(updateUserById);
    expect(sessionSupabase.auth.signOut).toHaveBeenCalledWith({
      scope: 'global',
    });
  });

  it('reports cookie cleanup errors without failing a committed deletion', async () => {
    const { sessionSupabase } = setupAccountDeletion();
    const error = new Error('Sign out failed');
    sessionSupabase.auth.signOut.mockResolvedValueOnce({ error });
    await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
      deleted: true,
      locale: 'en',
    });
    expect(captureException).toHaveBeenCalledWith(error, expect.any(Object));
  });

  it('stops before changing Stripe or Auth if the hash lookup fails', async () => {
    const { hashes, updateUserById } = setupAccountDeletion();
    const error = new Error('Lookup failed');
    hashes.maybeSingle.mockResolvedValueOnce({ data: null, error });
    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      error,
    );
    expect(stripe.customers.update).not.toHaveBeenCalled();
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('uses a unique address when the first placeholder is taken', async () => {
    const { hashes, sessionSupabase, updateUserById } = setupAccountDeletion();
    const id = '22222222-1234-4321-8888-123456789012';
    sessionSupabase.auth.getUser.mockResolvedValueOnce({
      data: { user: { email: 'user@example.com', id } },
    });
    hashes.maybeSingle.mockResolvedValueOnce({
      data: { hash: 'existing' },
      error: null,
    });
    await handleDeleteAccountAction({ lang: 'en' });
    const email =
      'deleted+b4c9a289323b21a01c3e940f22222222123443218888123456789012@deleted.sexyvoice.invalid';
    expect(email.split('@')[0]).toHaveLength(64);
    expect(updateUserById).toHaveBeenCalledWith(
      id,
      expect.objectContaining({ email }),
    );
    expect(stripe.customers.update).toHaveBeenCalledWith(
      'cus_123',
      {
        email,
        name: email,
      },
      { timeout: 5000, maxNetworkRetries: 0 },
    );
  });

  it('finishes anonymization if Stripe confirms the customer was deleted', async () => {
    const { updateUserById } = setupAccountDeletion();
    vi.mocked(stripe.customers.update).mockRejectedValueOnce(
      new Error('Deleted'),
    );
    vi.mocked(stripe.customers.retrieve).mockResolvedValueOnce({
      deleted: true,
    } as never);
    await handleDeleteAccountAction({ lang: 'en' });
    expect(stripe.customers.retrieve).toHaveBeenCalledWith('cus_123', {
      timeout: 5000,
      maxNetworkRetries: 0,
    });
    expect(updateUserById).toHaveBeenCalledOnce();
  });

  it('keeps the original login available for retry if Stripe fails', async () => {
    const { updateUserById } = setupAccountDeletion();
    vi.mocked(stripe.customers.update).mockRejectedValueOnce(
      new Error('Stripe failed'),
    );
    vi.mocked(stripe.customers.retrieve).mockResolvedValueOnce({
      id: 'cus_123',
    } as never);
    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'Stripe failed',
    );
    expect(updateUserById).not.toHaveBeenCalled();
  });

  it('holds the reservation through cleanup and releases it after failure', async () => {
    const { updateUserById } = setupAccountDeletion();
    updateUserById.mockImplementationOnce(async () => {
      expect(releaseAccountBillingOperation).not.toHaveBeenCalled();
      return { error: new Error('Auth update failed') };
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'Auth update failed',
    );

    expect(commitAccountDeletion).toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
    expect(deleteFileFromR2).toHaveBeenCalled();
  });

  it('erases TTS analysis after soft-deleting the account audio', async () => {
    const { analysisDelete, audioUpdate } = setupAccountDeletion();
    await handleDeleteAccountAction({ lang: 'en' });
    expect(analysisDelete.eq).toHaveBeenCalledExactlyOnceWith(
      'user_id',
      'user-1',
    );
    expect(analysisDelete.delete).toHaveBeenCalledAfter(audioUpdate.update);
  });

  it('uses the admin client for the user-scoped audio soft delete', async () => {
    const { adminSupabase, audioUpdate, sessionSupabase } =
      setupAccountDeletion();
    sessionSupabase.auth.signOut.mockImplementationOnce(async () => {
      expect(releaseAccountBillingOperation).not.toHaveBeenCalled();
      return { error: null };
    });

    await handleDeleteAccountAction({ lang: 'en' });

    expect(acquireAccountBillingOperation).toHaveBeenCalledWith(
      'user-1',
      'deletion',
    );
    expect(
      vi.mocked(expireOpenCheckoutSessions).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    );
    expect(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    ).toBeLessThan(audioUpdate.update.mock.invocationCallOrder[0]);
    expect(adminSupabase.from).toHaveBeenCalledWith('audio_files');
    expect(audioUpdate.update).toHaveBeenCalledWith({
      deleted_at: expect.any(String),
      status: 'deleted',
    });
    expect(audioUpdate.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(audioUpdate.select).toHaveBeenCalledWith('id');
    expect(deleteFileFromR2).toHaveBeenCalledWith('audio/one.mp3');
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ usageEventsRetained: 3 }),
    );
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('deletes API audio from its bucket and evicts only dashboard cache keys', async () => {
    setupAccountDeletion({
      audioFiles: [
        {
          id: 'audio-1',
          storage_key: 'generated-audio/tts.mp3',
          usage: { sourceType: 'tts' },
        },
        {
          id: 'audio-2',
          storage_key: 'generated-audio/eve-1.wav',
          usage: { sourceType: 'api_tts' },
        },
        { id: 'audio-3', storage_key: 'clone/output.wav', usage: null },
      ],
    });

    await handleDeleteAccountAction({ lang: 'en' });

    expect(vi.mocked(deleteFileFromR2).mock.calls).toEqual([
      ['generated-audio/tts.mp3'],
      ['generated-audio/eve-1.wav', 'test-speech-bucket'],
      ['clone/output.wav'],
    ]);
    expect(evictAudioUrlCache).toHaveBeenCalledExactlyOnceWith(
      ['generated-audio/tts.mp3', 'clone/output.wav'],
      { id: 'user-1' },
    );
    expect(
      Math.max(...vi.mocked(deleteFileFromR2).mock.invocationCallOrder),
    ).toBeLessThan(vi.mocked(evictAudioUrlCache).mock.invocationCallOrder[0]);
  });

  it('reports API audio it cannot delete without the API bucket name', async () => {
    vi.stubEnv('R2_SPEECH_API_BUCKET_NAME', undefined);
    setupAccountDeletion({
      audioFiles: [
        { id: 'audio-1', storage_key: 'audio/one.mp3', usage: null },
        {
          id: 'audio-2',
          storage_key: 'generated-audio/eve-1.wav',
          usage: { sourceType: 'api_tts' },
        },
      ],
    });

    const result = await handleDeleteAccountAction({ lang: 'en' });

    expect(deleteFileFromR2).toHaveBeenCalledExactlyOnceWith('audio/one.mp3');
    expect(captureException).toHaveBeenCalledWith(
      expect.objectContaining({
        message: expect.stringContaining('R2_SPEECH_API_BUCKET_NAME'),
      }),
      expect.objectContaining({
        extra: { file: expect.objectContaining({ id: 'audio-2' }) },
      }),
    );
    expect(evictAudioUrlCache).toHaveBeenCalledWith(
      ['audio/one.mp3'],
      expect.any(Object),
    );
    expect(result).toEqual({ deleted: true, locale: 'en' });
  });

  it('erases all memory scopes for only the authenticated user', async () => {
    const { sessionSupabase, memoryDelete } = setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(sessionSupabase.from).toHaveBeenCalledWith('agent_memories');
    expect(memoryDelete.delete).toHaveBeenCalledOnce();
    expect(memoryDelete.eq.mock.calls).toEqual([['user_id', 'user-1']]);
    expect(memoryDelete.select).toHaveBeenCalledWith('id');
    expect(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    ).toBeLessThan(memoryDelete.delete.mock.invocationCallOrder[0]);
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ deletedMemories: 2 }),
    );
  });

  it("cancels only the authenticated user's queued memory saves", async () => {
    const { adminSupabase } = setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(adminSupabase.rpc).toHaveBeenCalledWith('cancel_memory_saves', {
      p_user_id: 'user-1',
    });
  });

  it('fails deletion when cancelling memory saves fails', async () => {
    const cancelError = new Error('Queue unavailable');
    const { adminSupabase, sessionSupabase } = setupAccountDeletion();
    adminSupabase.rpc.mockImplementation((name: string) =>
      Promise.resolve(
        name === 'cancel_memory_saves'
          ? { data: null, error: cancelError }
          : { data: 2, error: null },
      ),
    );

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(captureException).toHaveBeenCalledWith(cancelError, {
      extra: { context: 'call_memory_save_account_cleanup' },
      user: { id: 'user-1' },
    });
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
  });

  it('allows deletion when the user has no memories', async () => {
    const { sessionSupabase } = setupAccountDeletion({
      memoryResult: { data: [], error: null },
    });

    await handleDeleteAccountAction({ lang: 'en' });

    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ deletedMemories: 0 }),
    );
    expect(sessionSupabase.auth.signOut).toHaveBeenCalled();
  });

  it("clears only the authenticated user's transcripts and preserves call billing fields", async () => {
    const { adminSupabase, transcriptUpdate, sessionSupabase } =
      setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(adminSupabase.from).toHaveBeenCalledWith('call_sessions');
    expect(sessionSupabase.from).not.toHaveBeenCalledWith('call_sessions');
    expect(transcriptUpdate.update.mock.calls).toEqual([[{ transcript: [] }]]);
    expect(transcriptUpdate.eq.mock.calls).toEqual([['user_id', 'user-1']]);
    expect(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    ).toBeLessThan(transcriptUpdate.update.mock.invocationCallOrder[0]);
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ clearedCallTranscripts: 1 }),
    );
  });

  it('erases only the signed-in account history after the billing check', async () => {
    const { adminSupabase, sessionSupabase } = setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(adminSupabase.rpc).toHaveBeenNthCalledWith(
      1,
      'erase_account_conversations',
      { p_user_id: 'user-1' },
    );
    expect(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    ).toBeLessThan(adminSupabase.rpc.mock.invocationCallOrder[0]);
    expect(adminSupabase.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      sessionSupabase.auth.signOut.mock.invocationCallOrder[0],
    );
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ deletedConversations: 2 }),
    );
  });

  it('asks the user to retry when chat billing is still pending', async () => {
    const { sessionSupabase, updateUserById } = setupAccountDeletion({
      conversationResult: {
        data: null,
        error: Object.assign(new Error('Chat settlement pending'), {
          code: 'SV409',
        }),
      },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).resolves.toEqual({
      error: 'chatSettlementPending',
    });

    expect(updateUserById).not.toHaveBeenCalled();
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalledOnce();
  });

  it('fails account deletion if erasing conversations fails', async () => {
    const error = new Error('Conversation cleanup unavailable');
    const { sessionSupabase } = setupAccountDeletion({
      conversationResult: { data: null, error },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(captureException).toHaveBeenCalledWith(error, {
      extra: { context: 'conversation_account_cleanup' },
      user: { id: 'user-1' },
    });
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(encodedRedirect).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('erases feedback for the signed-in account after blocking late writes', async () => {
    const { adminSupabase, feedbackDelete } = setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(adminSupabase.from).toHaveBeenCalledWith('feedback');
    expect(feedbackDelete.delete).toHaveBeenCalledOnce();
    expect(feedbackDelete.eq).toHaveBeenCalledExactlyOnceWith(
      'user_id',
      'user-1',
    );
    expect(adminSupabase.rpc.mock.invocationCallOrder[0]).toBeLessThan(
      feedbackDelete.delete.mock.invocationCallOrder[0],
    );
  });

  it('fails account deletion if feedback erasure fails', async () => {
    const error = new Error('Feedback cleanup unavailable');
    const { sessionSupabase } = setupAccountDeletion({
      feedbackResult: { error },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(captureException).toHaveBeenCalledWith(error, {
      extra: { context: 'feedback_account_cleanup' },
      user: { id: 'user-1' },
    });
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('revokes every owned API key without changing immutable usage or credit records', async () => {
    const { apiKeysUpdate, sessionSupabase } = setupAccountDeletion();

    await handleDeleteAccountAction({ lang: 'en' });

    expect(apiKeysUpdate.update.mock.calls).toEqual([[{ is_active: false }]]);
    expect(apiKeysUpdate.eq.mock.calls).toEqual([['user_id', 'user-1']]);
    expect(sessionSupabase.from).not.toHaveBeenCalledWith('credits');
    expect(sessionSupabase.from).not.toHaveBeenCalledWith(
      'credit_transactions',
    );
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ apiKeysRevoked: 2, usageEventsRetained: 3 }),
    );
    expect(
      vi.mocked(commitAccountDeletion).mock.invocationCallOrder[0],
    ).toBeLessThan(apiKeysUpdate.update.mock.invocationCallOrder[0]);
  });

  it('fails deletion when API key revocation fails and releases billing', async () => {
    const { sessionSupabase } = setupAccountDeletion({
      apiKeysResult: { data: null, error: new Error('API key update failed') },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(deleteFileFromR2).not.toHaveBeenCalled();
    expect(evictAudioUrlCache).not.toHaveBeenCalled();
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(encodedRedirect).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('fails deletion when transcript erasure fails and releases billing', async () => {
    const transcriptError = new Error('Transcript cleanup unavailable');
    const { sessionSupabase } = setupAccountDeletion({
      transcriptResult: { data: null, error: transcriptError },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(captureException).toHaveBeenCalledWith(transcriptError, {
      extra: { context: 'call_transcript_account_cleanup' },
      user: { id: 'user-1' },
    });
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(encodedRedirect).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('fails deletion when memory erasure fails and releases billing', async () => {
    const memoryError = new Error('Memory deletion unavailable');
    const { sessionSupabase } = setupAccountDeletion({
      memoryResult: { data: null, error: memoryError },
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(captureException).toHaveBeenCalledWith(memoryError, {
      extra: { context: 'call_memory_account_cleanup' },
      user: { id: 'user-1' },
    });
    expect(logger.info).not.toHaveBeenCalledWith(
      'User deleted',
      expect.anything(),
    );
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(encodedRedirect).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('removes both provider voices, stored samples and owned rows on account deletion', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const key = `call-voice-samples/${id}/22222222-2222-4222-8222-222222222222.wav`;
    const { referenceRead, referenceUpdate } = setupAccountDeletion({
      references: [
        {
          id,
          sample_url: `https://files.sexyvoice.ai/${key}`,
          provider: 'inworld',
          voice_id: 'iw-voice',
        },
        {
          id: 'legacy',
          sample_url: null,
          provider: 'mistral',
          voice_id: 'mi-voice',
        },
      ],
    });
    await handleDeleteAccountAction({ lang: 'en' });
    expect(referenceRead.eq).toHaveBeenCalledWith('user_id', 'user-1');
    expect(deleteFileFromR2).toHaveBeenCalledWith(key);
    expect(deleteInworldVoice).toHaveBeenCalledWith('iw-voice');
    expect(deleteMistralVoice).toHaveBeenCalledWith({ voiceId: 'mi-voice' });
    expect(referenceRead.delete).toHaveBeenCalledTimes(2);
    expect(referenceUpdate.eq.mock.calls).toEqual([
      ['id', id],
      ['user_id', 'user-1'],
      ['id', 'legacy'],
      ['user_id', 'user-1'],
    ]);
  });

  it.each([404, 503])(
    'handles Mistral cleanup status %i on account deletion',
    async (statusCode) => {
      const { referenceRead } = setupAccountDeletion({
        references: [
          {
            id: 'legacy',
            sample_url: null,
            provider: 'mistral',
            voice_id: 'mi-voice',
          },
        ],
      });
      deleteMistralVoice.mockRejectedValueOnce({ statusCode });
      await handleDeleteAccountAction({ lang: 'en' });
      expect(deleteMistralVoice).toHaveBeenCalledWith({ voiceId: 'mi-voice' });
      expect(referenceRead.delete).toHaveBeenCalledTimes(
        statusCode === 404 ? 1 : 0,
      );
    },
  );

  it('retains the sample URL for cleanup retry if R2 deletion fails', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const key = `call-voice-samples/${id}/22222222-2222-4222-8222-222222222222.wav`;
    const { referenceRead, sessionSupabase } = setupAccountDeletion({
      references: [
        {
          id,
          sample_url: `https://files.sexyvoice.ai/${key}`,
          provider: 'inworld',
          voice_id: 'iw-voice',
        },
      ],
    });
    vi.mocked(deleteFileFromR2).mockImplementation(async (candidate) => {
      if (candidate === key) throw new Error('Sample deletion failed');
    });
    await handleDeleteAccountAction({ lang: 'en' });
    expect(referenceRead.delete).not.toHaveBeenCalled();
    expect(deleteInworldVoice).toHaveBeenCalledWith('iw-voice');
    expect(captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        extra: {
          context: 'call_voice_sample_account_cleanup',
          referenceId: id,
        },
      }),
    );
    expect(sessionSupabase.auth.signOut).toHaveBeenCalled();
  });

  it('retains the profile when provider cleanup fails and still removes its R2 sample', async () => {
    const id = '11111111-1111-4111-8111-111111111111';
    const key = `call-voice-samples/${id}/22222222-2222-4222-8222-222222222222.wav`;
    const { referenceRead } = setupAccountDeletion({
      references: [
        {
          id,
          sample_url: `https://files.sexyvoice.ai/${key}`,
          provider: 'inworld',
          voice_id: 'iw-voice',
        },
      ],
    });
    vi.mocked(deleteInworldVoice).mockRejectedValueOnce(
      new Error('Provider unavailable'),
    );
    await handleDeleteAccountAction({ lang: 'en' });
    expect(deleteFileFromR2).toHaveBeenCalledWith(key);
    expect(referenceRead.delete).not.toHaveBeenCalled();
    expect(captureException).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        extra: {
          context: 'call_voice_sample_account_cleanup',
          referenceId: id,
        },
      }),
    );
  });

  it('releases billing when database cleanup fails before the Auth update', async () => {
    const { audioUpdate, sessionSupabase, updateUserById } =
      setupAccountDeletion();
    audioUpdate.select.mockResolvedValueOnce({
      data: null,
      error: new Error('Database unavailable'),
    });

    await expect(handleDeleteAccountAction({ lang: 'en' })).rejects.toThrow(
      'User deletion failed',
    );

    expect(updateUserById).not.toHaveBeenCalled();
    expect(deleteFileFromR2).toHaveBeenCalled();
    expect(sessionSupabase.auth.signOut).not.toHaveBeenCalled();
    expect(releaseAccountBillingOperation).toHaveBeenCalled();
  });

  it('continues when the retained usage-event count is unavailable', async () => {
    const usageCountError = new Error('Count unavailable');
    const { sessionSupabase } = setupAccountDeletion({
      usageResult: { count: null, error: usageCountError },
    });

    await handleDeleteAccountAction({ lang: 'en' });

    expect(
      sessionSupabase.from.mock.calls.filter(
        ([table]) => table === 'usage_events',
      ),
    ).toHaveLength(1);
    expect(captureException).toHaveBeenCalledWith(usageCountError, {
      extra: { context: 'retained usage event count during account deletion' },
      level: 'warning',
      user: { id: 'user-1' },
    });
    expect(logger.info).toHaveBeenCalledWith(
      'User deleted',
      expect.objectContaining({ usageEventsRetained: null }),
    );
  });
});
