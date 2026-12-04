'use client';

import { useEffect, useState } from 'react';
import { getCurrentUser } from './auth-client';

/** Navigation stays hidden on older APIs and while the rollout flag is off. */
export function useFantasyAvailability() {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    void getCurrentUser({ signal: controller.signal })
      .then(user => { if (!controller.signal.aborted) setEnabled(user.features?.arenaFantasy === true); })
      .catch(() => { /* Older/disabled APIs do not expose fantasy navigation. */ });
    return () => controller.abort();
  }, []);
  return enabled;
}
