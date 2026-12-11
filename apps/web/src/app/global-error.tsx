'use client';

import * as Sentry from '@sentry/nextjs';
import { useEffect } from 'react';
import { FcErrorState } from '@/components/fc/fc-ui';
import './globals.css';
import './design-tokens.css';
import './modernization.css';
import './native-android.css';

export default function GlobalError({
  error,
  reset,
  retry,
}: {
  error: Error & { digest?: string };
  reset?: () => void;
  retry?: () => void;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  const handleRetry = reset ?? retry ?? (() => window.location.reload());

  return (
    <html lang="en" data-theme="luxury-gold" data-mode="light">
      <body>
        <main className="fc-state-screen">
          <FcErrorState
            title="FC ARENA is temporarily unavailable"
            message="No action will be submitted again automatically. Check your connection and try again."
            onRetry={handleRetry}
          />
        </main>
      </body>
    </html>
  );
}
