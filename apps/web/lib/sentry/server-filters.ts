import type { ErrorEvent, Event, Log } from '@sentry/nextjs';

export const CANCELLED_CHARGE_FLOW =
  'generation-charge-retained-after-cancellation';
export const AUTH_CALLBACK_FLOW = 'oauth-callback';

// The SDK's own uploads to Sentry ingest. The transport suppresses tracing for
// them, but that depends on a single @opentelemetry/api copy (see the override
// in pnpm-workspace.yaml). This only keeps them out of Sentry's span quota;
// context propagation still relies on the override.
export const ignoredServerSpans = [
  {
    name: /^(?:[A-Z]+ )?https?:\/\/[^/?#]+\.sentry\.io\/api\/\d+\/envelope\//,
    op: 'http.client',
  },
];

// Node prints process warnings with console.error, so consoleLoggingIntegration
// records them as error logs. Vercel's function runtime triggers this one on
// every cold start; no code we deploy uses the flag.
const VERCEL_RUNTIME_VM_WARNING =
  /^\(node:\d+\) ExperimentalWarning: vm\.USE_MAIN_CONTEXT_DEFAULT_LOADER is an experimental feature and might change at any time(?:\n\(Use `node --trace-warnings \.\.\.` to show where the warning was created\))?$/;

export function filterServerLog(log: Log): Log | null {
  return VERCEL_RUNTIME_VM_WARNING.test(String(log.message)) ? null : log;
}

const AUTH_CALLBACK_PATH = /\/auth\/callback\/?(?:[?#]|$)/;

// Reset-link callback URLs carry the user's email and a one-time auth code,
// and server transactions record the full request URL.
export function filterServerTransaction<T extends Event>(event: T): T | null {
  const path = event.transaction?.replace(/^[A-Z]+ /, '');
  return AUTH_CALLBACK_PATH.test(path ?? '') ||
    AUTH_CALLBACK_PATH.test(event.request?.url ?? '')
    ? null
    : event;
}

export function sanitizeServerEvent(event: ErrorEvent): ErrorEvent {
  // Reset-link callback URLs carry the user's email and a one-time auth code.
  // The route logs what it needs in `extra`.
  if (event.tags?.flow === AUTH_CALLBACK_FLOW) {
    return { ...event, request: undefined };
  }

  if (event.tags?.flow !== CANCELLED_CHARGE_FLOW) return event;

  // SDK request enrichment can attach the transcript after captureMessage runs.
  return {
    ...event,
    breadcrumbs: undefined,
    contexts: undefined,
    extra: {
      creditsDebited: event.extra?.creditsDebited,
      model: event.extra?.model,
    },
    request: undefined,
    tags: { flow: CANCELLED_CHARGE_FLOW, transport: event.tags?.transport },
    user: event.user?.id ? { id: event.user.id } : undefined,
  };
}
