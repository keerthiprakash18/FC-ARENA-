import * as Sentry from '@sentry/nestjs';

const dsn = process.env.SENTRY_DSN?.trim();

if (dsn) {
  const sampleRate = Number(process.env.SENTRY_TRACES_SAMPLE_RATE);
  Sentry.init({
    dsn,
    environment:
      process.env.SENTRY_ENVIRONMENT?.trim() ||
      process.env.NODE_ENV ||
      'production',
    release: process.env.FC_ARENA_RELEASE_SHA?.trim() || undefined,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpBodies: [],
    },
    tracesSampleRate: Number.isFinite(sampleRate)
      ? Math.min(1, Math.max(0, sampleRate))
      : process.env.NODE_ENV === 'development'
        ? 1.0
        : 0.1,
    ignoreTransactions: [
      'GET /api/health',
      'GET /api/health/backups',
      '/api/health',
      '/api/health/backups',
    ],
  });
}
