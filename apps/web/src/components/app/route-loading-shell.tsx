'use client';

import { useEffect, useState } from 'react';
import { AppShell } from './app-shell';
import { FcLoadingScreen } from '@/components/fc/fc-ui';
import { peekCurrentUser, type CurrentUser } from '@/lib/auth-client';

/**
 * Route-level loading fallback that keeps the authenticated AppShell visible
 * when navigating between pages so the sidebar/bottom nav never flashes away.
 */
export function RouteLoadingShell({ label = 'Loading...' }: { label?: string }) {
  const [cachedUser, setCachedUser] = useState<CurrentUser | null>(null);
  useEffect(() => {
    setCachedUser(peekCurrentUser());
  }, []);
  if (cachedUser) {
    return (
      <AppShell currentUser={cachedUser}>
        <FcLoadingScreen embedded label={label} />
      </AppShell>
    );
  }
  return <FcLoadingScreen label={label} />;
}
