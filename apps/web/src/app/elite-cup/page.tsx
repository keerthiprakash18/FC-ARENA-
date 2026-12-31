'use client';
import { TournamentRegistrationSummary, type RegistrationSummaryData } from '@/components/tournaments/registration-summary';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';

import { AppShell } from '@/components/app/app-shell';
import { EliteCupFormatCard } from '@/components/elite-cup/elite-cup-format-card';
import {
  competitionLabel,
  FcActionRow,
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPageHeader,
  FcPanel,
  FcSectionHeading,
  FcStatCard,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';
import {
  getEliteCupRecommendedFormat,
  getEliteCupFormatDefinition,
  savedEliteCupFormatMatchesRecommendation,
} from '@/lib/elite-cup-format';

interface Membership {
  membershipType: 'PRIMARY' | 'SECONDARY';
  league: {
    id: string;
    name: string;
    code: string;
  };
}

interface EliteCupTournament extends RegistrationSummaryData {
  id: string;
  name: string;
  code: string;
  logoUrl?: string | null;
  description?: string | null;
  format?: string | null;
  competitionFormat?: string | null;
  status: string;
  maxEntries: number;
  approvedEntries: number;
  startAt: string | null;
  league?: {
    id: string;
    name: string;
    code: string;
  };
}

const tournamentDestinations = [
  ['Fixtures', 'Review the official match schedule.', 'fixtures', 'fixtures', 'cyan'],
  ['Standings', 'Follow confirmed results and table position.', 'chart', 'standings', 'emerald'],
  ['Rankings', 'Open tournament player rankings.', 'trophy', 'rankings', 'cyan'],
  ['Stats', 'Explore tournament performance data.', 'activity', 'stats', 'cyan'],
  ['Playoffs', 'Open the qualification and bracket view.', 'bracket', 'playoffs', 'cyan'],
  ['Registration', 'Review tournament registration details.', 'clipboard', 'registration', 'slate'],
  ['Summary', 'Open the official tournament recap.', 'trophy', 'summary', 'emerald'],
] as const;

function statusTone(status: string) {
  if (status === 'COMPLETED') return 'emerald' as const;
  if (status === 'CANCELLED') return 'red' as const;
  if (status === 'DRAFT') return 'slate' as const;
  return 'cyan' as const;
}

export default function EliteCupHubPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tournaments, setTournaments] = useState<EliteCupTournament[]>([]);
  const [loading, setLoading] = useState(true);

  const initialLoad = useRecoverableLoad(async signal => {
      try {
        const [currentUser, membershipResponse] = await Promise.all([
          getCurrentUser({ signal }),
          authenticatedRequest<{ data: { leagues: Membership[] } }>('/leagues/my', { signal }),
        ]);

        const leagueTournaments = await Promise.all(
          membershipResponse.data.leagues.map(async (membership) => {
            const response = await authenticatedRequest<{
              data: { tournaments: EliteCupTournament[] };
            }>(`/leagues/${membership.league.id}/tournaments`, { signal });

            return response.data.tournaments.map((tournament) => ({
              ...tournament,
              league: tournament.league ?? membership.league,
            }));
          }),
        );

        const uniqueTournaments = new Map<string, EliteCupTournament>();

        for (const tournament of leagueTournaments.flat()) {
          if (tournament.competitionFormat === 'ELITE_CUP') {
            uniqueTournaments.set(tournament.id, tournament);
          }
        }

        if (signal.aborted) return;
        setUser(currentUser);
        setTournaments(Array.from(uniqueTournaments.values()));
      } finally {
        if (!signal.aborted) setLoading(false);
      }
  });

  const approvedTeams = useMemo(
    () => tournaments.reduce((total, tournament) => total + (tournament.approvedEntries || 0), 0),
    [tournaments],
  );

  const recommendedFormat = getEliteCupRecommendedFormat(approvedTeams);
  const recommendation = getEliteCupFormatDefinition(recommendedFormat);

  if (initialLoad.error) return <AppShell><FcErrorState message={initialLoad.error} onRetry={initialLoad.retry} /></AppShell>;
  if (loading || !user) {
    return <AppShell><FcLoadingScreen label="Loading Elite Cup..." embedded /></AppShell>;
  }

  return (
    <AppShell playerName={user.player?.identity?.inGameName}>
      <div className="space-y-7">
        <FcPageHeader
          eyebrow="FC ARENA competition hub"
          title="Elite Cup"
          subtitle="A focused presentation layer for Elite Cup tournaments, live team counts and the current competition-shape recommendation."
          action={
            <Link
              href="/tournaments"
              className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold"
            >
              All Tournaments →
            </Link>
          }
        />

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Elite Cup overview">
          <FcStatCard label="Approved teams" value={approvedTeams} detail="Across the visible Elite Cup field" />
          <FcStatCard label="Elite Cups" value={tournaments.length} detail="Tournaments tagged ELITE_CUP" tone="cyan" />
          <FcStatCard label="Recommended format" value={recommendation.shortLabel} detail="Based on approved team count" tone="slate" />
          <FcStatCard label="Format threshold" value={8} detail="Teams before round robin is preferred" tone="emerald" />
        </section>

        <EliteCupFormatCard approvedTeams={approvedTeams} />

        <section>
          <FcSectionHeading
            eyebrow="Saved competitions"
            title="Elite Cup tournaments"
            action={
              <span className="text-xs font-black theme-muted">
                {tournaments.length} tournament{tournaments.length === 1 ? '' : 's'}
              </span>
            }
          />

          {tournaments.length === 0 ? (
            <div className="mt-4">
              <FcEmptyState
                title="No Elite Cup tournaments yet"
                description="Tournaments tagged with competitionFormat = ELITE_CUP will appear here while the existing tournament wizard remains the source of truth."
                actionLabel="Open Tournaments"
                actionHref="/tournaments"
              />
            </div>
          ) : (
            <div className="mt-4 grid gap-4 xl:grid-cols-2">
              {tournaments.map((tournament) => (
                <FcPanel key={tournament.id} className="overflow-hidden">
                  <div
                    className="border-b border-[#38bdf8]/25 bg-[#050c14] p-5 text-[#f1f5f9] sm:p-6"
                    style={{ backgroundImage: 'radial-gradient(ellipse at 92% 0%, rgba(56, 189, 248, 0.2), transparent 58%)' }}
                  >
                    <div className="flex items-start justify-between gap-4">
                      <div className="flex min-w-0 items-center gap-4">
                        <FcCrest name={tournament.name} imageUrl={tournament.logoUrl} size="lg" />
                        <div className="min-w-0">
                          <p className="font-mono text-[11px] font-semibold text-[#7dd3fc]">{tournament.code}</p>
                          <h3 className="mt-1 truncate text-xl font-black text-[#f1f5f9]">{tournament.name}</h3>
                          <p className="mt-1 truncate text-xs text-[#94a3b8]">{tournament.league?.name ?? 'League tournament'}</p>
                        </div>
                      </div>
                      <FcStatusBadge label={tournament.status} tone={statusTone(tournament.status)} />
                    </div>
                  </div>

                  <div className="p-5 sm:p-6">
                    <div className="grid grid-cols-3 gap-2">
                      <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                        <p className="text-[11px] font-bold uppercase tracking-wider theme-muted">Approved</p>
                        <p className="mt-1 text-lg font-black tabular-nums theme-text">{tournament.approvedEntries}</p>
                      </div>
                      <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                        <p className="text-[11px] font-bold uppercase tracking-wider theme-muted">Saved format</p>
                        <p className="mt-1 truncate text-xs font-black theme-text">{tournament.competitionFormat ? competitionLabel(tournament.competitionFormat) : 'Not set'}</p>
                      </div>
                      <div className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
                        <p className="text-[11px] font-bold uppercase tracking-wider theme-muted">Start</p>
                        <p className="mt-1 text-xs font-black theme-text">{tournament.startAt ? new Date(tournament.startAt).toLocaleDateString() : 'TBD'}</p>
                      </div>
                    </div>

                    {tournament.competitionFormat &&
                    !savedEliteCupFormatMatchesRecommendation(
                      tournament.competitionFormat,
                      tournament.approvedEntries,
                    ) ? (
                      <p className="mt-4 rounded-xl border border-sky-400/30 bg-[var(--theme-primary-soft)] p-3 text-xs leading-5 text-[var(--theme-primary)]" role="status">
                        Saved format differs from the current recommendation for {tournament.approvedEntries} approved teams.
                      </p>
                    ) : null}

                    <div className="mt-4 flex flex-wrap gap-2">
                      <Link href={`/elite-cup/${tournament.id}`} className="theme-primary-button inline-flex min-h-10 items-center rounded-xl px-4 py-2 text-sm font-bold">
                        Open Elite Cup
                      </Link>
                      <Link href={`/tournaments/${tournament.id}`} className="theme-secondary-button inline-flex min-h-10 items-center rounded-xl border px-4 py-2 text-sm font-semibold">
                        Tournament Overview
                      </Link>
                    </div>

                    <div className="mt-4"><TournamentRegistrationSummary tournament={tournament} /></div>
                    <div className="mt-5 grid gap-2 sm:grid-cols-2">
                      {tournamentDestinations.map(([label, description, icon, suffix, tone]) => (
                        <FcActionRow
                          key={label}
                          href={`/tournaments/${tournament.id}/${suffix}`}
                          icon={icon}
                          title={label}
                          description={description}
                          tone={tone}
                        />
                      ))}
                    </div>
                  </div>
                </FcPanel>
              ))}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
