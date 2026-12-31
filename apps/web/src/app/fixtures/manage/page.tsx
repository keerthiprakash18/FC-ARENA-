'use client';

import Link from 'next/link';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';

import {
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  BackHeader,
} from '@/components/app/back-header';

import {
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
  code: string;
  status: string;
  fixturesGeneratedAt?: string | null;
}


interface ManagedTournament
  extends Tournament {
  leagueName: string;
}


export default function FixtureManagementPage() {
  const [
    user,
    setUser,
  ] =
    useState<CurrentUser | null>(
      null,
    );

  const [
    tournaments,
    setTournaments,
  ] =
    useState<ManagedTournament[]>(
      [],
    );


  const initialLoad = useRecoverableLoad(async signal => {
    const [current, response] = await Promise.all([
      getCurrentUser({ signal }), authenticatedRequest<{ data: { leagues: Membership[] } }>('/leagues/my', { signal }),
    ]);
    const groups = await Promise.all(response.data.leagues.filter(item => Boolean(item.adminRole)).map(async membership => {
      const tournaments = await authenticatedRequest<{ data: { tournaments: Tournament[] } }>(`/leagues/${membership.league.id}/tournaments`, { signal });
      return tournaments.data.tournaments.map(tournament => ({ ...tournament, leagueName: membership.league.name }));
    }));
    if (!signal.aborted) { setUser(current); setTournaments(groups.flat()); }
  });
  if (initialLoad.error) return <AppShell currentUser={user ?? undefined}><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;

  if (!user) {
    return (
      <FcLoadingScreen
        label="Loading Fixture Management..."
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
          backHref="/fixtures"
          backLabel="Fixtures"
          eyebrow="Admin Workflow"
          title="Fixture Management"
          subtitle="Open the existing Tournament fixture and match tools without cluttering the normal player Match Center."
          action={
            <Link
              href="/fixtures/generate"
              className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
            >
              Create Fixtures
            </Link>
          }
        />


        {tournaments.length ===
        0 ? (
          <FcEmptyState
            title="No admin Tournaments"
            description="You need League admin access and a Tournament before fixture management is available."
            actionLabel="Open Tournaments"
            actionHref="/tournaments"
          />
        ) : (
          <section className="grid gap-4 lg:grid-cols-2">
            {tournaments.map(
              (
                tournament,
              ) => (
                <FcPanel
                  key={
                    tournament.id
                  }
                  className="p-5"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-[0.16em] text-sky-400">
                        {
                          tournament.leagueName
                        }
                      </p>

                      <h2 className="mt-2 text-xl font-black">
                        {
                          tournament.name
                        }
                      </h2>

                      <p className="mt-1 font-mono text-[10px] theme-muted">
                        {
                          tournament.code
                        }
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
                          : tournament.status ===
                              'DRAFT'
                            ? 'amber'
                            : 'cyan'
                      }
                    />
                  </div>


                  <div className="mt-5 flex flex-wrap gap-2">
                    <Link
                      href={
                        `/tournaments/${tournament.id}/fixtures`
                      }
                      className="theme-primary-button inline-flex min-h-11 items-center rounded-xl px-4 py-3 text-sm font-black"
                    >
                      Manage Schedule
                    </Link>

                    <Link
                      href={
                        `/tournaments/${tournament.id}/settings`
                      }
                      className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 py-3 text-sm font-black"
                    >
                      Tournament Settings
                    </Link>

                    {tournament.status ===
                    'DRAFT' ? (
                      <Link
                        href={
                          `/fixtures/generate`
                        }
                        className="inline-flex min-h-11 items-center rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-sm font-black text-emerald-700 dark:border-emerald-400/25 dark:text-emerald-300"
                      >
                        Fixture Generator
                      </Link>
                    ) : null}
                  </div>
                </FcPanel>
              ),
            )}
          </section>
        )}
      </div>
    </AppShell>
  );
}
