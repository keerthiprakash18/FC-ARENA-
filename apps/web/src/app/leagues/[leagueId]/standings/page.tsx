'use client';

import Link from 'next/link';
import {
  useParams,
  useRouter,
} from 'next/navigation';
import {
  useEffect,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  BackHeader,
} from '@/components/app/back-header';

import {
  competitionLabel,
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  LeagueNavigation,
} from '@/components/leagues/league-navigation';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';
import { ApiError } from '@/lib/api';


interface LeagueHome {
  id: string;
  name: string;
}


interface Tournament {
  id: string;
  name: string;
  code: string;
  status: string;
  format: string;
  competitionFormat?: string;
  approvedEntries: number;
}


export default function LeagueStandingsPage() {
  const {
    leagueId,
  } =
    useParams<{
      leagueId:
        string;
    }>();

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
    league,
    setLeague,
  ] =
    useState<LeagueHome | null>(
      null,
    );

  const [
    tournaments,
    setTournaments,
  ] =
    useState<Tournament[]>(
      [],
    );

  const [loadError, setLoadError] = useState('');
  const [retryKey, setRetryKey] = useState(0);


  useEffect(() => {
    setLoadError('');
    void (async () => {
      try {
        const [
          current,
          leagueResponse,
          tournamentResponse,
        ] =
          await Promise.all([
            getCurrentUser(),

            authenticatedRequest<any>(
              `/leagues/${leagueId}`,
            ),

            authenticatedRequest<any>(
              `/leagues/${leagueId}/tournaments`,
            ),
          ]);

        setUser(
          current,
        );

        setLeague(
          leagueResponse
            .data
            .league,
        );

        setTournaments(
          tournamentResponse
            .data
            .tournaments,
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) {
          router.replace('/login');
          return;
        }
        setLoadError(
          err instanceof Error
            ? err.message
            : 'Unable to load league standings.',
        );
      }
    })();
  }, [
    leagueId,
    router,
    retryKey,
  ]);


  if (loadError) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState
          message={loadError}
          onRetry={() => setRetryKey((k) => k + 1)}
        />
      </AppShell>
    );
  }

  if (
    !user ||
    !league
  ) {
    return (
      <FcLoadingScreen
        label="Loading Standings..."
      />
    );
  }


  return (
    <AppShell
      playerName={
        user.player
          ?.identity
          ?.inGameName
      }
    >
      <div className="space-y-6">
        <BackHeader
          backHref={
            `/leagues/${leagueId}`
          }
          backLabel="League Overview"
          eyebrow={
            league.name
          }
          title="Standings"
          subtitle="FC ARENA standings are calculated per Tournament, so choose a competition to open its live table."
        />

        <LeagueNavigation
          leagueId={
            leagueId
          }
        />


        {tournaments.length ===
        0 ? (
          <FcEmptyState
            title="No Tournament standings yet"
            description="Create or join a Tournament in this League before standings can be calculated."
            actionLabel="Open Tournaments"
            actionHref={
              `/leagues/${leagueId}/tournaments`
            }
          />
        ) : (
          <section className="grid gap-4 lg:grid-cols-2">
            {tournaments.map(
              (
                tournament,
              ) => (
                <Link
                  key={
                    tournament.id
                  }
                  href={
                    `/tournaments/${tournament.id}/standings`
                  }
                  className="group theme-panel rounded-[22px] border border-[var(--theme-border)] p-5 transition hover:-translate-y-0.5 hover:border-sky-500/45 dark:bg-[#081320] dark:hover:border-[#38bdf8]/45"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="font-mono text-[10px] font-bold text-sky-700 dark:text-[#7dd3fc]">
                        {
                          tournament.code
                        }
                      </p>

                      <h2 className="mt-2 text-xl font-black">
                        {
                          tournament.name
                        }
                      </h2>

                      <p className="mt-2 text-xs theme-muted">
                        {
                          competitionLabel(
                            tournament.competitionFormat ||
                            tournament.format,
                          )
                        }
                        {' · '}
                        {
                          tournament.approvedEntries
                        }{' '}
                        entries
                      </p>
                    </div>

                    <FcStatusBadge
                      label={
                        tournament.status
                      }
                      tone={
                        tournament.status ===
                        'COMPLETED'
                          ? 'emerald'
                          : 'cyan'
                      }
                    />
                  </div>

                  <span className="mt-5 inline-flex text-sm font-black text-sky-700 dark:text-[#7dd3fc]">
                    Open Standings →
                  </span>
                </Link>
              ),
            )}
          </section>
        )}


        <FcPanel className="p-5">
          <p className="text-sm leading-6 text-[var(--theme-text-secondary)]">
            Standings stay Tournament-specific. For combined player performance across this League’s verified Tournament results, open the League Leaderboard.
          </p>

          <Link
            href={
              `/leaderboards?league=${leagueId}`
            }
            className="theme-text-link mt-3 inline-flex text-sm font-semibold"
          >
            Open League Leaderboard →
          </Link>
        </FcPanel>
      </div>
    </AppShell>
  );
}
