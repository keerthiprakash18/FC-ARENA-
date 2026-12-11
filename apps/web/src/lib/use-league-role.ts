'use client';

import { useEffect, useState } from 'react';
import { getCurrentUser, getMyLeaguesCached, type CurrentUser } from './auth-client';
import { useActiveLeague } from './active-league';

interface Membership {
  membershipType: string;
  adminRole: 'OWNER' | 'ADMIN' | null;
  league: { id: string };
}

/** Presentation only; actions continue to use the server's resource permissions. */
export function useLeagueRole(currentUser?: CurrentUser, explicitRole?: string | null) {
  const [context, setContext] = useState<{ userId: string; memberships: Membership[] } | null>(null);
  const visible = currentUser && currentUser.id !== context?.userId ? null : context;
  const [leagueId] = useActiveLeague(currentUser?.id ?? visible?.userId, visible?.memberships ?? []);

  useEffect(() => {
    if (explicitRole) return;
    let active = true, pending = false, lastLoadedAt = 0;
    const controller = new AbortController();
    async function load(force = false) {
      if (pending || navigator.onLine === false) return;
      if (!force && lastLoadedAt > 0 && Date.now() - lastLoadedAt < 15_000) return;
      pending = true;
      try {
        const identity = currentUser ?? await getCurrentUser({ signal: controller.signal });
        const leagues = await getMyLeaguesCached<Membership[]>(identity.id, { signal: controller.signal });
        if (active && !controller.signal.aborted) {
          lastLoadedAt = Date.now();
          setContext({ userId: identity.id, memberships: leagues });
        }
      } catch { /* Keep the page usable; an unknown role is never presented as Player. */ }
      finally { pending = false; }
    }
    void load(true);
    const onResume = () => { void load(false); };
    window.addEventListener('focus', onResume);
    window.addEventListener('online', onResume);
    return () => { active = false; controller.abort(); window.removeEventListener('focus', onResume); window.removeEventListener('online', onResume); };
  }, [currentUser, explicitRole]);

  if (explicitRole) return explicitRole;
  const membership = visible?.memberships.find(item => item.league.id === leagueId);
  return membership ? membership.adminRole ?? 'Player' : 'Account';
}
