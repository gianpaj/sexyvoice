import type { ErrorEvent, Log } from '@sentry/nextjs';

export const CANCELLED_CHARGE_FLOW =
  'generation-charge-retained-after-cancellation';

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

export function sanitizeServerEvent(event: ErrorEvent): ErrorEvent {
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
