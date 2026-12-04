'use client';

import { createContext, useContext, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { AppShell } from '@/components/app/app-shell';
import { FcEmptyState, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { getCurrentUser, type CurrentUser } from '@/lib/auth-client';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { FantasyGuide } from './fantasy-guide';
import { fantasyRead, type FantasyConfig } from './fantasy-api';
import styles from './fantasy.module.css';

const FantasyContext = createContext<{ user: CurrentUser; config: FantasyConfig; replayGuide: () => void } | null>(null);
export function useFantasy() {
  const value = useContext(FantasyContext);
  if (!value) throw new Error('Fantasy view requires FantasyBoundary.');
  return value;
}
export function FantasyBoundary({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ user: CurrentUser; config: FantasyConfig } | null>(null);
  const [replay, setReplay] = useState(0);
  const load = useRecoverableLoad(async signal => {
    const [user, config] = await Promise.all([getCurrentUser({ signal }), fantasyRead<FantasyConfig>('/config', signal)]);
    if (!signal.aborted) setState({ user, config });
  }, 'fantasy-availability');
  if (load.error) return <AppShell><FcErrorState message={load.error} onRetry={load.retry} /></AppShell>;
  if (!state) return <AppShell><FcLoadingScreen label="Opening Arena Fantasy…" embedded /></AppShell>;
  return <AppShell currentUser={state.user}><div className={styles.root}>
    {state.config.enabled ? <FantasyContext.Provider value={{ ...state, replayGuide: () => setReplay(value => value + 1) }}>
      {children}<FantasyGuide userId={state.user.id} replay={replay} />
    </FantasyContext.Provider> : <>
      <FcEmptyState title="Arena Fantasy is not available yet" description="When fantasy contests open, you can build a squad from real FC ARENA tournament competitors." icon="football" actionLabel="Explore tournaments" actionHref="/tournaments" />
      <Link className={styles.textButton} href="/dashboard">← Back to the Arena</Link>
    </>}
  </div></AppShell>;
}
