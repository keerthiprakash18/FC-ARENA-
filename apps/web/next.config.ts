import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs/config';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

function resolveAppVersion(): string {
  for (
    const candidate
    of [
      '../../package.json',
      'package.json',
    ]
  ) {
    try {
      const rootPackage =
        JSON.parse(
          readFileSync(
            candidate,
            'utf8',
          ),
        ) as {
          name?: string;
          version?: string;
        };

      if (
        rootPackage.name ===
          'fc-arena' &&
        rootPackage.version
      ) {
        return rootPackage.version;
      }
    } catch {
      // Try the next supported build working directory.
    }
  }

  return 'unknown';
}

const appVersion =
  resolveAppVersion();

function resolveWebReleaseSha(): string {
  const configured =
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.GITHUB_SHA ??
    process.env.FC_ARENA_RELEASE_SHA;

  if (configured?.trim()) {
    return configured.trim();
  }

  try {
    return execFileSync(
      'git',
      ['rev-parse', 'HEAD'],
      {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      },
    ).trim();
  } catch {
    return 'unknown';
  }
}

const webReleaseSha =
  resolveWebReleaseSha();

const configuredApiTarget =
  process.env.API_PROXY_TARGET ?? (process.env.NODE_ENV ===
  'production'
    ? 'https://api.fcarena.in/api'
    : process.env.API_PROXY_TARGET ??
      process.env.NEXT_PUBLIC_API_URL ??
      'http://localhost:4000/api');

const apiProxyTarget =
  configuredApiTarget.replace(
    /\/+$/,
    '',
  );

const securityHeaders = [
  {
    key:
      'Strict-Transport-Security',
    value:
      'max-age=31536000; includeSubDomains',
  },
  {
    key:
      'X-Content-Type-Options',
    value:
      'nosniff',
  },
  {
    key:
      'Referrer-Policy',
    value:
      'strict-origin-when-cross-origin',
  },
  {
    key:
      'X-Frame-Options',
    value:
      'DENY',
  },
  {
    key:
      'Permissions-Policy',
    value:
      'camera=(), microphone=(), geolocation=()',
  },
];

// Next.js/Vercel limits custom deployment IDs to 32 characters; Git commit
// SHAs are 40 characters. Keep one stable, per-build prefix across instances.
const deploymentId = (
  process.env.NEXT_DEPLOYMENT_ID ??
  process.env.VERCEL_GIT_COMMIT_SHA
)?.slice(0, 32);

const nextConfig: NextConfig = {
  poweredByHeader: false,

  images: {
    remotePatterns: [
      { protocol: 'https', hostname: 'res.cloudinary.com' },
      { protocol: 'https', hostname: 'lh3.googleusercontent.com' },
      { protocol: 'https', hostname: 'fcarena.in' },
      { protocol: 'https', hostname: 'api.fcarena.in' },
    ],
  },

  env: {
    NEXT_PUBLIC_FC_ARENA_VERSION:
      appVersion,
    NEXT_PUBLIC_FC_ARENA_RELEASE_SHA:
      webReleaseSha,
  },

  // One stable build identifier, shared by all instances of this deployment.
  // Does not touch Android versions, cookies or local settings.
  deploymentId,

  async headers() {
    return [
      { source: '/sw.js', headers: [{ key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' }] },
      {
        source: '/.well-known/assetlinks.json',
        headers: [
          { key: 'Content-Type', value: 'application/json' },
          { key: 'Cache-Control', value: 'public, max-age=3600' },
        ],
      },
      { source: '/fonts/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] },
      { source: '/icons/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      { source: '/brand/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      { source: '/branding/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      { source: '/awards/:path*', headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, stale-while-revalidate=604800' }] },
      {
        source:
          '/(.*)',
        headers:
          securityHeaders,
      },
      {source:'/auth/social/callback',headers:[{key:'Cache-Control',value:'no-store'},{key:'Referrer-Policy',value:'no-referrer'},{key:'X-Robots-Tag',value:'noindex, nofollow'}]},
    ];
  },

  async rewrites() {
    return [
      {
        source:
          '/api/auth/:path*',

        destination:
          `${apiProxyTarget}/auth/:path*`,
      },
      {
        source:
          '/api/telemetry/:path*',

        destination:
          `${apiProxyTarget}/telemetry/:path*`,
      },
      {
        source: '/api/:path*',
        destination: `${apiProxyTarget}/:path*`,
      },
    ];
  },
};

export default withSentryConfig(nextConfig, {
  org: process.env.SENTRY_ORG ?? 'fc-arena',
  project: process.env.SENTRY_PROJECT ?? 'fc-arena-web',
  authToken: process.env.SENTRY_AUTH_TOKEN,
  silent: true,
  widenClientFileUpload: true,
});
