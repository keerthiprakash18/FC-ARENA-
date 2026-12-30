'use client';

import {
  usePathname,
} from 'next/navigation';

import { FcContextNav } from '@/components/fc/fc-context-nav';

const items = [
  ['Overview', ''],
  ['Leaderboard', '/leaderboard'],
  ['Standings', '/standings'],
  ['Fixtures', '/fixtures'],
  ['Chat', '/chat'],
  ['Members', '/members'],
  ['Teams', '/teams'],
  ['Settings', '/settings'],
  ['Manage Admins', '/admins'],
] as const;

export function LeagueNavigation({
  leagueId,
  canManageMembers = false,
}: {
  leagueId: string;
  canManageMembers?: boolean;
}) {
  const pathname =
    usePathname();

  const base =
    `/leagues/${leagueId}`;

  return (
    <FcContextNav
      ariaLabel="League sections"
      items={[...items, ...(canManageMembers ? [['Join requests', '/settings#join-requests']] as const : [])].map(([label, suffix]) => {
        const isLeaderboard = suffix === '/leaderboard';
        const href = isLeaderboard
          ? `/leaderboards?league=${leagueId}`
          : `${base}${suffix}`;
        const active = isLeaderboard
          ? pathname === '/leaderboards'
          : suffix === ''
            ? pathname === base
            : pathname === href || pathname.startsWith(`${href}/`);

        return { label, href, active };
      })}
    />
  );
}
