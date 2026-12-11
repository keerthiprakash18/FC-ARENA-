import * as Sentry from '@sentry/nextjs';

const dsn = (process.env.SENTRY_DSN ?? process.env.NEXT_PUBLIC_SENTRY_DSN ?? '').trim();

if (dsn) {
  Sentry.init({
    dsn,
    environment:
      process.env.SENTRY_ENVIRONMENT?.trim() ||
      process.env.NODE_ENV ||
      'production',
    release:
      process.env.FC_ARENA_RELEASE_SHA?.trim() ||
      process.env.NEXT_PUBLIC_FC_ARENA_RELEASE_SHA?.trim() ||
      undefined,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
    },
    tracesSampleRate: process.env.NODE_ENV === 'development' ? 1.0 : 0.1,
  });
}
