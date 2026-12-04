'use client';

import { useEffect, useState } from 'react';

/** Hash navigation keeps each focused view linkable and supports browser/Android Back. */
export function useFantasyTab<T extends string>(tabs: readonly T[], initial: T): T {
  const [tab, setTab] = useState<T>(initial);
  useEffect(() => {
    const sync = () => {
      const value = window.location.hash.slice(1) as T;
      setTab(tabs.includes(value) ? value : initial);
    };
    sync(); window.addEventListener('hashchange', sync); window.addEventListener('popstate', sync);
    return () => { window.removeEventListener('hashchange', sync); window.removeEventListener('popstate', sync); };
  }, [tabs, initial]);
  return tab;
}
