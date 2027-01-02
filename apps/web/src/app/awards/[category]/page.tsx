'use client';

import { AwardCeremony } from '@/components/fc/award-ceremony';
import { AwardRaceBoard } from '@/components/fc/award-race-board';
import { AwardTrophyArt, type AwardTrophyKind } from '@/components/fc/award-trophy-art';
import { FcFilterBar } from '@/components/fc/fc-filter-bar';
import Link from 'next/link';
import {
  useParams,
} from 'next/navigation';
import {
  useEffect,
  useMemo,
  useState,
} from 'react';

import { AwardEmblem, awardEmblemKind, cleanHonourTitle } from '@/components/fc/premium-ui';
import {
  FcCrest,
  FcPanel,
} from '@/components/fc/fc-ui';
import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';
import {
  authenticatedRequest,
} from '@/lib/auth-client';

type RaceKey =
  | 'goldenBoot'
  | 'goldenGlove'
  | 'playerOfTournament';

interface CategoryConfig {
  title: string;
  icon: string;
  detail: string;
  backendTypes: string[];
  raceKey?: RaceKey;
  seasonal?: boolean;
  calculationTitle: string;
  rules: Array<{
    label: string;
    detail: string;
  }>;
}

const categories:
  Record<string, CategoryConfig> = {
    'golden-boot': {
      title: 'Golden Boot',
      icon: '⚽',
      detail: 'Live scoring races from verified tournament results, with player and team records clearly identified.',
      backendTypes: [
        'GOLDEN_BOOT',
      ],
      raceKey: 'goldenBoot',
      calculationTitle: 'Golden Boot ranking order',
      rules: [
        { label: '1 · Total Goals', detail: 'More verified goals ranks higher.' },
        { label: '2 · Scoring Rate', detail: 'If goals are tied, higher goals per individual game (DUO) or match ranks higher.' },
        { label: '3 · Goal Difference', detail: 'Next tie-break is the better overall goal difference.' },
        { label: '4 · Wins', detail: 'Next tie-break is more wins. Exact ties can share the award.' },
      ],
    },
    'golden-glove': {
      title: 'Golden Glove',
      icon: '🧤',
      detail: 'Live defensive race based on verified clean sheets and goals conceded.',
      backendTypes: [
        'GOLDEN_GLOVE',
      ],
      raceKey: 'goldenGlove',
      calculationTitle: 'Golden Glove ranking order',
      rules: [
        { label: '1 · Clean Sheets', detail: 'More verified clean sheets ranks higher.' },
        { label: '2 · Clean Sheet %', detail: 'If tied, the better clean-sheet rate ranks higher.' },
        { label: '3 · Conceding Rate', detail: 'Lower goals conceded per individual game (DUO) or match ranks higher.' },
        { label: '4 · Games / Matches + Total GA', detail: 'Then more individual games (DUO) or matches, followed by fewer total goals conceded. Exact ties can share the award.' },
      ],
    },
    'player-of-tournament': {
      title: 'Player of the Tournament',
      icon: '⭐',
      detail: 'Overall tournament performance rating from verified match data.',
      backendTypes: [
        'BEST_PLAYER',
        'PLAYER_OF_TOURNAMENT',
      ],
      raceKey: 'playerOfTournament',
      calculationTitle: 'FC Arena performance rating · 100 points',
      rules: [
        { label: 'Match Performance · 30', detail: '55% points per match (Win 3, Draw 1) + 45% win rate.' },
        { label: 'Attack · 20', detail: '70% goals per match + 30% total goals.' },
        { label: 'Defence · 15', detail: '60% clean-sheet rate + 40% goals-conceded efficiency.' },
        { label: 'Goal Difference · 15', detail: 'Positive goal difference per match relative to the best rate.' },
        { label: 'Big Matches · 15', detail: 'QF win +0.5, SF +1, Final +2, Champion +3, Runner-up +1.' },
        { label: 'Consistency · 5', detail: 'Longest win streak and low-loss rate.' },
      ],
    },
    'rising-star': {
      title: 'Rising Star',
      icon: '🚀',
      detail: 'Seasonal honour for the best eligible newcomer in an FC Arena Ballon season.',
      backendTypes: [
        'RISING_STAR',
      ],
      seasonal: true,
      calculationTitle: 'Rising Star eligibility',
      rules: [
        { label: 'Ballon Eligible', detail: 'Player must meet the season minimum-match requirement.' },
        { label: 'Newcomer Window', detail: 'First competitive activity must fall from 90 days before season start through season end.' },
        { label: 'No Previous Ballon', detail: 'A previous FC Arena Ballon winner cannot receive Rising Star.' },
        { label: 'Highest Ranked', detail: 'The highest Ballon-ranked player who meets the newcomer rules wins.' },
      ],
    },
    'tournament-champion': {
      title: 'Tournament Champion',
      icon: '🏆',
      detail: 'Official championship honours generated when a tournament is completed.',
      backendTypes: [
        'TOURNAMENT_CHAMPION',
      ],
      calculationTitle: 'How Champion is decided',
      rules: [
        { label: 'League / Round Robin', detail: 'Final standings decide the winner using tournament standing rules.' },
        { label: 'Knockout', detail: 'The verified winner of the final receives the Champion honour.' },
      ],
    },
    'tournament-runner-up': {
      title: 'Tournament Runner-Up',
      icon: '🥈',
      detail: 'Official second-place honours from completed tournaments.',
      backendTypes: [
        'TOURNAMENT_RUNNER_UP',
      ],
      calculationTitle: 'How Runner-Up is decided',
      rules: [
        { label: 'League / Round Robin', detail: 'Second place in the final standings receives Runner-Up.' },
        { label: 'Knockout', detail: 'The verified losing finalist receives Runner-Up.' },
      ],
    },
    'winning-streak': {
      title: 'Winning Streak',
      icon: '🔥',
      detail: 'Verified winning-run achievements earned in FC Arena tournaments.',
      backendTypes: [
        'WINNING_STREAK',
      ],
      calculationTitle: 'Winning Streak rule',
      rules: [
        { label: '3+ Consecutive Wins', detail: 'The achievement starts at three verified wins in a row.' },
        { label: 'Longest Run', detail: 'Draws and losses reset the active streak. The longest verified run is stored.' },
      ],
    },
  };

interface AwardTournament {
  id: string;
  name: string;
  code: string;
  mode?: string;
  status: string;
  league: {
    id: string;
    name: string;
  };
}

interface TournamentAward {
  id: string;
  type: string;
  title: string;
  description: string | null;
  awardedAt: string;
  tournamentId: string;
}

interface SeasonalAward {
  id: string;
  type: string;
  title: string;
  description: string | null;
  awardedAt: string;
  seasonId: string;
}

interface RecentSeasonalAward
  extends SeasonalAward {
  player: {
    fullName: string;
    inGameName: string | null;
    playerCode: string | null;
    profileImageUrl: string | null;
  };
}

interface AwardsOverview {
  trophyCabinet:
    Record<string, number>;
  myTournamentAwards:
    TournamentAward[];
  mySeasonalAwards:
    SeasonalAward[];
  activeAwardTournaments:
    AwardTournament[];
  recentSeasonalWinners:
    RecentSeasonalAward[];
}

interface RaceRow {
  position: number;
  userId: string;
  fullName: string;
  inGameName: string | null;
  playerCode: string | null;
  profileImageUrl?: string | null;
  logoUrl?: string | null;
  matches: number;
  games?: number;
  goalsPerGame?: number;
  goalsAgainstPerGame?: number;
  goals: number;
  goalsPerMatch: number;
  cleanSheets: number;
  cleanSheetRate: number;
  goalsAgainstPerMatch: number;
  rating: number | null;
}

interface VerifiedScoreRow {
  id: string;
  name: string;
  profileImageUrl?: string | null;
  logoUrl?: string | null;
  position: number;
  matches: number;
  games?: number;
  goalsPerGame?: number;
  goalsAgainstPerGame?: number;
  cleanSheetRate?: number;
  goals: number;
  goalsPerMatch: number;
  cleanSheets: number;
  goalsAgainstPerMatch: number;
}

interface AwardRaceData {
  available: boolean;
  reason: string | null;
  verifiedScoreRaces?: {
    scope: 'PLAYER' | 'TEAM';
    goldenBoot: VerifiedScoreRow[];
    goldenGlove: VerifiedScoreRow[];
  };
  goldenBoot: RaceRow[];
  goldenGlove: RaceRow[];
  playerOfTournament:
    RaceRow[];
}

interface TournamentRace {
  tournament: AwardTournament;
  data: AwardRaceData;
}

function playerName(
  row: RaceRow,
) {
  return (
    row.inGameName ||
    row.fullName
  );
}

function raceMetric(
  key: RaceKey,
  row: RaceRow,
) {
  if (
    key ===
    'goldenBoot'
  ) {
    if (row.games !== undefined) {
      return `${row.goals} goals · ${row.goalsPerGame ?? row.goalsPerMatch}/game`;
    }
    return `${row.goals} goals · ${row.goalsPerMatch}/M · ${row.matches} M`;
  }

  if (
    key ===
    'goldenGlove'
  ) {
    if (row.games !== undefined) {
      return `${row.cleanSheets} CS · ${row.cleanSheetRate}% CS · ${row.goalsAgainstPerGame ?? row.goalsAgainstPerMatch} GA/game`;
    }
    return `${row.cleanSheets} CS · ${row.cleanSheetRate}% CS · ${row.goalsAgainstPerMatch} GA/M · ${row.matches} M`;
  }

  return `${row.rating ?? 0}/100`;
}

export default function AwardCategoryPage() {
  const {
    category,
  } =
    useParams<{
      category: string;
    }>();

  const config =
    Object.hasOwn(categories, category)
      ? categories[category]
      : undefined;

  const [
    overview,
    setOverview,
  ] =
    useState<AwardsOverview | null>(
      null,
    );

  const [
    races,
    setRaces,
  ] =
    useState<TournamentRace[]>(
      [],
    );

  const [
    error,
    setError,
  ] =
    useState('');

  const [
    loading,
    setLoading,
  ] =
    useState(true);

  const [attempt, setAttempt] = useState(0);
  const [raceOffset, setRaceOffset] = useState(0);
  const [raceSearch, setRaceSearch] = useState('');
  const [raceLeague, setRaceLeague] = useState('ALL');
  const [pagination, setPagination] = useState<{ offset: number; limit: number; total: number; nextOffset: number | null }>({ offset: 0, limit: 6, total: 0, nextOffset: null });

  const [
    lastUpdated,
    setLastUpdated,
  ] =
    useState<Date | null>(
      null,
    );

  useEffect(() => {
    if (!config) {
      setLoading(
        false,
      );
      return;
    }

    const currentConfig = config;
    let active = true;
    let loadingRequest = false;
    let lastRequestedAt = 0;
    const controller = new AbortController();
    async function load(silent = false) {
      if (loadingRequest || controller.signal.aborted || (silent && (
        document.visibilityState !== 'visible' || navigator.onLine === false ||
        Date.now() - lastRequestedAt < 15_000
      ))) return;
      loadingRequest = true;
      lastRequestedAt = Date.now();
      try {
        const [response, live] = await Promise.all([
          authenticatedRequest<{ data: AwardsOverview }>('/awards/overview', { signal: controller.signal }),
          currentConfig.raceKey ? authenticatedRequest<{ data: {
            races: TournamentRace[]; failed: Array<{ tournamentId: string }>;
            pagination: { offset: number; limit: number; total: number; nextOffset: number | null };
          } }>(`/awards/live-races?offset=${raceOffset}&limit=6`, { signal: controller.signal }) : Promise.resolve(null),
        ]);
        if (!active) return;
        setOverview(response.data);
        setRaces(live?.data.races ?? []);
        if (live) setPagination(live.data.pagination);
        const failed = live?.data.failed.length ?? 0;
        setError(failed ? `${failed} tournament race${failed === 1 ? '' : 's'} could not be loaded. Retry to get the complete award table.` : '');
        setLastUpdated(new Date());
      } catch (err) {
        if (active && !controller.signal.aborted) setError(err instanceof Error ? err.message : 'Unable to load this award category.');
      } finally {
        loadingRequest = false;
        if (active) setLoading(false);
      }
    }
    void load();
    if (!currentConfig.raceKey) {
      return () => {
        active = false;
        controller.abort();
      };
    }
    const interval = window.setInterval(() => { void load(true); }, 120_000);
    const refresh = () => { void load(true); };
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('online', refresh);
    return () => {
      active = false; controller.abort(); window.clearInterval(interval);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [
    category,
    config,
    attempt,
    raceOffset,
  ]);

  const myAwards =
    useMemo(
      () => {
        if (
          !config ||
          !overview
        ) {
          return [];
        }

        const source =
          config.seasonal
            ? overview.mySeasonalAwards
            : overview.myTournamentAwards;

        return source.filter(
          (
            award,
          ) =>
            config.backendTypes.includes(
              award.type,
            ),
        );
      },
      [
        config,
        overview,
      ],
    );

  const recentSeasonal =
    useMemo(
      () =>
        !config ||
        !overview ||
        !config.seasonal
          ? []
          : overview.recentSeasonalWinners.filter(
              (
                award,
              ) =>
                config.backendTypes.includes(
                  award.type,
                ),
            ),
      [
        config,
        overview,
      ],
    );

  const raceLeagueOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const race of races) {
      map.set(race.tournament.league.id, race.tournament.league.name);
    }
    return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
  }, [races]);
  const filteredRaces = useMemo(() => {
    const q = raceSearch.trim().toLowerCase();
    return races.filter((race) => {
      if (raceLeague !== 'ALL' && race.tournament.league.id !== raceLeague) return false;
      if (!q) return true;
      return [race.tournament.name, race.tournament.code, race.tournament.league.name].some((val) =>
        val.toLowerCase().includes(q),
      );
    });
  }, [races, raceLeague, raceSearch]);
  const spotlightLeader = useMemo(() => {
    const raceKey = config?.raceKey;
    if (!raceKey) return null;
    for (const race of races) {
      const verified = raceKey === 'playerOfTournament' ? undefined : race.data.verifiedScoreRaces;
      if (verified && raceKey !== 'playerOfTournament') {
        const first = verified[raceKey][0];
        if (first) {
          return {
            winner: `Leading · ${first.name}`,
            tournament: race.tournament.name,
            metric:
              raceKey === 'goldenBoot'
                ? `${first.goals} goals · ${race.tournament.name}`
                : `${first.cleanSheets} clean sheets · ${race.tournament.name}`,
          };
        }
      }
      const row = race.data[raceKey][0];
      if (row) {
        return {
          winner: `Leading · ${playerName(row)}`,
          tournament: race.tournament.name,
          metric: `${raceMetric(raceKey, row)} · ${race.tournament.name}`,
        };
      }
    }
    return null;
  }, [config?.raceKey, races]);

  if (!config) {
    return (
      <SecondaryFeaturePage
        eyebrow="Hall of Honours"
        title="Award not found"
        subtitle="This award category is not available."
        backHref="/awards"
        backLabel="Awards"
      >
        <FcPanel className="p-8 text-center">
          <Link
            href="/awards"
            className="text-sm font-black text-[var(--theme-primary)]"
          >
            ← Back to Awards
          </Link>
        </FcPanel>
      </SecondaryFeaturePage>
    );
  }

  const scoreRace = config.raceKey === 'goldenBoot' || config.raceKey === 'goldenGlove';
  const heroArtKind: AwardTrophyKind =
    category === 'golden-boot'
      ? 'boot'
      : category === 'golden-glove'
        ? 'glove'
        : category === 'player-of-tournament'
          ? 'playmaker'
          : category === 'rising-star'
            ? 'rising'
            : category === 'tournament-runner-up'
              ? 'runner-up'
              : category === 'winning-streak'
                ? 'streak'
                : 'champion';
  const myHonourCount =
    overview?.trophyCabinet[config.backendTypes[config.backendTypes.length - 1]] ??
    config.backendTypes.reduce((total, type) => total + (overview?.trophyCabinet[type] ?? 0), 0);
  const scoringDetails = (
      <details className="overflow-hidden rounded-[24px] border border-sky-400/15 bg-sky-400/[0.035]" open={!scoreRace}>
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
              How scoring works
            </p>
            <h2 className="mt-1 text-base font-black">
              {config.calculationTitle}
            </h2>
          </div>
          <span className="text-lg">
            ⓘ
          </span>
        </summary>

        <div className="grid gap-3 border-t border-[var(--theme-border)] p-5 sm:grid-cols-2">
          {config.rules.map((rule) => (
            <div
              key={rule.label}
              className="rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-4"
            >
              <p className="text-sm font-black text-[var(--theme-text)]">
                {rule.label}
              </p>
              <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
                {rule.detail}
              </p>
            </div>
          ))}
        </div>

        <p className="border-t border-[var(--theme-border)] px-5 py-4 text-xs leading-5 text-[var(--theme-text-secondary)]">
          Individual races use verified SOLO results or verified individual DUO games. Aggregate DUO and TEAM scores appear as team records. Unverified, cancelled or duplicate fixtures do not count.
          {' '}DUO matches count the fixtures you played; games, goals and rates use only your own individual games.
        </p>
      </details>
  );

  return (
    <SecondaryFeaturePage
      eyebrow="Award Category"
      title={config.title}
      subtitle={config.detail}
      backHref="/awards"
      backLabel="Awards"
      action={
        <span
          className={`rounded-full border px-3 py-1.5 text-[11px] font-bold tracking-[0.04em] ${
            error
              ? 'border-[var(--theme-warning)]/35 bg-[var(--theme-warning-soft)] text-[var(--theme-warning)]'
              : 'border-[var(--theme-success)]/30 bg-[var(--theme-success-soft)] text-[var(--theme-success)]'
          }`}
        >
          {error ? 'Refresh needed' : loading ? 'Loading' : config.raceKey ? '● Live · 2m' : 'Updated'}
          {lastUpdated
            ? ` · ${lastUpdated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}`
            : ''}
        </span>
      }
    >
      <section className="relative overflow-hidden rounded-[22px] border border-[#38bdf8]/35 bg-[#050c14] p-4 text-[#f1f5f9] shadow-[0_18px_40px_rgba(0,0,0,0.28)] sm:p-6">
        <div className="pointer-events-none absolute -right-14 -top-16 h-52 w-52 rounded-full bg-[#38bdf8]/16 blur-3xl" />

        <div className="relative flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-center gap-4">
            <AwardTrophyArt kind={heroArtKind} size={60} />
            <div className="min-w-0">
              <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#7dd3fc]">
                FC Arena Honours
              </p>
              <h2 className="mt-1 text-xl font-black text-[#f1f5f9] sm:text-2xl">
                {config.title}
              </h2>
              <p className="mt-1.5 max-w-2xl text-xs leading-5 text-[#cbd5e1] sm:text-sm">
                {config.detail}
              </p>
            </div>
          </div>

          <div className="rounded-2xl border border-[#38bdf8]/30 bg-[#081320] px-4 py-3 text-center">
            <p className="text-2xl font-black tabular-nums text-[#bae6fd]">
              {myHonourCount}
            </p>
            <p className="mt-0.5 text-[11px] font-bold uppercase tracking-wider text-[#94a3b8]">
              My honours
            </p>
          </div>
        </div>
      </section>

      {spotlightLeader ? (
        <AwardCeremony
          variant={category === 'golden-boot' ? 'boot' : category === 'golden-glove' ? 'glove' : 'season'}
          title={`${config.title} · Current Leader`}
          winner={spotlightLeader.winner}
          subtitle={spotlightLeader.metric}
        />
      ) : null}

      {config.raceKey ? (
        <section className="space-y-3">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-emerald-400">
                Live Races
              </p>
              <h2 className="mt-1 text-xl font-black">
                Active Tournaments
              </h2>
            </div>
            <p className="theme-secondary-text text-xs font-semibold">Verified results auto-refresh</p>
          </div>

          {races.length > 0 ? (
            <FcFilterBar
              search={{
                value: raceSearch,
                onChange: setRaceSearch,
                placeholder: 'Search tournament or league...',
                ariaLabel: 'Search tournament award races',
              }}
              selects={
                raceLeagueOptions.length > 1
                  ? [
                      {
                        id: 'award-race-league',
                        label: 'League',
                        value: raceLeague,
                        onChange: setRaceLeague,
                        options: [{ value: 'ALL', label: 'All leagues' }, ...raceLeagueOptions],
                      },
                    ]
                  : undefined
              }
              hasActiveFilters={Boolean(raceSearch.trim()) || raceLeague !== 'ALL'}
              onReset={() => { setRaceSearch(''); setRaceLeague('ALL'); }}
              resultSummary={`${filteredRaces.length} of ${races.length} active tournament races shown`}
            />
          ) : null}

          {pagination.total > 6 ? (
            <nav aria-label="Award race pages" className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <button type="button" disabled={loading || raceOffset === 0}
                onClick={() => { setLoading(true); setRaces([]); setRaceOffset(Math.max(0, raceOffset - 6)); }}
                className="theme-secondary-button min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-40">Previous races</button>
              <span aria-live="polite" className="text-xs text-[var(--theme-text-secondary)]">{raceOffset + 1}–{Math.min(raceOffset + 6, pagination.total)} of {pagination.total} tournaments</span>
              <button type="button" disabled={loading || pagination.nextOffset === null}
                onClick={() => { if (pagination.nextOffset !== null) { setLoading(true); setRaces([]); setRaceOffset(pagination.nextOffset); } }}
                className="theme-secondary-button min-h-11 rounded-lg border px-3 text-sm font-semibold disabled:opacity-40">Next races</button>
            </nav>
          ) : null}

          {loading && races.length === 0 ? <p role="status" className="mt-4 text-sm text-[var(--theme-text-secondary)]">Loading verified races…</p> : null}
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            {filteredRaces.map(
              (
                race,
              ) => {
                const key =
                  config.raceKey!;

                const verified = key === 'playerOfTournament' ? undefined : race.data.verifiedScoreRaces;
                const rows: RaceRow[] = verified && key !== 'playerOfTournament'
                  ? verified[key].map(row => ({ ...row, userId: row.id, fullName: row.name, inGameName: null,
                    playerCode: verified.scope === 'TEAM' ? 'Team record' : 'Verified DUO player',
                    cleanSheetRate: row.cleanSheetRate ?? ((row.games ?? row.matches) > 0 ? Number((row.cleanSheets / (row.games ?? row.matches) * 100).toFixed(1)) : 0), rating: null }))
                  : race.data[key];

                return (
                  <FcPanel
                    key={
                      race.tournament.id
                    }
                    className="overflow-hidden"
                  >
                    <div className="flex items-start justify-between gap-4 border-b border-white/[0.07] p-5">
                      <div className="min-w-0">
                        <h3 className="break-words text-lg font-bold leading-snug [overflow-wrap:anywhere]">
                          {
                            race.tournament
                              .name
                          }
                        </h3>

                        <p className="mt-1 truncate text-xs text-[var(--theme-text-secondary)]">
                          {
                            race.tournament
                              .league.name
                          } · {
                            race.tournament
                              .status
                          }
                        </p>
                      </div>

                      <Link
                        href={
                          `/tournaments/${race.tournament.id}/achievements`
                        }
                        className="inline-flex min-h-11 shrink-0 items-center rounded-lg border border-[var(--theme-border)] px-3 text-xs font-semibold text-[var(--theme-text)]"
                      >
                        Full race →
                      </Link>
                    </div>

                    {verified ? <p className="border-b border-white/[0.07] px-5 py-3 text-xs text-[var(--theme-text-secondary)]">{verified.scope === 'TEAM'
                      ? 'Team record · aggregate scores; individual player honours are separate.'
                      : race.tournament.mode === 'TEAM'
                        ? 'Player record · verified individual Team games.'
                        : 'Player record · verified individual DUO games.'}</p> : null}
                    {race.data.available || verified ? (key === 'goldenBoot' || key === 'goldenGlove' ? (
                      <AwardRaceBoard kind={key === 'goldenBoot' ? 'boot' : 'glove'}
                        entryLabel={verified?.scope === 'TEAM' ? 'team' : 'player'}
                        entries={rows.map(row => ({ ...row, id: row.userId, name: playerName(row),
                          detail: verified ? undefined : row.playerCode ?? undefined }))} />
                    ) : (
                      <div className="divide-y divide-white/[0.06]">
                        <p className="px-5 py-3 text-xs text-[var(--theme-text-secondary)]" role="status">
                          All {rows.length} verified {verified?.scope === 'TEAM' ? (rows.length === 1 ? 'team' : 'teams') : (rows.length === 1 ? 'player' : 'players')} ranked
                        </p>
                        {rows.map(
                            (
                              row,
                            ) => (
                              <div
                                key={
                                  row.userId
                                }
                                className="grid grid-cols-[34px_auto_minmax(0,1fr)] items-center gap-3 px-5 py-3.5 sm:grid-cols-[34px_auto_minmax(0,1fr)_auto]"
                              >
                                <span className={
                                  row.position <=
                                  3
                                    ? 'text-center text-sm font-black text-[var(--theme-primary)]'
                                    : 'text-center text-xs font-black theme-muted'
                                }>
                                  #{
                                    row.position
                                  }
                                </span>

                                <FcCrest
                                  name={playerName(row)}
                                  imageUrl={row.profileImageUrl ?? row.logoUrl}
                                  size="sm"
                                />

                                <div className="min-w-0">
                                  <p className="truncate text-sm font-black">
                                    {playerName(
                                      row,
                                    )}
                                  </p>

                                  <p className="mt-1 truncate font-mono text-[11px] theme-muted">
                                    {
                                      row.playerCode ||
                                      'FC Arena Player'
                                    }
                                  </p>
                                  {row.games !== undefined ? (
                                    <p className="mt-1 text-[11px] leading-4 text-[var(--theme-text-secondary)]">
                                      {row.matches} {row.matches === 1 ? 'match' : 'matches'} · {row.games} {row.games === 1 ? 'game' : 'games'}
                                    </p>
                                  ) : null}
                                </div>

                                <p className="col-start-3 -mt-1 text-left text-xs font-black text-[var(--theme-text-secondary)] sm:col-start-auto sm:mt-0 sm:max-w-36 sm:text-right">
                                  {raceMetric(
                                    key,
                                    row,
                                  )}
                                </p>
                              </div>
                            ),
                          )}

                        {rows.length ===
                        0 ? (
                          <p className="p-6 text-center text-sm text-[var(--theme-text-secondary)]">
                            Verified results will populate this race.
                          </p>
                        ) : null}
                      </div>)
                    ) : (
                      <p className="p-5 text-sm leading-6 text-[var(--theme-text-secondary)]">
                        {
                          race.data
                            .reason ||
                          'This award race is not available yet.'
                        }
                      </p>
                    )}
                  </FcPanel>
                );
              },
            )}

            {!loading && !error &&
            races.length ===
              0 ? (
              <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)] lg:col-span-2">
                No active tournament race is available in your leagues right now.
              </FcPanel>
            ) : null}
          </div>
        </section>
      ) : null}

      {scoringDetails}

      {config.seasonal ? (
        <section>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
            Recent Winners
          </p>

          <h2 className="mt-1 text-2xl font-black">
            Seasonal Honours
          </h2>
          {recentSeasonal[0] && <AwardCeremony
            title={recentSeasonal[0].title}
            variant={recentSeasonal[0].title.toLowerCase().includes('ballon') ? 'ballon' : recentSeasonal[0].title.toLowerCase().includes('golden boot') ? 'boot' : 'season'}
            winner={recentSeasonal[0].player.inGameName || recentSeasonal[0].player.fullName}
          />}

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {recentSeasonal.map(
              (
                award,
              ) => (
                <FcPanel
                  key={
                    award.id
                  }
                  className="p-5"
                >
                  <div className="flex items-center gap-3">
                    <FcCrest
                      name={award.player.inGameName || award.player.fullName}
                      imageUrl={award.player.profileImageUrl}
                      size="md"
                    />
                    <div className="min-w-0">
                      <p className="flex items-center gap-2 truncate text-sm font-black">
                        <AwardEmblem kind={awardEmblemKind(config.backendTypes[0])} className="!h-7 !w-6 shrink-0" />
                        <span className="truncate">
                        {
                          award.player
                            .inGameName ||
                          award.player
                            .fullName
                        }
                        </span>
                      </p>

                      <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                        {cleanHonourTitle(award.title)}
                      </p>

                      <p className="mt-1 text-[10px] font-semibold uppercase tracking-wider theme-muted">
                        {
                          new Date(
                            award.awardedAt,
                          ).toLocaleDateString()
                        }
                      </p>
                    </div>
                  </div>
                </FcPanel>
              ),
            )}

            {!loading &&
            recentSeasonal.length ===
              0 ? (
              <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)] md:col-span-2">
                No locked seasonal winner is available yet.
              </FcPanel>
            ) : null}
          </div>
        </section>
      ) : null}

      <section>
        <div className="flex items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
              My Record
            </p>

            <h2 className="mt-1 text-2xl font-black">
              Earned Honours
            </h2>
          </div>

          <Link
            href="/career/achievements"
            className="text-xs font-black text-[var(--theme-primary)]"
          >
            Trophy cabinet →
          </Link>
        </div>

        <div className="mt-4 grid gap-3 md:grid-cols-2">
          {myAwards.map(
            (
              award,
            ) => (
              <FcPanel
                key={
                  award.id
                }
                className="p-5"
              >
                <div className="flex items-start gap-3">
                  <AwardEmblem kind={awardEmblemKind(config.backendTypes[0])} className="!h-12 !w-10 shrink-0" />

                  <div className="min-w-0">
                    <p className="text-sm font-black">
                      {cleanHonourTitle(award.title)}
                    </p>

                    {award.description ? (
                      <p className="mt-2 text-xs leading-5 text-[var(--theme-text-secondary)]">
                        {
                          award.description
                        }
                      </p>
                    ) : null}

                    <p className="mt-3 text-[10px] font-semibold uppercase tracking-wider theme-muted">
                      {
                        new Date(
                          award.awardedAt,
                        ).toLocaleDateString()
                      }
                    </p>
                  </div>
                </div>
              </FcPanel>
            ),
          )}

          {!loading &&
          myAwards.length ===
            0 ? (
            <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)] md:col-span-2">
              You have not earned this honour yet.
            </FcPanel>
          ) : null}
        </div>
      </section>

      {!config.seasonal &&
      overview?.activeAwardTournaments
        .length ? (
        <section>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
            Explore
          </p>

          <h2 className="mt-1 text-2xl font-black">
            Tournament Award Centers
          </h2>

          <div className="mt-4 grid gap-3 md:grid-cols-2">
            {overview.activeAwardTournaments.map(
              (
                tournament,
              ) => (
                <Link
                  key={
                    tournament.id
                  }
                  href={
                    `/tournaments/${tournament.id}/achievements`
                  }
                  className="group"
                >
                  <FcPanel className="h-full p-5 transition group-hover:border-sky-400/25">
                    <div className="flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-black">
                          {
                            tournament.name
                          }
                        </p>

                        <p className="mt-1 truncate text-xs text-[var(--theme-text-secondary)]">
                          {
                            tournament
                              .league.name
                          } · {
                            tournament.status
                          }
                        </p>
                      </div>

                      <span className="text-[var(--theme-primary)]">
                        →
                      </span>
                    </div>
                  </FcPanel>
                </Link>
              ),
            )}
          </div>
        </section>
      ) : null}

      {error ? (
        <FcPanel className="border-[var(--theme-danger)]/40 bg-[var(--theme-danger-soft)] p-5 text-sm text-[var(--theme-danger)]">
          <div role="alert">{error}</div>
          <button type="button" onClick={() => setAttempt(value => value + 1)} className="theme-secondary-button mt-3 rounded-lg border px-3 py-2 font-semibold">Retry award data</button>
        </FcPanel>
      ) : null}

      {loading ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          Loading live award data...
        </FcPanel>
      ) : null}
    </SecondaryFeaturePage>
  );
}
