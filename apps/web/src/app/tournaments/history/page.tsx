'use client';

import Link from 'next/link';
import {
  useRouter,
} from 'next/navigation';
import {
  useEffect,
  useMemo,
  useState,
} from 'react';
import { FcFilterBar, FcShowMoreBar } from '@/components/fc/fc-filter-bar';

import {
  AppShell,
} from '@/components/app/app-shell';
import {
  BackHeader,
} from '@/components/app/back-header';
import {
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';

interface EntrySummary {
  registrationId: string;
  name: string;
  logoUrl: string | null;
}

interface SummarySnapshot {
  placements?: {
    champion?: EntrySummary | null;
    runnerUp?: EntrySummary | null;
    thirdPlace?: EntrySummary[];
  };
  awards?: {
    goldenBoot?: Array<{
      name: string;
    }>;
    goldenGlove?: Array<{
      name: string;
    }>;
    playerOfTournament?: Array<{
      name: string;
    }>;
  };
  stats?: {
    completedMatches?: number;
    totalGoals?: number;
  };
}

interface HistoryItem {
  tournament: {
    id: string;
    name: string;
    code: string;
    logoUrl: string | null;
    mode: string;
    competitionFormat: string;
    completedAt: string | null;
    league: {
      id: string;
      name: string;
    };
  };
  summary: SummarySnapshot | null;
  publishedAt: string | null;
  legacyDerived: boolean;
}

export default function TournamentHistoryPage() {
  const router =
    useRouter();

  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    items,
    setItems,
  ] =
    useState<HistoryItem[]>(
      [],
    );

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [
    error,
    setError,
  ] =
    useState('');

  const [search, setSearch] = useState('');
  const [leagueFilter, setLeagueFilter] = useState('ALL');
  const [modeFilter, setModeFilter] = useState('ALL');
  const [sortBy, setSortBy] = useState<'NEWEST' | 'OLDEST' | 'NAME'>('NEWEST');
  const [limit, setLimit] = useState(12);

  const leagueOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      map.set(item.tournament.league.id, item.tournament.league.name);
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = items.filter((item) => {
      if (leagueFilter !== 'ALL' && item.tournament.league.id !== leagueFilter) return false;
      if (modeFilter !== 'ALL' && item.tournament.mode !== modeFilter) return false;
      if (!q) return true;
      return [
        item.tournament.name,
        item.tournament.code,
        item.tournament.league.name,
        item.summary?.placements?.champion?.name,
      ].some((val) => val?.toLowerCase().includes(q));
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'NAME') return a.tournament.name.localeCompare(b.tournament.name);
      const timeA = a.tournament.completedAt ? new Date(a.tournament.completedAt).getTime() : 0;
      const timeB = b.tournament.completedAt ? new Date(b.tournament.completedAt).getTime() : 0;
      return sortBy === 'OLDEST' ? timeA - timeB : timeB - timeA;
    });
  }, [items, search, leagueFilter, modeFilter, sortBy]);

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const [
          current,
          response,
        ] =
          await Promise.all([
            getCurrentUser(),
            authenticatedRequest<{
              success: true;
              data: {
                summaries: HistoryItem[];
              };
              error: null;
            }>(
              '/tournament-summaries',
            ),
          ]);

        if (!active) {
          return;
        }

        setUser(current);
        setItems(
          response.data
            .summaries,
        );
      } catch (err) {
        if (!active) {
          return;
        }

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load tournament history.',
        );
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    })();

    return () => {
      active = false;
    };
  }, [
    router,
  ]);

  if (error && (!user || loading)) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message={error} onRetry={() => window.location.reload()} />
      </AppShell>
    );
  }

  if (
    !user ||
    loading
  ) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen
          label="Loading Tournament History..."
          embedded
        />
      </AppShell>
    );
  }

  const visibleItems = filteredItems.slice(0, limit);

  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="space-y-4">
        <BackHeader
          backHref="/tournaments"
          backLabel="Tournaments"
          eyebrow="FC Arena Archive"
          title="Tournament History"
          subtitle="Completed competitions, champions and final tournament honours in one place."
        />

        {error ? (
          <FcPanel className="border-[var(--theme-danger)] p-4 text-sm text-[var(--theme-danger)]">
            {error}
          </FcPanel>
        ) : null}

        {items.length ===
        0 ? (
          <FcEmptyState
            title="No completed tournaments yet"
            description="Completed tournament summaries will appear here automatically."
            actionLabel="Open Tournaments"
            actionHref="/tournaments"
          />
        ) : (
          <>
            <FcFilterBar
              search={{
                value: search,
                onChange: (value) => { setSearch(value); setLimit(12); },
                placeholder: 'Search tournament, champion, or league...',
                ariaLabel: 'Search tournament history',
              }}
              selects={[
                {
                  id: 'history-league',
                  label: 'League',
                  value: leagueFilter,
                  onChange: (value) => { setLeagueFilter(value); setLimit(12); },
                  options: [{ value: 'ALL', label: 'All leagues' }, ...leagueOptions],
                },
              ]}
              sort={{
                label: 'Order',
                value: sortBy,
                onChange: (value) => setSortBy(value as 'NEWEST' | 'OLDEST' | 'NAME'),
                options: [
                  { value: 'NEWEST', label: 'Recently completed' },
                  { value: 'OLDEST', label: 'Oldest first' },
                  { value: 'NAME', label: 'Name (A-Z)' },
                ],
              }}
              chips={{
                ariaLabel: 'Filter history by competition mode',
                value: modeFilter,
                onChange: (value) => { setModeFilter(value); setLimit(12); },
                items: [
                  { value: 'ALL', label: 'All modes', count: items.length },
                  { value: 'SOLO', label: 'Solo' },
                  { value: 'DUO', label: 'Duo' },
                  { value: 'TEAM', label: 'Team' },
                ],
              }}
              hasActiveFilters={Boolean(search.trim()) || leagueFilter !== 'ALL' || modeFilter !== 'ALL' || sortBy !== 'NEWEST'}
              onReset={() => { setSearch(''); setLeagueFilter('ALL'); setModeFilter('ALL'); setSortBy('NEWEST'); setLimit(12); }}
              resultSummary={`${filteredItems.length} of ${items.length} completed tournaments`}
            />

            {filteredItems.length === 0 ? (
              <FcEmptyState title="No matching tournaments" description="Try clearing your search or league filter." />
            ) : (
              <>
                <div className="grid gap-4 xl:grid-cols-2">
                  {visibleItems.map(
              (
                item,
              ) => {
                const champion =
                  item.summary
                    ?.placements
                    ?.champion;

                const runnerUp =
                  item.summary
                    ?.placements
                    ?.runnerUp;

                const goldenBoot =
                  item.summary
                    ?.awards
                    ?.goldenBoot?.[0]
                    ?.name;

                return (
                  <Link
                    key={
                      item.tournament
                        .id
                    }
                    href={
                      `/tournaments/${item.tournament.id}/summary`
                    }
                    className="group block"
                  >
                    <FcPanel className="h-full overflow-hidden transition duration-200 group-hover:-translate-y-0.5 group-hover:border-sky-400/25">
                      <div className="fc-stadium-surface border-b border-white/[0.07] p-5">
                        <div className="relative z-10 flex items-start justify-between gap-4">
                          <FcCrest
                            name={
                              champion
                                ?.name ??
                              item.tournament
                                .name
                            }
                            imageUrl={
                              champion
                                ?.logoUrl ??
                              item.tournament
                                .logoUrl
                            }
                            size="lg"
                          />

                          <FcStatusBadge
                            label="COMPLETED"
                            tone="emerald"
                          />
                        </div>

                        <p className="relative z-10 mt-5 text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-primary)]">
                          🏆 Champion
                        </p>

                        <h2 className="relative z-10 mt-1 text-2xl font-black">
                          {
                            champion
                              ?.name ??
                            'Open summary'
                          }
                        </h2>
                      </div>

                      <div className="p-5">
                        <div className="flex flex-wrap items-start justify-between gap-4">
                          <div>
                            <p className="text-sm font-black">
                              {
                                item.tournament
                                  .name
                              }
                            </p>
                            <p className="mt-1 text-xs theme-muted">
                              {
                                item.tournament
                                  .league
                                  .name
                              } · {
                                item.tournament
                                  .code
                              }
                            </p>
                          </div>

                          <p className="text-xs theme-muted">
                            {
                              item.tournament
                                .completedAt
                                ? new Date(
                                    item.tournament.completedAt,
                                  ).toLocaleDateString()
                                : 'Completed'
                            }
                          </p>
                        </div>

                        <div className="mt-5 grid grid-cols-3 gap-2">
                          <div className="rounded-xl bg-white/[0.025] p-3">
                            <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                              Runner-Up
                            </p>
                            <p className="mt-1 truncate text-xs font-black">
                              {
                                runnerUp
                                  ?.name ??
                                '—'
                              }
                            </p>
                          </div>

                          <div className="rounded-xl bg-white/[0.025] p-3">
                            <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                              Golden Boot
                            </p>
                            <p className="mt-1 truncate text-xs font-black">
                              {
                                goldenBoot ??
                                '—'
                              }
                            </p>
                          </div>

                          <div className="rounded-xl bg-white/[0.025] p-3">
                            <p className="text-[9px] font-black uppercase tracking-wider theme-muted">
                              Goals
                            </p>
                            <p className="mt-1 truncate text-xs font-black">
                              {
                                item.summary
                                  ?.stats
                                  ?.totalGoals ??
                                '—'
                              }
                            </p>
                          </div>
                        </div>

                        <div className="mt-5 flex items-center justify-between">
                          <span className="text-xs font-black text-[var(--theme-text-secondary)]">
                            {
                              item.legacyDerived
                                ? 'Legacy tournament · recap generated on open'
                                : 'Official summary snapshot'
                            }
                          </span>
                          <span className="text-sm font-black text-sky-300">
                            View Summary →
                          </span>
                        </div>
                      </div>
                    </FcPanel>
                  </Link>
                );
              },
            )}
                </div>
                <FcShowMoreBar
                  shownCount={visibleItems.length}
                  totalCount={filteredItems.length}
                  step={12}
                  noun="tournaments"
                  onShowMore={() => setLimit((prev) => prev + 12)}
                  onShowAll={() => setLimit(filteredItems.length)}
                />
              </>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
