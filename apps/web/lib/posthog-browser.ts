import { setCookie } from './cookies';
import { ATTRIBUTION_COOKIE } from './signup-attribution';

let postHogInitPromise: ReturnType<typeof loadPostHog> | null = null;

function loadPostHog() {
  if (!process.env.NEXT_PUBLIC_POSTHOG_KEY) {
    return Promise.resolve(null);
  }

  return Promise.all([
    import('posthog-js/dist/module.slim'),
    import('posthog-js/dist/extension-bundles'),
  ])
    .then(
      ([
        { default: posthog },
        { AnalyticsExtensions, FeatureFlagsExtensions },
      ]) => {
        posthog.init(process.env.NEXT_PUBLIC_POSTHOG_KEY!, {
          __extensionClasses: {
            featureFlags: FeatureFlagsExtensions.featureFlags,
            historyAutocapture: AnalyticsExtensions.historyAutocapture,
          },
          // Dashboard identification loads flags. Public pages don't need them.
          advanced_disable_feature_flags_on_first_load: true,
          remote_config_refresh_interval_ms: 0,
          autocapture: false,
          disable_session_recording: true,
          capture_dead_clicks: false,
          rageclick: false,
          save_campaign_params: false,
          save_referrer: false,
          before_send(event) {
            if (!event) return null;
            for (const properties of [
              event.properties,
              event.properties.$set,
              event.properties.$set_once,
              event.$set,
              event.$set_once,
            ]) {
              if (!properties || typeof properties !== 'object') continue;
              for (const key of [
                'ph_keyword',
                '$initial_ph_keyword',
                '$session_entry_ph_keyword',
              ]) {
                Reflect.deleteProperty(properties, key);
              }
              for (const key of [
                '$current_url',
                '$referrer',
                '$initial_current_url',
                '$initial_referrer',
                '$session_entry_url',
                '$session_entry_referrer',
              ]) {
                const value = properties[key];
                if (typeof value === 'string')
                  properties[key] = value.split(/[?#]/)[0];
              }
            }
            return event;
          },
          api_host: '/seguimiento',
          defaults: '2026-01-30',
          ui_host: 'https://eu.posthog.com',
        });

        return posthog;
      },
    )
    .catch((error) => {
      postHogInitPromise = null;
      console.error('Failed to initialize PostHog:', error);
      return null;
    });
}

export function initPostHog() {
  postHogInitPromise ??= loadPostHog();
  return postHogInitPromise;
}

export async function resetAnalytics() {
  await Promise.allSettled([
    setCookie(ATTRIBUTION_COOKIE, '', { expires: new Date(0) }),
    initPostHog().then((client) => client?.reset(true)),
  ]);
}

export function trackCallCompleted() {
  void initPostHog().then((client) =>
    client?.capture('call-completed', { product: 'calls' }),
  );
}

export function trackUpgrade(
  placement: 'crown' | 'call_block' | 'character' | 'sidebar',
  action: 'shown' | 'clicked',
) {
  const product = (['call', 'clone', 'generate'] as const).find((page) =>
    location.pathname.includes(`/dashboard/${page}`),
  );
  const products = { call: 'calls', clone: 'clone', generate: 'tts' };
  void initPostHog().then((client) =>
    client?.capture(`upgrade-prompt-${action}`, {
      placement,
      product: product && products[product],
    }),
  );
}
