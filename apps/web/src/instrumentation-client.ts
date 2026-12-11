import * as Sentry from '@sentry/nextjs';

function readMeta(name: string): string {
  if (typeof document === 'undefined') {
    return '';
  }

  return (
    document
      .querySelector(`meta[name="${name}"]`)
      ?.getAttribute('content')
      ?.trim() ?? ''
  );
}

const dsn = (
  process.env.NEXT_PUBLIC_SENTRY_DSN ??
  readMeta('fc-arena-sentry-dsn')
).trim();

const environment =
  readMeta('fc-arena-sentry-env') ||
  process.env.NODE_ENV ||
  'production';

const release =
  process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA &&
  process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA !== 'unknown'
    ? process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA
    : undefined;

if (dsn && !Sentry.getClient()) {
  Sentry.init({
    dsn,
    environment,
    release,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
    },
    tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
    replaysSessionSampleRate: 0.05,
    replaysOnErrorSampleRate: 1.0,
    ignoreErrors: [
      'AbortError',
      'ResizeObserver loop limit exceeded',
      'ResizeObserver loop completed with undelivered notifications.',
    ],
    integrations: [
      Sentry.replayIntegration({
        maskAllText: true,
        blockAllMedia: true,
      }),
    ],
  });
}

export const onRouterTransitionStart = Sentry.captureRouterTransitionStart;
