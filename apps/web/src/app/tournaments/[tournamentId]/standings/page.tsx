'use client';

import { QualificationLegend } from '@/components/tournaments/tournament-format-guide';
import type { TournamentFormatDescription, QualificationBand } from '@/lib/tournament-format-guide';
import { ApiError } from "@/lib/api";
import Link from 'next/link';

import {
  useParams,
  useRouter,
} from 'next/navigation';

import {
  useEffect,
  useState,
} from 'react';

import { AppShell } from '@/components/app/app-shell';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';
import { FcCrest, FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import { PremiumHero } from '@/components/fc/premium-ui';
import { CompactStandingsTable } from '@/components/tournaments/compact-standings-table';
import { StandingAdjustmentsPanel } from '@/components/tournaments/standing-adjustments-panel';


interface Standing {
  position: number;
  registrationId: string;
  entryName: string;
  entryLogoUrl: string | null;

  played: number;
  wins: number;
  draws: number;
  losses: number;

  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;

  points: number;
  form: string;
  adjustmentLabels?: string[];
  pointsAdjustment?: number;
  goalsForAdjustment?: number;
  goalsAgainstAdjustment?: number;
}


interface Statistic {
  matches: number;
  wins: number;
  draws: number;
  losses: number;

  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;

  form: string;
}



interface TournamentSummary {
  name: string;
  mode?: string;
  status: string;
  competitionFormat: string;
  formatGuide?: TournamentFormatDescription | null;
  legType: string;
}

interface GroupEntry {
  id: string;
  entryName: string | null;
  entryLogoUrl?: string | null;

  members: Array<{
    fullName: string;
    inGameName: string | null;
  }>;
}


interface TournamentGroup {
  id: string;
  name: string;
  position: number;
  entries: GroupEntry[];
}


function entryDisplayName(
  entry: GroupEntry,
) {
  if (entry.entryName) {
    return entry.entryName;
  }

  return (
    entry.members[0]?.inGameName ||
    entry.members[0]?.fullName ||
    'Tournament Entry'
  );
}


function StandingTable({
  title,
  entries,
  standings,
  eyebrow = 'Official Tournament Standings',
  bands = [],
}: {
  title: string;
  entries: GroupEntry[];
  standings: Standing[];
  eyebrow?: string;
  bands?: QualificationBand[];
}) {
  const lookup =
    new Map(
      standings.map(
        (standing) => [
          standing.registrationId,
          standing,
        ],
      ),
    );

  const rows =
    entries
      .map(
        (entry) => {
          const existing =
            lookup.get(
              entry.id,
            );

          if (existing) {
            return {
              ...existing,

              entryLogoUrl: existing.entryLogoUrl ?? entry.entryLogoUrl ?? null,

              entryName:
                existing.entryName ||
                entryDisplayName(
                  entry,
                ),
            };
          }

          return {
            position: 0,
            registrationId:
              entry.id,

            entryName:
              entryDisplayName(
                entry,
              ),

            entryLogoUrl:
              entry.entryLogoUrl ??
              null,

            played: 0,
            wins: 0,
            draws: 0,
            losses: 0,

            goalsFor: 0,
            goalsAgainst: 0,
            goalDifference: 0,

            points: 0,
            form: '',
            adjustmentLabels: [],
          };
        },
      )
      .sort(
        (a, b) => (a.position || Number.MAX_SAFE_INTEGER) - (b.position || Number.MAX_SAFE_INTEGER),
      )
      .map(
        (
          row,
          index,
        ) => ({
          ...row,
          position:
            index + 1,
        }),
      );

  return (
    <section className="premium-standings-table theme-panel overflow-hidden rounded-[26px] border border-[var(--theme-border)]">
      <div className="premium-standings-group-header flex items-center justify-between border-b border-[var(--theme-border)] px-4 py-3 sm:px-5">
        <div>
          <p className="theme-text-link text-[10px] font-black uppercase tracking-[0.18em]">
            {eyebrow}
          </p>

          <h2 className="theme-text mt-1 text-xl font-black">
            {title}
          </h2>
          <p className="theme-muted mt-2 max-w-xl text-xs leading-5">
            Official standings · sorted by points (PTS). Win 3 · Draw 1 · Loss 0. Goal difference breaks ties.
          </p>
        </div>

        <span className="theme-soft-accent theme-text-link rounded-full border border-[var(--theme-border)] px-3 py-2 text-xs font-black">
          {entries.length}{' '}
          Entries
        </span>
      </div>

      <QualificationLegend bands={bands} />
      <CompactStandingsTable label={`${title} standings`} qualificationBands={bands} rows={rows.map(row => ({
        ...row,
        logoUrl: row.entryLogoUrl,
      }))} />
      <div className="hidden overflow-x-auto sm:block" tabIndex={0} role="region" aria-label={`${title} detailed standings`}>
        <table className="w-full min-w-[650px] text-sm" aria-label={`${title} points table`}>
          <caption className="sr-only">{title} standings — rank, entry, points, played, wins, draws, losses and goal difference</caption>
          <thead className="border-b border-[var(--theme-border)] bg-[var(--theme-elevated)] text-xs uppercase text-[var(--theme-text-secondary)]">
            <tr>
              <th scope="col" className="px-3 py-3 text-left">#</th>
              <th scope="col" className="px-3 py-3 text-left">Team / Duo</th>
              <th scope="col" className="bg-sky-500/12 px-3 py-3 text-sky-700 dark:text-[#bae6fd]" title="Points: win 3, draw 1, loss 0" aria-label="Points">PTS</th>
              <th scope="col" className="px-2 py-3" title="Played">P</th>
              <th scope="col" className="px-2 py-3" title="Won">W</th>
              <th scope="col" className="px-2 py-3" title="Drawn">D</th>
              <th scope="col" className="px-2 py-3" title="Lost">L</th>
              <th scope="col" className="px-3 py-3" title="Goal difference = goals for minus goals against" aria-label="Goal difference">GD</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const band = bands.find(item => row.position >= item.from && row.position <= item.to);
              return (
                <tr key={row.registrationId} className="border-b border-[var(--theme-border)] text-center transition hover:bg-[var(--theme-elevated)] last:border-0">
                  <td className="px-3 py-3 text-left">
                    <span title={band?.label} data-qualification={band?.tone}
                      className={`inline-grid h-8 w-8 place-items-center rounded-xl font-black ${band ? 'fc-qualification-rank' : 'bg-[var(--theme-elevated)] text-[var(--theme-text-secondary)]'}`}>
                      {row.position}
                    </span>
                  </td>
                  <th scope="row" className="px-3 py-3 text-left font-black">
                    <span className="flex min-w-[150px] items-center gap-2">
                      <FcCrest name={row.entryName} imageUrl={row.entryLogoUrl ?? undefined} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate" title={row.entryName}>{row.entryName}</span>
                        {row.adjustmentLabels && row.adjustmentLabels.length > 0 ? (
                          <span className="mt-0.5 inline-flex flex-wrap gap-1">
                            {row.adjustmentLabels.map(label => (
                              <span key={label} className="rounded bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold leading-none text-sky-700 dark:text-[#7dd3fc]">
                                {label}
                              </span>
                            ))}
                          </span>
                        ) : null}
                      </span>
                    </span>
                  </th>
                  <td className="bg-sky-500/10 px-3 py-3 text-xl font-black tabular-nums text-sky-700 dark:text-[#bae6fd]" aria-label={`${row.points} points`}>
                    {row.points}
                  </td>
                  <td className="px-2 py-3 tabular-nums">{row.played}</td>
                  <td className="px-2 py-3 tabular-nums">{row.wins}</td>
                  <td className="px-2 py-3 tabular-nums">{row.draws}</td>
                  <td className="px-2 py-3 tabular-nums">{row.losses}</td>
                  <td className="px-3 py-3 font-semibold tabular-nums">{row.goalDifference > 0 ? '+' : ''}{row.goalDifference}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}


export default function StandingsPage() {
  const params =
    useParams<{
      tournamentId: string;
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
    tournament,
    setTournament,
  ] =
    useState<TournamentSummary>({
      name: '',
      status: '',
      competitionFormat:
        'LEAGUE_ROUND_ROBIN',
      legType:
        'SINGLE_LEG',
    });

  const [
    standings,
    setStandings,
  ] =
    useState<Standing[]>(
      [],
    );

  const [
    groups,
    setGroups,
  ] =
    useState<TournamentGroup[]>(
      [],
    );

  const [
    statistic,
    setStatistic,
  ] =
    useState<Statistic | null>(
      null,
    );

  const [
    loading,
    setLoading,
  ] =
    useState(true);


  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    async function load() {
      try {
        const current =
          await getCurrentUser();

        setUser(
          current,
        );

        const [
          table,
          groupData,
          stats,
        ] =
          await Promise.all([
            authenticatedRequest<{
              success: true;

              data: {
                tournament:
                  TournamentSummary;

                standings:
                  Standing[];
              };

              error: null;
            }>(
              `/tournaments/${params.tournamentId}/standings`,
            ),

            authenticatedRequest<{
              success: true;

              data: {
                groups:
                  TournamentGroup[];
              };

              error: null;
            }>(
              `/tournaments/${params.tournamentId}/groups`,
            ),

            authenticatedRequest<{
              success: true;

              data: {
                statistic:
                  Statistic | null;
              };

              error: null;
            }>(
              `/tournaments/${params.tournamentId}/my-statistics`,
            ),
          ]);

        setTournament(
          table.data
            .tournament,
        );

        setStandings(
          table.data
            .standings,
        );

        setGroups(
          groupData.data
            .groups,
        );

        setStatistic(
          stats.data
            .statistic,
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) router.replace("/login");
        else setLoadError("Unable to load standings. Please retry.");
      } finally {
        setLoading(
          false,
        );
      }
    }

    void load();
  }, [
    params.tournamentId,
    router,
    reloadKey,
  ]);


  if(loadError) return <AppShell><FcErrorState message={loadError} onRetry={() => window.location.reload()} /></AppShell>;
  if (
    !user ||
    loading
  ) {
    return (
      <FcLoadingScreen label="Loading Standings..." />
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
      <div className="premium-page">
        <Link
          href={`/tournaments/${params.tournamentId}`}
          scroll
          className="theme-text-link min-h-11 text-sm font-semibold"
        >
          ← Back to
          Tournament
        </Link>

        <PremiumHero variant="editorial" eyebrow={tournament.name} title="Standings" description="Official competition standings and your own match statistics, updated from confirmed results." />

        {groups.length > 0 && tournament.formatGuide?.qualification.source === 'OVERALL_STANDINGS' && standings.length > 0 ? (
          <StandingTable title="Overall qualification table" eyebrow="Official Tournament Standings" bands={tournament.formatGuide.qualification.bands}
            entries={standings.map(row => ({ id: row.registrationId, entryName: row.entryName, entryLogoUrl: row.entryLogoUrl, members: [] }))} standings={standings} />
        ) : null}
        {groups.length > 0 ? (
          <div className="space-y-6">
            {[...groups]
              .sort(
                (
                  a,
                  b,
                ) =>
                  a.position -
                  b.position,
              )
              .map(
                (
                  group,
                ) => (
                  <StandingTable
                    key={
                      group.id
                    }
                    bands={tournament.formatGuide?.qualification.source === 'GROUP_QUALIFIERS' ? tournament.formatGuide.qualification.bands : []}
                    title={
                      group.name
                    }
                    entries={
                      group.entries
                    }
                    standings={
                      standings
                    }
                  />
                ),
              )}
          </div>
        ) : standings.length > 0 ? (
          <StandingTable
            title="Overall Standings"
            bands={tournament.formatGuide?.qualification.source === 'OVERALL_STANDINGS' ? tournament.formatGuide.qualification.bands : []}
            eyebrow="Official Tournament Standings"
            entries={
              standings.map(
                (standing) => ({
                  id:
                    standing.registrationId,
                  entryName:
                    standing.entryName,
                  entryLogoUrl:
                    standing.entryLogoUrl,
                  members: [],
                }),
              )
            }
            standings={
              standings
            }
          />
        ) : (
          <section className="theme-panel rounded-[24px] border border-dashed border-[var(--theme-border)] p-10 text-center">
            <p className="theme-text font-black">
              Standings will appear after confirmed results.
            </p>

            <p className="theme-muted mt-2 text-sm">
              Play and confirm tournament fixtures to populate the overall table.
            </p>
          </section>
        )}

        <StandingAdjustmentsPanel
          tournamentId={params.tournamentId}
          entries={
            [...new Map(
              [
                ...standings.map(row => [row.registrationId, { registrationId: row.registrationId, entryName: row.entryName }] as const),
                ...groups.flatMap(group => group.entries.map(entry => [entry.id, { registrationId: entry.id, entryName: entryDisplayName(entry) }] as const)),
              ],
            ).values()]
          }
          onChanged={() => setReloadKey(value => value + 1)}
        />

        {/** Personal metrics are secondary to the official points table. */}
        {statistic ? (
          <details className="theme-panel rounded-2xl border border-[var(--theme-border)] p-4" aria-label="Optional personal player statistics">
            <summary className="theme-text cursor-pointer text-sm font-bold">My Player Statistics (optional) — show details</summary>
          <section aria-labelledby="my-player-stats-heading" className="mt-4 space-y-3">
            <div className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-5 py-4">
              <p className="theme-text-link text-xs font-black uppercase tracking-[0.16em]">Player Performance</p>
              <h2 id="my-player-stats-heading" className="theme-text mt-1 text-xl font-black">My Player Statistics</h2>
              <p className="theme-secondary-text mt-2 max-w-3xl text-sm leading-6">
                {tournament.mode === 'DUO' || tournament.mode === 'TEAM'
                  ? 'These are your individual match statistics. Team totals in the official standings above may differ from your personal wins, losses, goals, and GD, and team standings penalties never change your personal performance.'
                  : 'These are your personal match statistics. Admin standings penalties affect only the official table above.'}
              </p>
            </div>
            <div className="premium-metrics premium-standing-metrics" aria-label="Your personal competition statistics">
            <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
              <p className="theme-muted text-xs font-medium">
                Matches
              </p>

              <p className="theme-text mt-2 text-3xl font-black tabular-nums">
                {
                  statistic.matches
                }
              </p>
            </article>

            <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
              <p className="theme-muted text-xs font-medium">
                Wins
              </p>

              <p className="theme-text mt-2 text-3xl font-black tabular-nums">
                {
                  statistic.wins
                }
              </p>
            </article>

            <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
              <p className="theme-muted text-xs font-medium">
                Goal Difference
              </p>

              <p className="theme-text mt-2 text-3xl font-black tabular-nums">
                {statistic.goalDifference >
                0
                  ? '+'
                  : ''}

                {
                  statistic.goalDifference
                }
              </p>
            </article>

            <article className="theme-panel rounded-2xl border border-[var(--theme-border)] p-5">
              <p className="theme-muted text-xs font-medium">
                Form
              </p>

              <p className="theme-text mt-2 text-xl font-black">
                {statistic.form ||
                  '—'}
              </p>
            </article>
            </div>
          </section>
          </details>
        ) : null}



      </div>
    </AppShell>
  );
}
