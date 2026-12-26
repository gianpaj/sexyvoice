import { captureException } from '@sentry/nextjs';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { z } from 'zod';

import { CallExperience } from '@/components/call/call-experience';
import { CallFaq } from '@/components/call/call-faq';
import { LiveKitVoiceChat } from '@/components/call/livekit-voice-chat';
import { RoomWrapper } from '@/components/call/room-wrapper';
import CreditsSection from '@/components/credits-section';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { CallLanguage } from '@/data/playground-state';
import { ConnectionProvider } from '@/hooks/use-connection';
import { PlaygroundStateProvider } from '@/hooks/use-playground-state';
import { type CharacterRow, mapCharacterToPreset } from '@/lib/call-presets';
import { canChat } from '@/lib/call-voices';
import { createDashboardMetadata } from '@/lib/dashboard-metadata';
import { getE2ECallUser } from '@/lib/e2e-call-user';
import {
  E2E_CALL_VOICES,
  E2E_CREDIT_TRANSACTIONS,
  E2E_PUBLIC_CALL_CHARACTER_PROMPTS,
  E2E_PUBLIC_CALL_CHARACTERS,
  E2E_SAVED_CALL_VOICES,
} from '@/lib/e2e-mocks';
import type { Locale } from '@/lib/i18n/i18n-config';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import { getCallBlock } from '@/lib/supabase/call-block';
import { getSavedCallVoices } from '@/lib/supabase/call-voices';
import {
  getCallVoices,
  getCreditTransactionAmounts,
  getPublicCallCharacterPrompts,
  getPublicCallCharacters,
  getUserCallCharacters,
  hasUserPaid,
} from '@/lib/supabase/queries';
import { createClient } from '@/lib/supabase/server';
import { openCallConversation } from './actions';

export const generateMetadata = createDashboardMetadata('/dashboard/call');

/** `/api/call-token` enforces the block, so a failed check leaves Call shown. */
function readCallBlock(userId: string) {
  return getCallBlock(userId).catch((error: unknown) => {
    captureException(error, { extra: { context: 'getCallBlock' } });
    return null;
  });
}

export default async function Call(props: {
  params: Promise<{ lang: Locale }>;
  searchParams: Promise<{
    conversation?: string | string[];
    custom?: string | string[];
    record?: string | string[];
    voice?: string | string[];
  }>;
}) {
  const { lang } = await props.params;
  const { conversation, custom, record, voice } = await props.searchParams;
  const recordingEnabled = record === '1';
  const returnFromClone =
    custom === '1'
      ? { voiceId: typeof voice === 'string' ? voice : null }
      : null;

  const [t, tProfile] = await Promise.all([
    getTranslations({ locale: lang, namespace: 'call' }),
    getTranslations({ locale: lang, namespace: 'profile' }),
  ]);

  const supabase = await createClient();

  const claims = await getVerifiedClaims(supabase);
  const userId = claims?.sub;
  if (!userId) {
    return <div>{tProfile('notLoggedIn')}</div>;
  }

  const e2e = await getE2ECallUser();
  const [
    creditTransactions,
    isPaidUser,
    callVoices,
    savedVoices,
    publicCharacters,
    callBlock,
  ] = e2e
    ? [
        E2E_CREDIT_TRANSACTIONS,
        e2e.isPaidUser,
        E2E_CALL_VOICES,
        e2e.isPaidUser ? E2E_SAVED_CALL_VOICES : [],
        E2E_PUBLIC_CALL_CHARACTERS,
        e2e.callBlock,
      ]
    : await Promise.all([
        getCreditTransactionAmounts(userId),
        hasUserPaid(userId),
        getCallVoices(),
        getSavedCallVoices(userId),
        getPublicCallCharacters(),
        // The chat view learns about a block from its token request.
        conversation === undefined ? readCallBlock(userId) : null,
      ]);
  const [userCharacters, publicCharacterPrompts] =
    !e2e && isPaidUser
      ? await Promise.all([
          getUserCallCharacters(userId),
          getPublicCallCharacterPrompts().catch((error) => {
            captureException(error, {
              tags: { area: 'call-character-prefill' },
            });
            return [];
          }),
        ])
      : [[], e2e && isPaidUser ? E2E_PUBLIC_CALL_CHARACTER_PROMPTS : []];
  const promptsByCharacter = new Map(
    (publicCharacterPrompts ?? []).map(({ id, prompts }) => [id, prompts]),
  );

  const defaultPresets = (publicCharacters ?? []).map((character) =>
    mapCharacterToPreset({
      ...character,
      prompts: {
        ...character.prompts,
        ...promptsByCharacter.get(character.id),
      },
    } as CharacterRow),
  );
  const initialCustomCharacters = (userCharacters ?? []).map((character) =>
    mapCharacterToPreset(character as CharacterRow),
  );

  if (conversation !== undefined) {
    const thread = z.uuid().safeParse(conversation);
    if (!thread.success) notFound();
    const { data, error } = await supabase
      .from('conversations')
      .select('character_id,language,scene_instructions')
      .eq('id', thread.data)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) throw new Error('Could not load conversation');
    const preset = [...defaultPresets, ...initialCustomCharacters].find(
      ({ id }) => id === data?.character_id,
    );
    if (!(data && preset && canChat(preset, savedVoices))) notFound();
    return (
      <LiveKitVoiceChat
        characterName={preset.name}
        chatThreadId={thread.data}
        conversationId={thread.data}
        key={thread.data}
        pythonCall={{
          preset,
          language: data.language,
          openConversation: openCallConversation.bind(null, {
            characterId: preset.id,
            language: data.language,
            scene: data.scene_instructions,
          }),
          recordingEnabled,
        }}
      />
    );
  }

  return (
    <PlaygroundStateProvider
      defaultPresets={defaultPresets}
      initialCustomCharacters={initialCustomCharacters}
      initialState={{
        language: lang as CallLanguage,
        selectedPresetId: defaultPresets[0]?.id ?? null,
      }}
    >
      <ConnectionProvider>
        <TooltipProvider>
          <RoomWrapper>
            <CallExperience
              callBlock={callBlock}
              callVoices={callVoices}
              e2eFixtures={Boolean(e2e)}
              isPaidUser={isPaidUser}
              mobileCredits={
                <div className="lg:hidden" data-testid="call-mobile-credits">
                  <CreditsSection
                    creditTransactions={creditTransactions}
                    doNotToggleSidebar
                    showMinutes
                    userId={userId}
                  />
                </div>
              }
              openConversation={openCallConversation}
              recordingEnabled={recordingEnabled}
              returnFromClone={returnFromClone}
              savedVoices={savedVoices}
            >
              <div className="flex flex-col gap-5">
                <p
                  className="text-foreground text-center text-xs leading-7"
                  data-testid="call-notice-text"
                >
                  {t('notice1')}
                  <br />
                  {t('notice2')}
                </p>
                <CallFaq />
              </div>
            </CallExperience>
          </RoomWrapper>
        </TooltipProvider>
      </ConnectionProvider>
    </PlaygroundStateProvider>
  );
}
