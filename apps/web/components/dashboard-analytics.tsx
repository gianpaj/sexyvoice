'use client';

import type { JwtPayload } from '@supabase/supabase-js';
import { Crisp } from 'crisp-sdk-web';
import { useEffect } from 'react';

import { useCreditsQuery } from '@/hooks/use-credits-query';
import { isCreditBalance } from '@/lib/credit-balance';
import type { Locale } from '@/lib/i18n/i18n-config';
import { initPostHog } from '@/lib/posthog-browser';
import { getVerifiedClaims } from '@/lib/supabase/auth';
import useSupabaseBrowser from '@/lib/supabase/client';
import { hasUserPaid } from '@/lib/supabase/queries.client';
import { TTS_EXAMPLES_FLAG } from '@/lib/tts-examples';

// Identifies the dashboard user to PostHog and Crisp, and resends the balance
// whenever it changes. `DashboardUI` renders this once, outside the sidebar,
// because the mobile sidebar unmounts while its drawer is closed.
export function DashboardAnalytics({
  lang,
  userId,
}: {
  lang: Locale;
  userId: string;
}) {
  const supabase = useSupabaseBrowser();
  const { data: creditsData, isError } = useCreditsQuery(userId);

  useEffect(() => {
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    void initPostHog().then((client) => {
      if (!(active && client)) return;
      const changed = client.get_distinct_id() !== userId;
      client.identify(userId);
      // The first flag fetch can beat the signup event sent after the auth response.
      if (!changed) {
        client.reloadFeatureFlags();
        return;
      }
      const delays = [1000, 2000, 4000, 8000, 16_000];
      function refresh() {
        if (!client || client.get_distinct_id() !== userId) return;
        const variant = client.getFeatureFlag(TTS_EXAMPLES_FLAG, {
          send_event: false,
        });
        if (variant === 'test' || variant === 'control') return;
        client.reloadFeatureFlags();
        const delay = delays.shift();
        if (delay) retry = setTimeout(refresh, delay);
      }
      retry = setTimeout(refresh, delays.shift());
    });
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [userId]);

  useEffect(() => {
    if (isError || !isCreditBalance(creditsData?.amount)) {
      return;
    }

    const getData = async () => {
      const claims = await getVerifiedClaims(supabase);
      if (!claims?.sub) {
        throw new Error('User not found');
      }

      const userHasPaid = await hasUserPaid(supabase, claims.sub);
      return { claims, userHasPaid };
    };

    const sendUserAnalyticsData = (
      claims: JwtPayload,
      credits: Pick<Tables<'credits'>, 'amount'> | null | undefined,
      userHasPaid: boolean,
    ) => {
      const creditsLeft = credits?.amount ?? -1;
      const metadata = claims.user_metadata;
      const nickname =
        (typeof metadata?.full_name === 'string' && metadata.full_name) ||
        (typeof metadata?.username === 'string' && metadata.username) ||
        undefined;

      initPostHog()
        .then((posthog) => {
          if (posthog?.get_distinct_id() === claims.sub)
            posthog.setPersonProperties({ creditsLeft, userHasPaid });
        })
        .catch(() => undefined);

      if (!process.env.NEXT_PUBLIC_CRISP_WEBSITE_ID) {
        return;
      }

      Crisp.configure(process.env.NEXT_PUBLIC_CRISP_WEBSITE_ID, {
        locale: lang,
      });

      if (claims.email) {
        Crisp.user.setEmail(claims.email);
      }

      if (nickname) {
        Crisp.user.setNickname(nickname);
      }

      Crisp.session.setData({
        creditsLeft,
        user_id: claims.sub,
        userHasPaid,
      });
    };

    getData()
      .then(({ claims, userHasPaid }) => {
        sendUserAnalyticsData(claims, creditsData, userHasPaid);
      })
      .catch((error) => {
        console.error('Failed to initialize dashboard layout:', error);
      });
  }, [creditsData, isError, lang, supabase]);

  return null;
}
