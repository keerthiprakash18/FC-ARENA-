'use client';

import Link from 'next/link';
import { useCallback, useEffect, useMemo, useState } from 'react';

import { AdminNavigation } from '@/components/admin/admin-navigation';
import { FcFilterBar, FcShowMoreBar } from '@/components/fc/fc-filter-bar';
import {
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import { SecondaryFeaturePage } from '@/components/fc/secondary-feature-page';
import { authenticatedRequest } from '@/lib/auth-client';

interface Membership {
  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;

  league: {
    id: string;
    name: string;
  };
}

interface Tournament {
  id: string;
  name: string;
}

interface Entry {
  id: string;
  entryName: string | null;
  entryLogoUrl: string | null;
  status: string;
}

interface TeamItem
  extends Entry {
  tournamentId: string;
  tournamentName: string;
  leagueName: string;
}

export default function AdminTeamsPage() {
  const [
    teams,
    setTeams,
  ] =
    useState<TeamItem[]>(
      [],
    );
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [limit, setLimit] = useState(24);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const visibleTeams = useMemo(() => {
    const q = search.trim().toLowerCase();
    return teams.filter((team) => {
      if (statusFilter !== 'ALL' && team.status !== statusFilter) return false;
      if (!q) return true;
      return [team.entryName, team.tournamentName, team.leagueName].some((v) => v?.toLowerCase().includes(q));
    });
  }, [teams, search, statusFilter]);

  const loadTeams = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const leagues =
        await authenticatedRequest<any>(
          '/leagues/my',
        );

      const adminLeagues:
        Membership[] =
        leagues.data.leagues.filter(
          (
            membership:
              Membership,
          ) =>
            Boolean(
              membership.adminRole,
            ),
        );

      const all =
        await Promise.all(
          adminLeagues.map(
            async (
              membership,
            ) => {
              const tournamentResponse =
                await authenticatedRequest<any>(
                  `/leagues/${membership.league.id}/tournaments`,
                );

              const tournaments:
                Tournament[] =
                tournamentResponse
                  .data
                  .tournaments;

              const groups =
                await Promise.all(
                  tournaments.map(
                    async (
                      tournament,
                    ) => {
                      try {
                        const response =
                          await authenticatedRequest<any>(
                            `/tournaments/${tournament.id}/entries`,
                          );

                        return (
                          response
                            .data
                            .entries as Entry[]
                        ).map(
                          (
                            entry,
                          ) => ({
                            ...entry,
                            tournamentId:
                              tournament.id,
                            tournamentName:
                              tournament.name,
                            leagueName:
                              membership
                                .league
                                .name,
                          }),
                        );
                      } catch {
                        return [];
                      }
                    },
                  ),
                );

              return groups.flat();
            },
          ),
        );

      setTeams(
        all.flat(),
      );
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Unable to load tournament teams.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTeams();
  }, [loadTeams]);

  return (
    <SecondaryFeaturePage
      eyebrow="Admin"
      title="Team Management"
      subtitle="Tournament teams are managed in their Tournament context to preserve existing team and fixture logic."
    >
      <AdminNavigation />

      {error ? (
        <FcErrorState message={error} onRetry={() => void loadTeams()} busy={loading} />
      ) : loading ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          Loading tournament teams...
        </FcPanel>
      ) : teams.length === 0 ? (
        <FcEmptyState
          title="No Tournament teams"
          description="Teams are stored as Tournament entries in the current backend."
          actionLabel="Open Tournaments"
          actionHref="/tournaments"
        />
      ) : (
        <div className="space-y-4">
          <FcFilterBar
            search={{
              value: search,
              onChange: (value) => { setSearch(value); setLimit(24); },
              placeholder: 'Search team, tournament or league...',
              ariaLabel: 'Search tournament teams',
            }}
            chips={{
              ariaLabel: 'Filter teams by approval status',
              value: statusFilter,
              onChange: (value) => { setStatusFilter(value); setLimit(24); },
              items: [
                { value: 'ALL', label: 'All', count: teams.length },
                { value: 'APPROVED', label: 'Approved', count: teams.filter((t) => t.status === 'APPROVED').length },
                { value: 'PENDING', label: 'Pending', count: teams.filter((t) => t.status === 'PENDING').length },
              ],
            }}
            hasActiveFilters={Boolean(search.trim()) || statusFilter !== 'ALL'}
            onReset={() => { setSearch(''); setStatusFilter('ALL'); setLimit(24); }}
            resultSummary={`${visibleTeams.length} of ${teams.length} entries`}
          />
          {visibleTeams.length === 0 ? (
            <FcEmptyState title="No matching entries" description="Try another team name or clear your status filter." />
          ) : (
            <>
              <section className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {visibleTeams.slice(0, limit).map(
            (
              team,
            ) => (
              <FcPanel
                key={
                  team.id
                }
                className="p-5"
              >
                <div className="flex items-center gap-4">
                  <FcCrest
                    name={
                      team.entryName ||
                      'FC Team'
                    }
                    imageUrl={
                      team.entryLogoUrl
                    }
                  />

                  <div className="min-w-0 flex-1">
                    <h2 className="truncate font-black">
                      {team.entryName ||
                        'Unnamed Entry'}
                    </h2>

                    <p className="mt-1 truncate text-xs theme-muted">
                      {
                        team.tournamentName
                      }
                      {' · '}
                      {
                        team.leagueName
                      }
                    </p>
                  </div>

                  <FcStatusBadge
                    label={
                      team.status
                    }
                    tone={
                      team.status ===
                      'APPROVED'
                        ? 'emerald'
                        : 'amber'
                    }
                  />
                </div>

                <Link
                  href={
                    `/tournaments/${team.tournamentId}/teams`
                  }
                  className="mt-4 inline-flex text-sm font-black text-[var(--theme-primary)]"
                >
                  Manage in Tournament →
                </Link>
              </FcPanel>
            ),
                )}
              </section>
              <FcShowMoreBar
                shownCount={Math.min(limit, visibleTeams.length)}
                totalCount={visibleTeams.length}
                step={24}
                noun="teams"
                onShowMore={() => setLimit((prev) => prev + 24)}
                onShowAll={() => setLimit(visibleTeams.length)}
              />
            </>
          )}
        </div>
      )}
    </SecondaryFeaturePage>
  );
}
