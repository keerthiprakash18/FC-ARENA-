'use client';
import { registerAppRefresh } from '@/lib/app-refresh';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ApiError } from '@/lib/api';
import { loadFixtureFeed, hydrateFixtureFeed } from '@/lib/fixture-feed';
import { FcCrest, FcEmptyState, FcErrorState, FcLoadingScreen, FcPageHeader, FcStatusBadge, competitionLabel } from '@/components/fc/fc-ui';
import { FcFilterBar, FcShowMoreBar } from '@/components/fc/fc-filter-bar';
import { FcReveal } from '@/components/fc/fc-motion';
import { useEffect, useMemo, useState } from 'react';
import { FcIcon } from '@/components/fc/fc-icons';
import { AppShell } from '@/components/app/app-shell';
import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';

interface MyLeague {
  league: {
    id: string;
    name: string;
  };
}

interface Entry {
  entryName: string | null;
  entryLogoUrl?: string | null;
  members: Array<{
    fullName: string;
    inGameName: string | null;
  }>;
}

interface Fixture {
  id: string;
  roundName: string;
  roundNumber?: number;
  scheduledAt?: string | null;
  status: string;
  home: Entry | null;
  away: Entry | null;
  match: {
    id: string;
    matchCode: string | null;
    status: string;
    completedGames?: number | null;
    expectedGames?: number | null;
    pendingVerification?: boolean;
    officialScore?: {
      homeScore: number;
      awayScore: number;
    } | null;
    confirmedResult?: {
      homeScore: number;
      awayScore: number;
      status: string;
    } | null;
  } | null;
}

type MatchBucket = 'LIVE' | 'OPEN' | 'COMPLETED' | 'CANCELLED';

function statusBucket(fixtureStatus?: string | null, matchStatus?: string | null): MatchBucket {
  const fs = fixtureStatus?.toUpperCase();
  const ms = matchStatus?.toUpperCase();
  if (ms === 'CANCELLED' || fs === 'CANCELLED') return 'CANCELLED';
  if (
    ms === 'COMPLETED' || fs === 'COMPLETED' ||
    ms === 'VERIFIED' || fs === 'VERIFIED' ||
    ms === 'FORFEIT' || fs === 'FORFEIT'
  ) return 'COMPLETED';
  if (
    ms === 'LIVE' || fs === 'LIVE' ||
    ms === 'IN_PROGRESS' || fs === 'IN_PROGRESS'
  ) return 'LIVE';
  return 'OPEN';
}

function effectiveMatchStatus(fixture: MatchItem): string {
  const bucket = statusBucket(fixture.status, fixture.match?.status);
  if (bucket === 'LIVE') return 'LIVE';
  if (bucket === 'COMPLETED') return 'COMPLETED';
  if (bucket === 'CANCELLED') return 'CANCELLED';
  return fixture.match?.status ?? fixture.status;
}

function matchTimestamp(value: string | null | undefined): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

function liveProgressLabel(match: Fixture['match']): string | null {
  if (!match) return null;
  if (match.pendingVerification) return 'Pending verify';
  if (
    typeof match.completedGames === 'number' &&
    typeof match.expectedGames === 'number' &&
    match.expectedGames > 0
  ) {
    return match.completedGames >= match.expectedGames
      ? `${match.completedGames}/${match.expectedGames} · Submit`
      : `${match.completedGames}/${match.expectedGames} played`;
  }
  return null;
}

interface MatchItem extends Fixture {
  tournamentName: string;
  leagueName: string;
}

function entryName(entry: Entry | null) {
  if (!entry) return 'TBD';

  return (
    entry.entryName ||
    entry.members[0]?.inGameName ||
    entry.members[0]?.fullName ||
    'Entry'
  );
}

export default function MatchesPage() {
  const router = useRouter();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  const [renderLimit, setRenderLimit] = useState(24);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | MatchBucket>('ALL');
  const [user, setUser] =
    useState<CurrentUser | null>(null);

  const [matches, setMatches] =
    useState<MatchItem[]>([]);

  const [loading, setLoading] =
    useState(true);

  const visibleMatches = useMemo(() => {
    const q = search.trim().toLowerCase();
    const rank: Record<MatchBucket, number> = { LIVE: 0, OPEN: 1, COMPLETED: 2, CANCELLED: 3 };
    return matches.filter(fixture => {
      const bucket = statusBucket(fixture.status, fixture.match?.status);
      if (statusFilter !== 'ALL' && bucket !== statusFilter) return false;
      if (!q) return true;
      return [
        entryName(fixture.home),
        entryName(fixture.away),
        fixture.tournamentName,
        fixture.leagueName,
        fixture.roundName,
        fixture.match?.matchCode,
      ].some(val => val?.toLowerCase().includes(q));
    }).sort((a, b) => {
      const bucketA = statusBucket(a.status, a.match?.status);
      const bucketB = statusBucket(b.status, b.match?.status);
      if (rank[bucketA] !== rank[bucketB]) return rank[bucketA] - rank[bucketB];
      const tA = matchTimestamp(a.scheduledAt);
      const tB = matchTimestamp(b.scheduledAt);
      if (bucketA === 'COMPLETED' || bucketA === 'CANCELLED') {
        if (tA !== null && tB !== null && tA !== tB) return tB - tA;
        if (tA !== null && tB === null) return -1;
        if (tA === null && tB !== null) return 1;
        return (b.roundNumber ?? 0) - (a.roundNumber ?? 0);
      }
      if (tA !== null && tB !== null && tA !== tB) return tA - tB;
      if (tA !== null && tB === null) return -1;
      if (tA === null && tB !== null) return 1;
      return (a.roundNumber ?? 0) - (b.roundNumber ?? 0);
    });
  }, [matches, search, statusFilter]);

  const filterCounts = useMemo(() => {
    let live = 0, open = 0, completed = 0, cancelled = 0;
    for (const fixture of matches) {
      const bucket = statusBucket(fixture.status, fixture.match?.status);
      if (bucket === 'LIVE') live += 1;
      else if (bucket === 'COMPLETED') completed += 1;
      else if (bucket === 'CANCELLED') cancelled += 1;
      else open += 1;
    }
    return { live, open, completed, cancelled };
  }, [matches]);

  useEffect(() => {
    let active = true, loaded = false;
    const controller = new AbortController();
    async function load() {
      if (!loaded) setLoading(true); setError('');
      try {
        const [currentUser, leagueResult] = await Promise.all([
          getCurrentUser({ signal: controller.signal }),
          authenticatedRequest<{ data: { leagues: MyLeague[] } }>('/leagues/my', { signal: controller.signal }),
        ]);
        if (!active) return false;
        setUser(currentUser);
        const feeds = await Promise.allSettled(leagueResult.data.leagues.map(async membership => {
          const feed = await loadFixtureFeed(membership.league.id, undefined, controller.signal);
          return feed.unchanged ? [] : hydrateFixtureFeed(feed).filter(fixture => fixture.match !== null);
        }));
        if (!active) return false;
        const denied = feeds.find(result => result.status === 'rejected' && result.reason instanceof ApiError && result.reason.status === 401);
        if (denied) { router.replace('/login'); return false; }
        if (!loaded || feeds.every(result => result.status === 'fulfilled')) setMatches(feeds.flatMap(result => result.status === 'fulfilled' ? result.value : []));
        if (feeds.some(result => result.status === 'rejected')) setError('Some league schedules could not be loaded. Retry to see every match.');
        loaded = true;
        return feeds.every(result => result.status === 'fulfilled');
      } catch (err) {
        if (!active) return false;
        if (err instanceof ApiError && err.status === 401) router.replace('/login');
        else setError(err instanceof ApiError ? err.message : 'Unable to load matches. Please retry.');
        return false;
      } finally { if (active) setLoading(false); }
    }
    const unsubscribe = registerAppRefresh(load);
    void load();
    const recover = () => { if (!loaded) setRetry(value => value + 1); };
    window.addEventListener('online', recover);
    return () => { active = false; controller.abort(); unsubscribe(); window.removeEventListener('online', recover); };
  }, [router, retry]);

  if (error && !user) return <AppShell><FcErrorState message={error} onRetry={() => setRetry(value => value + 1)} /></AppShell>;
  if (!user || loading) return <AppShell currentUser={user ?? undefined}><FcLoadingScreen label="Loading matches..." embedded /></AppShell>;

  return (
    <AppShell
      currentUser={user}
      playerName={
        user.player?.identity?.inGameName
      }
    >
      <div className="space-y-7">
        <FcPageHeader title="Match Center" icon="football" subtitle="Find your matches, submit scores and follow verified results." />

        {error && <FcErrorState message={error} onRetry={() => setRetry(value => value + 1)} />}
        {matches.length > 0 && (
          <FcFilterBar
            search={{
              value: search,
              onChange: value => { setSearch(value); setRenderLimit(24); },
              placeholder: 'Search team, tournament, or match code...',
              ariaLabel: 'Search matches',
            }}
            chips={{
              ariaLabel: 'Filter matches by status',
              value: statusFilter,
              onChange: value => { setStatusFilter(value as 'ALL' | MatchBucket); setRenderLimit(24); },
              items: [
                { value: 'ALL', label: 'All', count: matches.length },
                ...(filterCounts.live > 0 ? [{ value: 'LIVE', label: 'Live', count: filterCounts.live }] : []),
                { value: 'OPEN', label: 'Scheduled', count: filterCounts.open },
                { value: 'COMPLETED', label: 'Completed', count: filterCounts.completed },
                ...(filterCounts.cancelled > 0 ? [{ value: 'CANCELLED', label: 'Cancelled', count: filterCounts.cancelled }] : []),
              ],
            }}
            hasActiveFilters={Boolean(search.trim()) || statusFilter !== 'ALL'}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); setRenderLimit(24); }}
            resultSummary={`${visibleMatches.length} of ${matches.length} matches`}
          />
        )}
        {!matches.length && !error ? (
          <FcEmptyState title="No matches yet" description="Matches will appear here when fixtures are published." icon="fixtures"
            actionLabel="Browse fixtures" actionHref="/fixtures" />
        ) : !visibleMatches.length && matches.length > 0 ? (
          <FcEmptyState title="No matching matches" description="Try another team name or switch back to All matches." icon="fixtures" />
        ) : (
          <FcReveal className="grid gap-3 lg:grid-cols-2" y={8}>
            {visibleMatches.slice(0, renderLimit).map(fixture => {
              const home = entryName(fixture.home);
              const away = entryName(fixture.away);
              const displayScore = fixture.match?.officialScore ?? fixture.match?.confirmedResult;
              const bucket = statusBucket(fixture.status, fixture.match?.status);
              const effectiveStatus = effectiveMatchStatus(fixture);
              const liveProgress = bucket === 'LIVE' ? liveProgressLabel(fixture.match) : null;
              return <Link key={fixture.id} href={'/matches/' + fixture.match!.id} className="fc-arena-card">
                <div className="flex min-w-0 flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="theme-text text-sm font-semibold">{fixture.tournamentName}</p>
                    <p className="theme-secondary-text mt-0.5 text-xs">{fixture.leagueName} · {fixture.roundName}</p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                    {liveProgress ? (
                      <span className="theme-tone-warning rounded-full border px-2.5 py-1 text-xs font-semibold tabular-nums">
                        {liveProgress}
                      </span>
                    ) : null}
                    {effectiveStatus ? (
                      <FcStatusBadge
                        label={competitionLabel(effectiveStatus)}
                        tone={effectiveStatus === 'LIVE' ? 'red' : effectiveStatus === 'COMPLETED' ? 'emerald' : effectiveStatus === 'CANCELLED' ? 'amber' : 'slate'}
                      />
                    ) : null}
                  </div>
                </div>
                <div className="fc-match-list-score my-4 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 text-center">
                  <div className="grid min-w-0 justify-items-center gap-1.5 text-sm font-semibold">
                    <FcCrest name={home} imageUrl={fixture.home?.entryLogoUrl} size="sm" />
                    <span className="max-w-full truncate">{home}</span>
                  </div>
                  {displayScore ? (
                    <span className="theme-text rounded-lg border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-2.5 py-1 text-base font-bold tabular-nums">
                      {displayScore.homeScore} – {displayScore.awayScore}
                    </span>
                  ) : (
                    <span className="theme-secondary-text text-xs font-semibold">{bucket === 'CANCELLED' ? 'Cancelled' : 'vs'}</span>
                  )}
                  <div className="grid min-w-0 justify-items-center gap-1.5 text-sm font-semibold">
                    <FcCrest name={away} imageUrl={fixture.away?.entryLogoUrl} size="sm" />
                    <span className="max-w-full truncate">{away}</span>
                  </div>
                </div>
                <div className="theme-secondary-text flex items-center justify-between gap-2 border-t border-[var(--theme-border)] pt-3 text-xs">
                  <span>{fixture.match?.matchCode || (displayScore ? 'Confirmed score' : 'Match')}</span>
                  <span className="flex items-center gap-1 font-semibold">Open match <FcIcon name="chevronRight" size={15} /></span>
                </div>
              </Link>;
            })}
          </FcReveal>
        )}
        {visibleMatches.length > renderLimit ? (
          <FcShowMoreBar
            shownCount={Math.min(renderLimit, visibleMatches.length)}
            totalCount={visibleMatches.length}
            step={24}
            noun="matches"
            onShowMore={() => setRenderLimit(limit => limit + 24)}
            onShowAll={() => setRenderLimit(visibleMatches.length)}
          />
        ) : null}
      </div>
    </AppShell>
  );
}
