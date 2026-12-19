const { withContentlayer } = require('next-contentlayer2');
// const { withBotId } = require('botid/next/config');
const createNextIntlPlugin = require('next-intl/plugin');
const { isE2E } = require('./lib/e2e-mode.ts');

const withNextIntl = createNextIntlPlugin({
  experimental: {
    // Enable precompilation
    precompile: true,
  },
});

const e2e = isE2E();
// Next.js inlines this value into instrumentation-client.ts at build time.
process.env.NEXT_PUBLIC_SENTRY_CLIENT_ENABLED = String(!e2e);

// TODO: generate CSP Header and add policy domains to on the the needed routes
/**
 * Content Security Policy Header - Without Nonce
 * https://nextjs.org/docs/app/building-your-application/configuring/content-security-policy
 */
const altchaChallengeUrl = '/api/altcha/challenge';
const altchaOrigin =
  altchaChallengeUrl.startsWith('http://') ||
  altchaChallengeUrl.startsWith('https://')
    ? new URL(altchaChallengeUrl).origin
    : "'self'";

const cspHeader = `
    default-src 'self' blob: ${process.env.NEXT_PUBLIC_SUPABASE_URL} ${altchaOrigin} https://*.sentry.io https://files.sexyvoice.ai https://api-speech-files.sexyvoice.ai https://client.crisp.chat wss://client.relay.crisp.chat https://cdn.jsdelivr.net https://unpkg.com https://unpkg.com/@lottiefiles https://assets1.lottiefiles.com https://api.unisvg.com https://api.iconify.design https://*.livekit.cloud wss://*.livekit.cloud https://livekit.io https://*.livekit.io https://huggingface.co https://*.hf.co;
    script-src 'self' 'unsafe-eval' 'unsafe-inline' blob: https://client.crisp.chat https://js.stripe.com https://vercel.live https://cdn.jsdelivr.net;
    style-src 'self' 'unsafe-inline' https://client.crisp.chat;
    img-src 'self' blob: data: https://images.sexyvoice.ai https://image.crisp.chat https://client.crisp.chat;
    font-src 'self' https://client.crisp.chat;
    object-src 'none';
    worker-src 'self' blob:;
    frame-src 'self' https://js.stripe.com;
    base-uri 'self';
    form-action 'self';
    frame-ancestors 'none';
    ${e2e ? '' : 'upgrade-insecure-requests;'}
`;

/** @type {import('next').NextConfig} */
let nextConfig = {
  allowedDevOrigins: [
    'sv.dev',
    '*.sv.dev',
    ...(process.env.NEXT_PUBLIC_SITE_URL
      ? [new URL(process.env.NEXT_PUBLIC_SITE_URL).hostname]
      : []),
  ],
  experimental: {
    // Enable filesystem caching for `next dev`
    // turbopackFileSystemCacheForDev: true,
    useTypeScriptCli: true,
  },
  agentRules: false,
  async headers() {
    return [
      {
        headers: [
          {
            key: 'Content-Type',
            value: 'text/markdown; charset=utf-8',
          },
        ],
        source: '/auth.md',
      },
      {
        headers: [
          {
            key: 'Content-Security-Policy',
            value: cspHeader.replace(/\n/g, ''),
          },
          {
            // prevents the browser from attempting to guess the type of content if the `Content-Type` header is not explicitly set.
            key: 'X-Content-Type-Options',
            value: 'nosniff',
          },
          // header is not necessary on Vercel
          // {
          //   // browser should only access using HTTPS, for 2 years
          //   key: 'Strict-Transport-Security',
          //   value: 'max-age=63072000; includeSubDomains; preload',
          // },
        ],
        source: '/:path*',
      },
    ];
  },
  images: {
    formats: ['image/avif', 'image/webp'],
    remotePatterns: [
      {
        hostname: 'images.sexyvoice.ai',
        pathname: '**',
        port: '',
        protocol: 'https',
      },
    ],
  },
  reactCompiler: true,
  // images: { unoptimized: true },

  async redirects() {
    return [
      {
        destination: '/en',
        permanent: true,
        source: '/en/en',
      },
      {
        destination: '/en/blog/complete-guide-ai-voice-cloning-technology',
        permanent: true,
        source: '/it/blog/complete-guide-ai-voice-cloning-technology',
      },
      {
        destination: '/:lang',
        permanent: true,
        source:
          '/:lang(en|es|de|da|fr|it)/blog/does-sexyvoice-allow-nsfw-content',
      },
    ];
  },

  async rewrites() {
    return {
      afterFiles: [
        {
          destination: 'https://eu-assets.i.posthog.com/static/:path*',
          source: '/seguimiento/static/:path*',
        },
        {
          destination: 'https://eu.i.posthog.com/:path*',
          source: '/seguimiento/:path*',
        },
        {
          destination: 'https://eu.i.posthog.com/decide',
          source: '/seguimiento/decide',
        },
      ],
    };
  },
  // do not bundle these packages and instead load them as external Node.js modules at runtime, which avoids the Turbopack dynamic import resolution issue
  serverExternalPackages: [
    'ogg-opus-decoder',
    'mpg123-decoder',
    '@wasm-audio-decoders/ogg-vorbis',
  ],
  // prevents Next.js from redirecting URLs with trailing slashes. PostHog's API uses trailing slashes (like `/e/`), and without this setting, Next.js would redirect them and break event capture
  skipTrailingSlashRedirect: true,
};

if (process.env.ANALYZE === 'true') {
  const withBundleAnalyzer = require('@next/bundle-analyzer')({
    enabled: true,
  });
  nextConfig = withBundleAnalyzer(nextConfig);
}

nextConfig = withNextIntl(nextConfig);
nextConfig = withContentlayer(nextConfig);

// nextConfig = withBotId(nextConfig);

// Injected content via Sentry wizard below
if (process.env.NODE_ENV === 'production') {
  const { withSentryConfig } = require('@sentry/nextjs');

  nextConfig = withSentryConfig(nextConfig, {
    org: 'sexyvoiceai',
    project: 'sexyvoice-ai',

    // Only print logs for uploading source maps in CI
    silent: !process.env.CI,
    sourcemaps: {
      disable: process.env.VERCEL_ENV !== 'production',
    },

    telemetry: process.env.VERCEL_ENV === 'production',

    // Route browser requests to Sentry through a Next.js rewrite to circumvent ad-blockers.
    // This can increase your server load as well as your hosting bill.
    // Note: Check that the configured route will not match with your Next.js proxy, otherwise reporting of client-
    // side errors will fail.
    tunnelRoute: '/monitoring',

    // For all available options, see:
    // https://docs.sentry.io/platforms/javascript/guides/nextjs/manual-setup/

    // Upload a larger set of source maps for prettier stack traces (increases build time)
    widenClientFileUpload: true,
  });
}

module.exports = nextConfig;
