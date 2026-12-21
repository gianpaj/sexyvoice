import { describe, expect, it, vi } from 'vitest';

import { shouldDropClientSentryEvent } from '@/lib/sentry/client-filters';

describe('Google Translate stack overflow', () => {
  const chromeIos =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 26_5_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/158.0.8127.86 Mobile/15E148 Safari/604.1';
  const ak = {
    colno: 70,
    filename: 'app:///en/dashboard/generate',
    function: 'Ak',
    lineno: 235,
  };
  const ck = { ...ak, colno: 427, function: 'Ck' };
  const loop = [ck, ak, ck, ak, ck];
  const exception = {
    mechanism: { handled: false },
    stacktrace: {
      frames: [
        ...loop,
        { ...ak, colno: 26 },
        { colno: 312, filename: 'app:///en/dashboard/call', lineno: 205 },
      ],
    },
    type: 'RangeError',
    value: 'Maximum call stack size exceeded.',
  };
  const event = {
    exception: { values: [exception] },
    request: { headers: { 'User-Agent': chromeIos } },
  };

  it('drops the known recursion after client navigation in Chrome on iOS', () => {
    expect(shouldDropClientSentryEvent(event)).toBe(true);
  });

  it('accepts a lowercase user-agent header', () => {
    expect(
      shouldDropClientSentryEvent({
        ...event,
        request: { headers: { 'user-agent': chromeIos } },
      }),
    ).toBe(true);
  });

  it('uses the browser user agent when Sentry omits the header', () => {
    vi.stubGlobal('navigator', { userAgent: chromeIos });
    try {
      expect(shouldDropClientSentryEvent({ exception: event.exception })).toBe(
        true,
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('keeps the same stack from a different browser', () => {
    expect(
      shouldDropClientSentryEvent({
        ...event,
        request: {
          headers: { 'User-Agent': chromeIos.replace('CriOS', 'Version') },
        },
      }),
    ).toBe(false);
  });

  it.each([
    ['a single pair', [ak, ck]],
    ['different columns', [ak, { ...ck, colno: 428 }, ak, ck]],
    [
      'an application chunk',
      [{ ...ak, filename: 'app:///_next/static/chunks/1234.js' }, ...loop],
    ],
    [
      'an unrecognized page frame',
      [
        ...loop,
        { colno: 312, filename: 'app:///en/dashboard/call', lineno: 207 },
      ],
    ],
  ])('keeps a stack overflow with %s', (_, frames) => {
    expect(
      shouldDropClientSentryEvent({
        ...event,
        exception: { values: [{ ...exception, stacktrace: { frames } }] },
      }),
    ).toBe(false);
  });

  it('keeps a handled exception with the known stack', () => {
    expect(
      shouldDropClientSentryEvent({
        ...event,
        exception: { values: [{ ...exception, mechanism: { handled: true } }] },
      }),
    ).toBe(false);
  });

  it('keeps a chained exception that contains the known stack', () => {
    expect(
      shouldDropClientSentryEvent({
        ...event,
        exception: {
          values: [exception, { type: 'Error', value: 'Call failed' }],
        },
      }),
    ).toBe(false);
  });
});

describe('shouldDropClientSentryEvent', () => {
  it('drops known React DOM mutation noise with React internals frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'react-dom-client.production.js',
                    function: 'commitMutationEffectsOnFiber',
                  },
                ],
              },
              type: 'NotFoundError',
              value:
                "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'react-dom-client.production.js',
                    function: 'commitDeletionEffectsOnFiber',
                  },
                  {
                    filename: '[native code]',
                    function: 'removeChild',
                  },
                ],
              },
              type: 'NotFoundError',
              value: 'The object can not be found here.',
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('does not drop app exceptions that only look superficially similar', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/components/example.tsx',
                    function: 'insertUserNode',
                  },
                ],
              },
              type: 'Error',
              value:
                "Failed to execute 'insertBefore' on 'Node': The node before which the new node is to be inserted is not a child of this node.",
            },
          ],
        },
      }),
    ).toBe(false);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'app:///_next/static/chunks/app/page.js',
                    function: 'renderTag',
                  },
                ],
              },
              type: 'TypeError',
              value: "Cannot read properties of null (reading 'tagName')",
            },
          ],
        },
      }),
    ).toBe(false);
  });

  it('drops known DOM mutation noise with unsymbolicated non-app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'https://sexyvoice.ai/_next/static/chunks/1234.js',
                    function: 'rZ',
                  },
                ],
              },
              type: 'NotFoundError',
              value:
                "Failed to execute 'removeChild' on 'Node': The node to be removed is not a child of this node.",
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('drops message-only React DOM mutation noise', () => {
    expect(
      shouldDropClientSentryEvent({
        message: "Cannot read properties of null (reading 'removeChild')",
      }),
    ).toBe(true);
  });

  it('drops recoverable hydration and RSC connection messages', () => {
    expect(
      shouldDropClientSentryEvent({
        message:
          "Hydration failed because the server rendered HTML didn't match the client.",
      }),
    ).toBe(true);
    expect(shouldDropClientSentryEvent({ message: 'Hydration Error' })).toBe(
      true,
    );
    expect(shouldDropClientSentryEvent({ message: 'Connection closed.' })).toBe(
      true,
    );
  });

  it('drops framework-only Next client transient exceptions', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'react-server-dom-turbopack-client.browser.production.js',
                    function: 'close',
                  },
                ],
              },
              type: 'Error',
              value: 'Connection closed.',
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'node_modules/next/src/client/components/router-reducer/reducers/server-action-reducer.ts',
                    function: 'fetchServerAction',
                  },
                ],
              },
              type: 'Error',
              value: 'An unexpected response was received from the server.',
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('keeps Next client transient exceptions with app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/app/[lang]/login/actions.ts',
                    function: 'login',
                  },
                ],
              },
              type: 'Error',
              value: 'An unexpected response was received from the server.',
            },
          ],
        },
      }),
    ).toBe(false);
  });

  it('drops PostHog recorder security errors', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'app:///seguimiento/static/posthog-recorder.js',
                    function: 'parentNode',
                  },
                ],
              },
              type: 'SecurityError',
              value: "Permission to call 'get parentNode' denied.",
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('drops injected script tagName errors without dropping app tagName errors', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: '<anonymous>',
                    function: 'addEL_hook',
                  },
                ],
              },
              type: 'TypeError',
              value: "Cannot read properties of null (reading 'tagName')",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/components/example.tsx',
                    function: 'renderTag',
                  },
                ],
              },
              type: 'TypeError',
              value: "Cannot read properties of null (reading 'tagName')",
            },
          ],
        },
      }),
    ).toBe(false);
  });

  it('drops browser media and opaque event rejections without app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  { filename: '[native code]', function: 'applyConstraints' },
                ],
              },
              type: 'InvalidAccessError',
              value: 'Track has ended',
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              type: 'Event',
              value: 'Event `Event` (type=error) captured as promise rejection',
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [{ filename: 'blob:app:///krisp-worker' }],
              },
              type: 'CompileError',
              value:
                'WebAssembly.Module(): Compiling function failed: Wasm SIMD unsupported',
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('drops framework-only React render loop noise', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'react-dom-client.production.js',
                    function: 'dispatchSetStateInternal',
                  },
                ],
              },
              type: 'Error',
              value:
                'Maximum update depth exceeded. This can happen when a component repeatedly calls setState inside componentWillUpdate or componentDidUpdate.',
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'next/src/client/components/app-router.tsx',
                    function: 'Router',
                  },
                  {
                    filename: 'react-dom-client.production.js',
                    function: 'updateWorkInProgressHook',
                  },
                ],
              },
              type: 'Error',
              value: 'Rendered more hooks than during the previous render.',
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('keeps React render loop errors with app or shared chunk frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/components/audio-generator.tsx',
                    function: 'AudioGenerator',
                  },
                ],
              },
              type: 'Error',
              value: 'Maximum update depth exceeded.',
            },
          ],
        },
      }),
    ).toBe(false);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'https://sexyvoice.ai/_next/static/chunks/1234.js',
                    module: 'react-dom-client',
                  },
                ],
              },
              type: 'Error',
              value: 'Maximum update depth exceeded.',
            },
          ],
        },
      }),
    ).toBe(false);
  });

  it('keeps Wasm SIMD errors with app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/lib/audio/custom-wasm.ts',
                    function: 'loadAudioModule',
                  },
                ],
              },
              type: 'CompileError',
              value: 'Wasm SIMD unsupported',
            },
          ],
        },
      }),
    ).toBe(false);
  });

  describe('NotReadableError', () => {
    const notReadable = (
      mechanism: { handled?: boolean } | undefined,
      frames: { filename: string; function?: string }[] = [],
    ) => ({
      exception: {
        values: [
          {
            mechanism,
            stacktrace: { frames },
            type: 'NotReadableError',
            value: 'The I/O read operation failed.',
          },
        ],
      },
    });

    it('drops unhandled frame-less rejections', () => {
      expect(shouldDropClientSentryEvent(notReadable({ handled: false }))).toBe(
        true,
      );
    });

    it('keeps errors the app caught and reported', () => {
      expect(shouldDropClientSentryEvent(notReadable({ handled: true }))).toBe(
        false,
      );
      expect(shouldDropClientSentryEvent(notReadable(undefined))).toBe(false);
    });

    it('keeps unhandled rejections with app frames', () => {
      expect(
        shouldDropClientSentryEvent(
          notReadable({ handled: false }, [
            {
              filename: 'apps/web/hooks/use-media-recorder.ts',
              function: 'startRecording',
            },
          ]),
        ),
      ).toBe(false);
    });
  });

  it('drops injected browser globals and external worker imports without app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [{ filename: 'app:///en', function: 'global code' }],
              },
              type: 'ReferenceError',
              value: "Can't find variable: __firefox__",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [{ filename: 'app:///en', function: 'global code' }],
              },
              type: 'TypeError',
              value:
                "undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              value:
                "Uncaught NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'https://propertydealersinindia.org/tojy/elha.wasm.wasm' failed to load.",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'app:///_next/static/chunks/turbopack-worker-0g5kymvzkx-yr.js',
                    function: 'global code',
                  },
                ],
              },
              type: 'Error',
              value:
                "Uncaught NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'https://sexyvoice.ai/_next/static/chunks/0a1ki9igslyi1.js?dpl=dpl_F6PAqfgpYrrgLMxCTpLSnibogqzK' failed to load.",
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'app:///_next/static/chunks/turbopack-worker-0g5kymvzkx-yr.js',
                    function: 'global code',
                  },
                ],
              },
              type: 'Error',
              value:
                "Uncaught NetworkError: Failed to execute 'importScripts' on 'WorkerGlobalScope': The script at 'https://sexyvoice-git-fix-sentry.vercel.app/_next/static/chunks/0a1ki9igslyi1.js?dpl=dpl_F6PAqfgpYrrgLMxCTpLSnibogqzK' failed to load.",
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('does not drop injected browser global text with app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/components/wallet-button.tsx',
                    function: 'connectWallet',
                  },
                ],
              },
              type: 'TypeError',
              value:
                "undefined is not an object (evaluating 'window.ethereum.selectedAddress = undefined')",
            },
          ],
        },
      }),
    ).toBe(false);
  });

  it('drops WebView bridge and transient network noise without app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              type: 'Error',
              value: 'WKWebView API client did not respond to this postMessage',
            },
          ],
        },
      }),
    ).toBe(true);

    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [{ filename: '[native code]', function: 'fetch' }],
              },
              type: 'TypeError',
              value: 'network error',
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('drops ProseMirror selection collapse noise without app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename:
                      'node_modules/.pnpm/prosemirror-view@1.41.6/node_modules/prosemirror-view/dist/index.js',
                    function: 'df.setSelection',
                  },
                ],
              },
              type: 'IndexSizeError',
              value:
                "Failed to execute 'collapse' on 'Selection': The offset 37 is larger than the node's length (36).",
            },
          ],
        },
      }),
    ).toBe(true);
  });

  it('keeps ProseMirror selection errors with app frames', () => {
    expect(
      shouldDropClientSentryEvent({
        exception: {
          values: [
            {
              stacktrace: {
                frames: [
                  {
                    filename: 'apps/web/components/grok-tts-editor.tsx',
                    function: 'restoreSelection',
                  },
                ],
              },
              type: 'IndexSizeError',
              value:
                "Failed to execute 'collapse' on 'Selection': The offset 37 is larger than the node's length (36).",
            },
          ],
        },
      }),
    ).toBe(false);
  });
});
