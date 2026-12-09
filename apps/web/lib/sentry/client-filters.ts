interface SentryStackFrame {
  colno?: number;
  filename?: string;
  function?: string;
  lineno?: number;
  module?: string;
}

interface SentryException {
  mechanism?: {
    handled?: boolean;
  };
  stacktrace?: {
    frames?: SentryStackFrame[];
  };
  type?: string;
  value?: string;
}

interface SentryClientEvent {
  exception?: {
    values?: SentryException[];
  };
  message?: string;
  request?: {
    headers?: Record<string, string>;
  };
}

const reactRemoveChildNotFoundPattern =
  /Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node/i;

const reactDomMutationNoisePatterns = [
  reactRemoveChildNotFoundPattern,
  /Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node/i,
  /Cannot read properties of null \(reading 'removeChild'\)/i,
  /(?:NotFoundError[:\s]+)?The object can not be found here/i,
];

const reactHydrationRecoverablePattern =
  /^(Hydration failed because the server rendered HTML didn't match the client|There was an error while hydrating|Text content does not match server-rendered HTML|Hydration Error)/i;

const rscConnectionClosedPattern = /^Connection closed\.$/i;
const nextClientTransientPattern =
  /^(?:Error\s+)?(Connection closed\.|An unexpected response was received from the server\.)$/i;
const reactRenderLifecycleNoisePattern =
  /Maximum update depth exceeded|Rendered more hooks than during the previous render/i;

const reactCommitDeletionFramePattern =
  /commitDeletionEffectsOnFiber|commitMutationEffectsOnFiber|recursivelyTraverseMutationEffects|react-dom-client|react-server-dom/i;
const nextClientFrameworkFramePattern =
  /app-router|react-dom-client|react-server-dom|server-action-reducer|next\/src\/client|next\/dist\/compiled\/react/i;
const thirdPartyScriptFramePattern = /posthog-recorder\.js|addEL_hook/i;
const localAppFramePattern = /apps\/web|\/_next\/static\/chunks\/app\//i;
const nextSharedChunkFramePattern = /\/_next\/static\/chunks\/(?!app\/)/i;
const browserMediaNoisePattern =
  /Track has ended|WASM_OR_WORKER_NOT_READY|Wasm SIMD unsupported|Lock was stolen by another request/i;
// WebKit's default NotReadableError message. App code that catches the error and
// reports it sends a handled event, so only unhandled rejections are noise.
const unhandledBrowserReadErrorPattern =
  /^NotReadableError The I\/O read operation failed\.$/;
const opaqueBrowserEventRejectionPattern =
  /Event `Event` \(type=error\) captured as promise rejection/i;
const injectedBrowserGlobalPattern =
  /(?:Can't find variable: __firefox__|window\.__firefox__|window\.ethereum\.selectedAddress)/i;
const externalWorkerImportPattern =
  /Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'https?:\/\/(?!([^/]+\.)?sexyvoice\.ai\/)(?![^']*\/_next\/static\/chunks\/)[^']+' failed to load/i;
const staleNextWorkerImportPattern =
  /Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'https?:\/\/[^']+\/_next\/static\/chunks\/[^']+' failed to load/i;
const webViewBridgeNoisePattern =
  /WKWebView API client did not respond to this postMessage/i;
const transientBrowserNetworkPattern =
  /(?:^|\s)(?:NetworkError:\s*)?Load failed$|(?:^|\s)network error$/i;
const browserSecurityNoisePattern =
  /Permission to call 'get parentNode' denied|The request was denied/i;
const nullTagNamePattern =
  /Cannot read properties of null \(reading 'tagName'\)/i;
const prosemirrorSelectionCollapsePattern =
  /Failed to execute 'collapse' on 'Selection': The offset \d+ is larger than the node's length \(\d+\)\./i;
const prosemirrorFramePattern = /prosemirror-view/i;

const googleTranslateAkFrame = ['Ak', 235, 70] as const;
const googleTranslateCkFrame = ['Ck', 235, 427] as const;
const googleTranslateRecursionFrames = [
  googleTranslateAkFrame,
  googleTranslateCkFrame,
  googleTranslateAkFrame,
  googleTranslateCkFrame,
] as const;
// Chromium issue 546919943. The injected Translate script reports page URLs,
// so require its known frame positions even outside the recursion loop.
const googleTranslateStackFrames = [
  googleTranslateAkFrame,
  googleTranslateCkFrame,
  ['Ak', 235, 26],
  ['Ck', 235, 401],
  ['?', 195, 249],
  ['?', 198, 39],
  ['?', 198, 68],
  ['?', 205, 51],
  ['?', 205, 312],
] as const;

function getExceptionText(exception: SentryException): string {
  return [exception.type, exception.value].filter(Boolean).join(' ');
}

function getFrameText(frame: SentryStackFrame): string {
  return [frame.filename, frame.function, frame.module]
    .filter(Boolean)
    .join(' ');
}

function frameMatchesReactInternals(frame: SentryStackFrame): boolean {
  return reactCommitDeletionFramePattern.test(getFrameText(frame));
}

function frameMatchesNextClientFramework(frame: SentryStackFrame): boolean {
  return nextClientFrameworkFramePattern.test(getFrameText(frame));
}

function frameMatchesThirdPartyScript(frame: SentryStackFrame): boolean {
  return thirdPartyScriptFramePattern.test(getFrameText(frame));
}

function frameMatchesLocalApp(frame: SentryStackFrame): boolean {
  return localAppFramePattern.test(getFrameText(frame));
}

function frameMatchesNextSharedChunk(frame: SentryStackFrame): boolean {
  return nextSharedChunkFramePattern.test(getFrameText(frame));
}

function frameMatchesProsemirror(frame: SentryStackFrame): boolean {
  return prosemirrorFramePattern.test(getFrameText(frame));
}

function framesHaveNoLocalAppFrame(frames: SentryStackFrame[]): boolean {
  return frames.length === 0 || !frames.some(frameMatchesLocalApp);
}

function isReactDomNoiseException(exception: SentryException): boolean {
  const exceptionText = getExceptionText(exception);

  if (
    !reactDomMutationNoisePatterns.some((pattern) =>
      pattern.test(exceptionText),
    )
  ) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];

  return (
    frames.length === 0 ||
    frames.some(frameMatchesReactInternals) ||
    !frames.some(frameMatchesLocalApp)
  );
}

function isReactRenderLifecycleNoiseException(
  exception: SentryException,
): boolean {
  const exceptionText = getExceptionText(exception);
  if (!reactRenderLifecycleNoisePattern.test(exceptionText)) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];
  if (frames.some(frameMatchesNextSharedChunk)) {
    return false;
  }

  return (
    framesHaveNoLocalAppFrame(frames) &&
    (frames.length === 0 || frames.some(frameMatchesReactInternals))
  );
}

function isThirdPartyScriptNoiseException(exception: SentryException): boolean {
  const exceptionText = getExceptionText(exception);
  const frames = exception.stacktrace?.frames ?? [];

  if (nullTagNamePattern.test(exceptionText)) {
    return frames.some(frameMatchesThirdPartyScript);
  }

  if (browserSecurityNoisePattern.test(exceptionText)) {
    return frames.length === 0 || frames.some(frameMatchesThirdPartyScript);
  }

  return false;
}

function isBrowserRuntimeNoiseException(exception: SentryException): boolean {
  const exceptionText = getExceptionText(exception);

  if (
    !(
      browserMediaNoisePattern.test(exceptionText) ||
      opaqueBrowserEventRejectionPattern.test(exceptionText) ||
      injectedBrowserGlobalPattern.test(exceptionText) ||
      externalWorkerImportPattern.test(exceptionText) ||
      staleNextWorkerImportPattern.test(exceptionText) ||
      webViewBridgeNoisePattern.test(exceptionText) ||
      transientBrowserNetworkPattern.test(exceptionText)
    )
  ) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];
  return framesHaveNoLocalAppFrame(frames);
}

function isUnhandledBrowserReadNoiseException(
  exception: SentryException,
): boolean {
  return (
    exception.mechanism?.handled === false &&
    unhandledBrowserReadErrorPattern.test(getExceptionText(exception)) &&
    framesHaveNoLocalAppFrame(exception.stacktrace?.frames ?? [])
  );
}

function isNextClientTransientException(exception: SentryException): boolean {
  const exceptionText = getExceptionText(exception);
  if (!nextClientTransientPattern.test(exceptionText)) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];
  return (
    framesHaveNoLocalAppFrame(frames) &&
    (frames.length === 0 || frames.some(frameMatchesNextClientFramework))
  );
}

function isProsemirrorSelectionNoiseException(
  exception: SentryException,
): boolean {
  const exceptionText = getExceptionText(exception);
  if (!prosemirrorSelectionCollapsePattern.test(exceptionText)) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];
  return (
    framesHaveNoLocalAppFrame(frames) && frames.some(frameMatchesProsemirror)
  );
}

function isGoogleTranslateRecursionEvent(event: SentryClientEvent): boolean {
  const [exception, ...otherExceptions] = event.exception?.values ?? [];
  if (
    exception?.type !== 'RangeError' ||
    exception.value !== 'Maximum call stack size exceeded.' ||
    exception.mechanism?.handled !== false ||
    otherExceptions.length > 0
  ) {
    return false;
  }

  const headers = event.request?.headers;
  const userAgent =
    headers?.['User-Agent'] ||
    headers?.['user-agent'] ||
    globalThis.navigator?.userAgent ||
    '';
  if (!/\bCriOS\/\d/.test(userAgent)) {
    return false;
  }

  const frames = exception.stacktrace?.frames ?? [];
  if (
    frames.some(frameMatchesLocalApp) ||
    frames.some(frameMatchesNextSharedChunk) ||
    !frames.every((frame) =>
      googleTranslateStackFrames.some((position) =>
        frameMatchesPosition(frame, position),
      ),
    )
  ) {
    return false;
  }

  return frames.some((_, index) =>
    googleTranslateRecursionFrames.every((position, offset) =>
      frameMatchesPosition(frames[index + offset], position),
    ),
  );
}

function frameMatchesPosition(
  frame: SentryStackFrame | undefined,
  [name, line, column]: readonly [string, number, number],
): boolean {
  return (
    !!frame &&
    (frame.function ?? '?') === name &&
    frame.lineno === line &&
    frame.colno === column
  );
}

export function shouldDropClientSentryEvent(event: SentryClientEvent): boolean {
  const exceptions = event.exception?.values ?? [];

  if (isGoogleTranslateRecursionEvent(event)) {
    return true;
  }

  if (exceptions.some(isReactDomNoiseException)) {
    return true;
  }

  if (exceptions.some(isReactRenderLifecycleNoiseException)) {
    return true;
  }

  if (exceptions.some(isNextClientTransientException)) {
    return true;
  }

  if (exceptions.some(isThirdPartyScriptNoiseException)) {
    return true;
  }

  if (exceptions.some(isBrowserRuntimeNoiseException)) {
    return true;
  }

  if (exceptions.some(isUnhandledBrowserReadNoiseException)) {
    return true;
  }

  if (exceptions.some(isProsemirrorSelectionNoiseException)) {
    return true;
  }

  const message = event.message ?? '';
  const isMessageOnlyReactDomNoise =
    exceptions.length === 0 &&
    reactDomMutationNoisePatterns.some((pattern) => pattern.test(message));

  return (
    isMessageOnlyReactDomNoise ||
    reactHydrationRecoverablePattern.test(message) ||
    rscConnectionClosedPattern.test(message)
  );
}
