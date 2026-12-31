'use client';
import { PremiumHero } from '@/components/fc/premium-ui';
import { FcFilterBar, FcShowMoreBar } from '@/components/fc/fc-filter-bar';
import { FcCrest, competitionLabel, FcEmptyState, FcErrorState, FcLoadingScreen, FcPanel } from '@/components/fc/fc-ui';
import { CompactStandingsTable } from '@/components/tournaments/compact-standings-table';

import Link from 'next/link';
import {
  useParams,
} from 'next/navigation';
import {
  useEffect,
  useState,
} from 'react';

import {
  AppShell,
} from '@/components/app/app-shell';

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';

interface PlayerRanking {
  position: number;
  userId: string;
  fullName: string;
  playerCode: string | null;
  inGameName: string | null;
  profileImageUrl?: string | null;

  matches: number;
  wins: number;
  draws: number;
  losses: number;

  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;

  winRate: number;
  performancePoints: number;
  form: string;
}

interface TeamRanking {
  position: number;
  registrationId: string;
  entryName: string;
  logoUrl?: string | null;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: string;
}

interface RankingsResponse {
  tournament: {
    id: string;
    leagueId: string;
    name: string;
    code: string;
    mode: string;
    format: string;
    status: string;
  };

  myPosition:
    number | null;

  categories: {
    bestPlayers:
      PlayerRanking[];

    mostWins:
      PlayerRanking[];

    highestWinRate:
      PlayerRanking[];

    bestGoalDifference:
      PlayerRanking[];

    topGoals: {
      available:
        boolean;

      reason:
        string | null;

      entries:
        PlayerRanking[];
    };

    topAssists: {
      available:
        boolean;

      reason:
        string;

      entries:
        PlayerRanking[];
    };

    bestTeams: {
      available:
        boolean;

      reason:
        string | null;

      entries:
        TeamRanking[];
    };
  };
}

type RankingTab =
  | 'BEST_PLAYERS'
  | 'MOST_WINS'
  | 'WIN_RATE'
  | 'GOALS'
  | 'GOAL_DIFFERENCE'
  | 'TEAMS';

function playerName(
  player: PlayerRanking,
) {
  return (
    player.inGameName ||
    player.fullName
  );
}

function rankingMetric(tab: RankingTab, player: PlayerRanking) {
  switch (tab) {
    case 'GOALS': return [player.goalsFor, 'goals'];
    case 'MOST_WINS': return [player.wins, 'wins'];
    case 'WIN_RATE': return [`${player.winRate}%`, 'win rate'];
    case 'GOAL_DIFFERENCE': return [player.goalDifference > 0 ? `+${player.goalDifference}` : player.goalDifference, 'goal difference'];
    default: return [player.performancePoints, 'points'];
  }
}

export default function RankingsPage() {
  const params =
    useParams<{
      tournamentId: string;
    }>();

  const [user, setUser] =
    useState<CurrentUser | null>(
      null,
    );

  const [data, setData] =
    useState<RankingsResponse | null>(
      null,
    );

  const [tab, setTab] =
    useState<RankingTab>(
      'BEST_PLAYERS',
    );

  const [error, setError] =
    useState('');
  const [search, setSearch] = useState('');
  const [rowLimit, setRowLimit] = useState(25);

  useEffect(() => {
    async function load() {
      try {
        const current =
          await getCurrentUser();

        setUser(current);

        const response =
          await authenticatedRequest<{
            success: true;

            data:
              RankingsResponse;

            error: null;
          }>(
            `/tournaments/${params.tournamentId}/rankings`,
          );

        setData(
          response.data,
        );
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load rankings.',
        );
      }
    }

    void load();
  }, [
    params.tournamentId,
  ]);

  if (
    !user ||
    !data
  ) {
    return (
      <AppShell currentUser={user ?? undefined}>
        {error ? <FcErrorState message={error} onRetry={() => window.location.reload()} /> : <FcLoadingScreen label="Loading Rankings..." embedded />}
      </AppShell>
    );
  }

  const categories =
    data.categories;

  let playerRows:
    PlayerRanking[] = [];

  if (
    tab === 'BEST_PLAYERS'
  ) {
    playerRows =
      categories.bestPlayers;
  }

  if (
    tab === 'MOST_WINS'
  ) {
    playerRows =
      categories.mostWins;
  }

  if (
    tab === 'WIN_RATE'
  ) {
    playerRows =
      categories.highestWinRate;
  }

  if (
    tab ===
    'GOAL_DIFFERENCE'
  ) {
    playerRows =
      categories.bestGoalDifference;
  }

  if (
    tab === 'GOALS'
  ) {
    playerRows =
      categories.topGoals.entries;
  }

  const query = search.trim().toLowerCase();
  const filteredPlayerRows = query
    ? playerRows.filter((player) =>
        [player.inGameName, player.fullName, player.playerCode].some((val) => val?.toLowerCase().includes(query)),
      )
    : playerRows;
  const visiblePlayerRows = filteredPlayerRows.slice(0, rowLimit);
  const teamRows = categories.bestTeams.entries;
  const filteredTeamRows = query
    ? teamRows.filter((team) => team.entryName.toLowerCase().includes(query))
    : teamRows;
  const visibleTeamRows = filteredTeamRows.slice(0, rowLimit);

  return (
    <AppShell
      playerName={
        user.player?.identity
          ?.inGameName
      }
    >
      <div className="space-y-4">
        <div className="flex flex-wrap gap-4">
          <Link
            href={`/tournaments/${params.tournamentId}`}
            className="theme-secondary-text text-sm font-semibold hover:underline"
          >
            ← Tournament
          </Link>

          <Link
            href={`/tournaments/${params.tournamentId}/standings`}
            className="theme-text-link text-sm font-semibold hover:underline"
          >
            Standings
          </Link>
        </div>

        <PremiumHero variant="editorial" title={data.tournament.name} eyebrow="Tournament Rankings">
          <div className="premium-hero-tags">
            <span>{competitionLabel(data.tournament.mode)}</span>
            <span>{competitionLabel(data.tournament.format)}</span>
            {data.myPosition ? <span>My ranking #{data.myPosition}</span> : null}
          </div>
        </PremiumHero>

        <FcFilterBar
          search={{
            value: search,
            onChange: (value) => { setSearch(value); setRowLimit(25); },
            placeholder: tab === 'TEAMS' ? 'Search team name...' : 'Search player name or Player ID...',
            ariaLabel: 'Search tournament rankings',
          }}
          chips={{
            ariaLabel: 'Ranking categories',
            value: tab,
            onChange: (value) => { setTab(value as RankingTab); setRowLimit(25); },
            items: [
              { value: 'BEST_PLAYERS', label: 'Best Players' },
              { value: 'MOST_WINS', label: 'Most Wins' },
              { value: 'WIN_RATE', label: 'Win Rate' },
              { value: 'GOALS', label: 'Top Goals' },
              { value: 'GOAL_DIFFERENCE', label: 'Best GD' },
              { value: 'TEAMS', label: 'Best Teams' },
            ],
          }}
          hasActiveFilters={Boolean(query)}
          onReset={() => { setSearch(''); setRowLimit(25); }}
          resultSummary={tab === 'TEAMS' ? `${filteredTeamRows.length} teams` : `${filteredPlayerRows.length} players`}
        />

        {tab === 'GOALS' &&
        !categories.topGoals
          .available ? (
          <div className="rounded-2xl border border-sky-400/20 bg-sky-400/5 p-5 text-sm text-[var(--theme-primary)]">
            {
              categories.topGoals
                .reason
            }
          </div>
        ) : null}

        {tab === 'TEAMS' &&
        !categories.bestTeams
          .available ? (
          <div className="rounded-2xl border border-sky-400/20 bg-sky-400/5 p-5 text-sm text-[var(--theme-primary)]">
            {
              categories.bestTeams
                .reason
            }
          </div>
        ) : null}

        {tab !== 'TEAMS' &&
        !(
          tab === 'GOALS' &&
          !categories.topGoals
            .available
        ) ? (
          <>
          <FcPanel className="overflow-hidden">
            <ol className="fc-mobile-standings sm:hidden" aria-label="Player rankings">
              {visiblePlayerRows.map(player => <li key={player.userId} className="fc-standing-row">
                <div className="fc-standing-top"><span className="fc-standing-rank">{player.position}</span><FcCrest name={playerName(player)} imageUrl={player.profileImageUrl} size="sm" /><strong className="min-w-0 flex-1 break-words">{playerName(player)}</strong><span className="fc-standing-points">{rankingMetric(tab, player)[0]}<small>{rankingMetric(tab, player)[1]}</small></span></div>
                <details className="fc-row-details"><summary>Player statistics</summary><dl className="fc-standing-stats">{[['Matches', player.matches], ['Wins', player.wins], ['Draws', player.draws], ['Losses', player.losses], ['Goals', player.goalsFor], ['GD', player.goalDifference]].map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl><p className="theme-muted mt-3 text-xs">Form: {player.form || '—'}</p></details>
              </li>)}
            </ol>
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[900px]">
                <thead className="theme-soft-accent border-b border-[var(--theme-border)] text-xs uppercase theme-muted">
                  <tr>
                    <th className="p-3.5 text-left">
                      Rank
                    </th>

                    <th className="p-3.5 text-left">
                      Player
                    </th>

                    <th className="p-3.5">
                      MP
                    </th>

                    <th className="p-3.5">
                      W
                    </th>

                    <th className="p-3.5">
                      D
                    </th>

                    <th className="p-3.5">
                      L
                    </th>

                    <th className="p-3.5">
                      GF
                    </th>

                    <th className="p-3.5">
                      GD
                    </th>

                    <th className="p-3.5">
                      Win %
                    </th>

                    <th className="p-3.5">
                      Form
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {visiblePlayerRows.map(
                    (player) => (
                      <tr
                        key={
                          player.userId
                        }
                        className="border-b border-[var(--theme-border)] text-center"
                      >
                        <td className="p-4 text-left">
                          <span className={`font-black tabular-nums ${
                            player.position ===
                            1
                              ? 'text-sky-700 dark:text-[#38bdf8]'
                              : player.position ===
                                  2
                                ? 'text-slate-700 dark:text-slate-300'
                                : player.position ===
                                    3
                                  ? 'text-amber-800 dark:text-amber-300'
                                  : 'text-[var(--theme-text-secondary)]'
                          }`}>
                            #
                            {
                              player.position
                            }
                          </span>
                        </td>

                        <td className="p-4 text-left">
                          <div className="flex items-center gap-3">
                            <FcCrest name={playerName(player)} imageUrl={player.profileImageUrl} size="sm" />
                            <div className="min-w-0">
                              <p className="font-black">
                                {playerName(
                                  player,
                                )}
                              </p>

                              <p className="mt-1 font-mono text-xs theme-muted">
                                {player.playerCode ||
                                  '—'}
                              </p>
                            </div>
                          </div>
                        </td>

                        <td className="p-4">
                          {
                            player.matches
                          }
                        </td>

                        <td className="p-4 font-bold">
                          {player.wins}
                        </td>

                        <td className="p-4">
                          {player.draws}
                        </td>

                        <td className="p-4">
                          {player.losses}
                        </td>

                        <td className="p-4">
                          {player.goalsFor}
                        </td>

                        <td className="p-4">
                          {player.goalDifference >
                          0
                            ? '+'
                            : ''}
                          {
                            player.goalDifference
                          }
                        </td>

                        <td className="p-4 font-black text-sky-400">
                          {
                            player.winRate
                          }
                          %
                        </td>

                        <td className="p-4 font-black tracking-widest">
                          {player.form ||
                            '—'}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>

            {filteredPlayerRows.length ===
            0 ? (
              <FcEmptyState title="No ranked players yet" description="Rankings will appear after confirmed results." />
            ) : null}
          </FcPanel>
          <FcShowMoreBar
            shownCount={visiblePlayerRows.length}
            totalCount={filteredPlayerRows.length}
            step={25}
            noun="players"
            onShowMore={() => setRowLimit((prev) => prev + 25)}
            onShowAll={() => setRowLimit(filteredPlayerRows.length)}
          />
          </>
        ) : null}

        {tab === 'TEAMS' &&
        categories.bestTeams
          .available ? (
          <>
          <FcPanel className="overflow-hidden">
            <CompactStandingsTable label="Team rankings" rows={visibleTeamRows} />
            <div className="hidden overflow-x-auto sm:block">
              <table className="w-full min-w-[800px]">
                <thead className="theme-soft-accent border-b border-[var(--theme-border)] text-xs uppercase theme-muted">
                  <tr>
                    <th className="p-3.5 text-left">
                      Rank
                    </th>

                    <th className="p-3.5 text-left">
                      Team
                    </th>

                    <th className="p-3.5">
                      P
                    </th>

                    <th className="p-3.5">
                      W
                    </th>

                    <th className="p-3.5">
                      D
                    </th>

                    <th className="p-3.5">
                      L
                    </th>

                    <th className="p-3.5">
                      GD
                    </th>

                    <th className="p-3.5">
                      PTS
                    </th>
                  </tr>
                </thead>

                <tbody>
                  {visibleTeamRows.map(
                    (team) => (
                      <tr
                        key={
                          team.registrationId
                        }
                        className="border-b border-[var(--theme-border)] text-center"
                      >
                        <td className="p-4 text-left font-black text-sky-400">
                          #
                          {
                            team.position
                          }
                        </td>

                        <td className="p-4 text-left font-black">
                          <div className="flex items-center gap-3">
                            <FcCrest name={team.entryName} imageUrl={team.logoUrl} size="sm" />
                            {team.entryName}
                          </div>
                        </td>

                        <td className="p-4">
                          {team.played}
                        </td>

                        <td className="p-4">
                          {team.wins}
                        </td>

                        <td className="p-4">
                          {team.draws}
                        </td>

                        <td className="p-4">
                          {team.losses}
                        </td>

                        <td className="p-4">
                          {team.goalDifference >
                          0
                            ? '+'
                            : ''}
                          {
                            team.goalDifference
                          }
                        </td>

                        <td className="p-4 text-lg font-black">
                          {team.points}
                        </td>
                      </tr>
                    ),
                  )}
                </tbody>
              </table>
            </div>
          </FcPanel>
          <FcShowMoreBar
            shownCount={visibleTeamRows.length}
            totalCount={filteredTeamRows.length}
            step={25}
            noun="teams"
            onShowMore={() => setRowLimit((prev) => prev + 25)}
            onShowAll={() => setRowLimit(filteredTeamRows.length)}
          />
          </>
        ) : null}

        <FcPanel className="p-5">
          <p className="theme-muted text-xs font-bold uppercase tracking-[0.14em]">
            Data Integrity
          </p>

          <p className="theme-secondary-text mt-2 max-w-3xl text-sm leading-6">
            FC ARENA rankings use confirmed tournament statistics only. Assists are intentionally unavailable until verified Match Event data exists.
          </p>
        </FcPanel>
      </div>
    </AppShell>
  );
}
