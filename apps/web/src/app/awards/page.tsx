'use client';

import Image from 'next/image';
import Link from 'next/link';
import { AwardCeremony } from '@/components/fc/award-ceremony';
import { AwardTrophyArt, awardArtKindFromType } from '@/components/fc/award-trophy-art';
import { AwardEmblem, PremiumPitch, PremiumPodium } from '@/components/fc/premium-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import {
  useEffect,
  useState,
} from 'react';

import {
  FcCrest,
  FcErrorState,
  FcPanel,
  FcUnauthorizedState,
} from '@/components/fc/fc-ui';
import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';
import {
  authenticatedRequest,
} from '@/lib/auth-client';
import { ApiError } from '@/lib/api';

interface BallonSeason {
  id: string;
  name: string;
  startAt: string;
  endAt: string;
  minimumMatches: number;
  maximumMatches: number;
  rankingLimit: number;
  status: string;
  tournamentRequirements?: {
    SOLO?: number;
    DUO?: number;
    TEAM?: number;
  };
}

interface BallonRow {
  position: number;
  userId: string;
  fullName: string;
  inGameName: string | null;
  playerCode: string | null;
  profileImageUrl: string | null;
  rating: number;
  previousPosition: number | null;
  rankChange: number | null;
  eligible: boolean;
  matches?: number;
  wins?: number;
  goalsFor?: number;
  soloTournamentsPlayed?: number;
  duoTournamentsPlayed?: number;
  teamTournamentsPlayed?: number;
  eligibilityReasons?: string[];
  statistics?: {
    matches?: number;
    wins?: number;
    goalsFor?: number;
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

interface AwardTournament {
  id: string;
  name: string;
  code: string;
  mode: 'SOLO' | 'DUO' | 'TEAM';
  status: string;
  league: {
    id: string;
    name: string;
  };
}

interface AdminLeague {
  adminRole:
    | 'OWNER'
    | 'ADMIN'
    | null;
  league: {
    id: string;
    name: string;
  };
}

interface AdminBallonSeason
  extends BallonSeason {
  eligibleLeagueIds:
    string[];
}

interface AwardsOverview {
  currentBallon: {
    season: BallonSeason;
    rankings: {
      locked: boolean;
      rows: BallonRow[];
    } | null;
  } | null;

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

const awardCards = [
  {
    type: 'FC_ARENA_BALLON',
    icon: 'ballon',
    title: 'FC ARENA Ballon d’Or',
    detail: 'Verified seasonal player honour',
    href: '/awards/ballon',
  },
  {
    type: 'GOLDEN_BOOT',
    icon: 'boot',
    title: 'Golden Boot',
    detail: 'Verified goals · top scorer',
    href: '/awards/golden-boot',
  },
  {
    type: 'GOLDEN_GLOVE',
    icon: 'glove',
    title: 'Golden Glove',
    detail: 'Verified clean sheets · defensive record',
    href: '/awards/golden-glove',
  },
  {
    type: 'PLAYER_OF_TOURNAMENT',
    icon: 'playmaker',
    title: 'Player of the Tournament',
    detail: 'Highest verified performance rating',
    href: '/awards/player-of-tournament',
  },
  {
    type: 'RISING_STAR',
    icon: 'ranking',
    title: 'Rising Star',
    detail: 'Best Eligible Newcomer',
    href: '/awards/rising-star',
  },
  {
    type: 'TOURNAMENT_CHAMPION',
    icon: 'ballon',
    title: 'Champion',
    detail: 'Tournament Winner',
    href: '/awards/tournament-champion',
  },
  {
    type: 'TOURNAMENT_RUNNER_UP',
    icon: 'ballon',
    title: 'Runner-Up',
    detail: 'Tournament Second Place',
    href: '/awards/tournament-runner-up',
  },
  {
    type: 'WINNING_STREAK',
    icon: 'ranking',
    title: 'Winning Streak',
    detail: 'Verified Win Run',
    href: '/awards/winning-streak',
  },
] as const;

function displayName(
  row: BallonRow,
) {
  return (
    row.inGameName ||
    row.fullName
  );
}

function rankMovement(
  row: BallonRow,
) {
  if (
    row.rankChange ===
      null ||
    row.rankChange ===
      0
  ) {
    return '—';
  }

  return row.rankChange > 0
    ? `▲ +${row.rankChange}`
    : `▼ ${row.rankChange}`;
}

function seasonRange(
  season: BallonSeason,
) {
  const start =
    new Date(
      season.startAt,
    );

  const end =
    new Date(
      season.endAt,
    );

  return `${start.toLocaleDateString(
    undefined,
    {
      month: 'short',
      year: 'numeric',
    },
  )} – ${end.toLocaleDateString(
    undefined,
    {
      month: 'short',
      year: 'numeric',
    },
  )}`;
}

function TournamentHonoursGuide() {
  return (
      <section aria-label="Find your tournament and Duo awards" className="fc-awards-guide">
        <div>
        <h2 className="theme-text text-base font-semibold">Tournament honours</h2>
        <p className="theme-secondary-text mt-1 text-sm">SOLO, DUO and TEAM · Live races and official trophies</p>
        <details className="fc-awards-explanation mt-2">
          <summary className="theme-secondary-text text-sm font-medium">Where are my awards?</summary>
        <p className="theme-secondary-text mt-2 text-sm leading-6">
          Select a tournament → open its <strong className="theme-text font-semibold">Awards</strong> tab for live races and official player trophies.
          For DUO / TEAM competitions, official <strong className="theme-text font-semibold">Team Golden Boot</strong> and
          <strong className="theme-text font-semibold"> Team Defensive Record</strong> appear in that completed tournament&apos;s
          <strong className="theme-text font-semibold"> Summary → Team Trophy Archive</strong>.
          No winner is declared from a provisional race.
        </p>
        </details>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link href="/tournaments" className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold">Choose Tournament →</Link>
          <a href="#live-tournament-awards" className="theme-secondary-button inline-flex min-h-11 items-center rounded-xl border px-4 text-sm font-semibold">View Active Award Races ↓</a>
        </div>
      </section>
  );
}

export default function AwardsPage() {
  const [attempt, setAttempt] = useState(0);
  const [unauthorized, setUnauthorized] = useState<401 | 403 | null>(null);
  function retryOverview() {
    setLoading(!data);
    setError('');
    setUnauthorized(null);
    setAttempt(value => value + 1);
  }
  const [
    data,
    setData,
  ] =
    useState<AwardsOverview | null>(
      null,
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

  const [
    lastUpdated,
    setLastUpdated,
  ] =
    useState<Date | null>(
      null,
    );

  const [
    adminLeagues,
    setAdminLeagues,
  ] =
    useState<AdminLeague[]>(
      [],
    );

  const [
    adminSeasons,
    setAdminSeasons,
  ] =
    useState<AdminBallonSeason[]>(
      [],
    );

  const [
    quickLeagueId,
    setQuickLeagueId,
  ] =
    useState('');

  const [
    adminBusy,
    setAdminBusy,
  ] =
    useState(false);

  const [
    adminMessage,
    setAdminMessage,
  ] =
    useState('');

  const [
    adminError,
    setAdminError,
  ] =
    useState('');

  useEffect(() => {
    let active =
      true;
    let inFlight = false;
    let stopPolling = false;
    let interval = 0;

    async function loadOverview() {
      if (inFlight || stopPolling) return;
      inFlight = true;
      try {
        const response =
          await authenticatedRequest<{
            success: true;
            data: AwardsOverview;
            error: null;
          }>('/awards/overview');

        if (!active) {
          return;
        }

        setData(
          response.data,
        );
        setError('');
        setUnauthorized(null);
        setLastUpdated(
          new Date(),
        );
      } catch (
        err
      ) {
        if (!active) {
          return;
        }

        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          stopPolling = true;
          if (interval) window.clearInterval(interval);
          setUnauthorized(err.status);
          setData(null);
        }

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load Awards.',
        );
      } finally {
        inFlight = false;
        if (active) {
          setLoading(
            false,
          );
        }
      }
    }

    void loadOverview();

    interval =
      window.setInterval(
        () => {
          if (
            !stopPolling &&
            document.visibilityState ===
            'visible'
          ) {
            void loadOverview();
          }
        },
        15_000,
      );

    const refreshOnFocus =
      () => {
        if (
          !stopPolling &&
          document.visibilityState ===
          'visible'
        ) {
          void loadOverview();
        }
      };

    document.addEventListener(
      'visibilitychange',
      refreshOnFocus,
    );

    return () => {
      active =
        false;
      window.clearInterval(
        interval,
      );
      document.removeEventListener(
        'visibilitychange',
        refreshOnFocus,
      );
    };
  }, [attempt]);

  useEffect(() => {
    let active =
      true;

    async function loadAdminControls() {
      try {
        const leagueResponse =
          await authenticatedRequest<any>(
            '/leagues/my',
          );

        if (!active) {
          return;
        }

        const leagues:
          AdminLeague[] =
          (
            leagueResponse
              .data
              .leagues ??
            []
          ).filter(
            (
              item:
                AdminLeague,
            ) =>
              Boolean(
                item.adminRole,
              ),
          );

        setAdminLeagues(
          leagues,
        );

        if (
          leagues.length ===
          0
        ) {
          setAdminSeasons(
            [],
          );
          return;
        }

        setQuickLeagueId(
          (
            current,
          ) =>
            current ||
            leagues[0]
              .league.id,
        );

        const seasonResponse =
          await authenticatedRequest<any>(
            '/admin/ballon/seasons',
          );

        if (!active) {
          return;
        }

        setAdminSeasons(
          seasonResponse
            .data
            .seasons ??
            [],
        );
      } catch {
        /*
         * Admin discovery is deliberately silent
         * for normal players. Server-side
         * authorization still protects all admin
         * mutations.
         */
      }
    }

    void loadAdminControls();

    return () => {
      active =
        false;
    };
  }, []);

  const rankings =
    data?.currentBallon
      ?.rankings?.rows ??
    [];

  const qualifiedLeader =
    rankings.find((row) => row.eligible && row.position > 0) ?? null;

  // A high form rating is not an official position until eligibility is met.
  const leader = qualifiedLeader ?? rankings[0] ?? null;

  const cabinetTotal = Object.values(data?.trophyCabinet ?? {}).reduce(
    (total, count) => total + count,
    0,
  );

  const selectedAdminLeague =
    adminLeagues.find(
      (
        item,
      ) =>
        item.league.id ===
        quickLeagueId,
    ) ??
    adminLeagues[0] ??
    null;

  const draftSeason =
    adminSeasons.find(
      (
        season,
      ) =>
        season.status ===
          'DRAFT' &&
        (
          !quickLeagueId ||
          season.eligibleLeagueIds
            ?.includes(
              quickLeagueId,
            )
        ),
    ) ??
    null;

  async function refreshAfterAdminAction() {
    const [
      overviewResponse,
      seasonResponse,
    ] =
      await Promise.all([
        authenticatedRequest<{
          success: true;
          data: AwardsOverview;
          error: null;
        }>(
          '/awards/overview',
        ),
        authenticatedRequest<any>(
          '/admin/ballon/seasons',
        ),
      ]);

    setData(
      overviewResponse.data,
    );
    setLastUpdated(
      new Date(),
    );
    setAdminSeasons(
      seasonResponse
        .data
        .seasons ??
        [],
    );
  }

  async function startDraftSeason(
    seasonId: string,
  ) {
    setAdminBusy(
      true,
    );
    setAdminMessage(
      '',
    );
    setAdminError(
      '',
    );

    try {
      await authenticatedRequest(
        `/admin/ballon/seasons/${seasonId}/start`,
        {
          method:
            'POST',
        },
      );

      setAdminMessage(
        'FC Arena Ballon season is now LIVE.',
      );

      await refreshAfterAdminAction();
    } catch (
      err
    ) {
      setAdminError(
        err instanceof Error
          ? err.message
          : 'Unable to start the Ballon season.',
      );
    } finally {
      setAdminBusy(
        false,
      );
    }
  }

  async function quickCreateAndStart() {
    if (
      !selectedAdminLeague
    ) {
      return;
    }

    setAdminBusy(
      true,
    );
    setAdminMessage(
      '',
    );
    setAdminError(
      '',
    );

    try {
      const start =
        new Date();

      start.setHours(
        0,
        0,
        0,
        0,
      );

      const end =
        new Date(
          start,
        );

      end.setMonth(
        end.getMonth() +
          3,
      );

      end.setDate(
        end.getDate() -
          1,
      );

      end.setHours(
        23,
        59,
        59,
        999,
      );

      const created =
        await authenticatedRequest<any>(
          '/admin/ballon/seasons',
          {
            method:
              'POST',
            body:
              JSON.stringify({
                name:
                  `FC ARENA Ballon d’Or · ${selectedAdminLeague.league.name}`,
                startAt:
                  start.toISOString(),
                endAt:
                  end.toISOString(),
                minimumMatches:
                  10,
                maximumMatches:
                  40,
                rankingLimit:
                  20,
                tournamentRequirements: {
                   // Open season: let verified players qualify without
                   // requiring formats their League may not run.
                   SOLO: 0,
                   DUO: 0,
                   TEAM: 0,
                 },
                eligibleLeagueIds:
                  [
                    selectedAdminLeague
                      .league.id,
                  ],
                eligibleTournamentIds:
                  [],
              }),
          },
        );

      const seasonId =
        created.data
          .season.id;

      await authenticatedRequest(
        `/admin/ballon/seasons/${seasonId}/start`,
        {
          method:
            'POST',
        },
      );

      setAdminMessage(
        'FC ARENA Ballon d’Or season started. Qualified players appear after 10 verified matches.',
      );

      await refreshAfterAdminAction();
    } catch (
      err
    ) {
      setAdminError(
        err instanceof Error
          ? err.message
          : 'Unable to create and start the Ballon season.',
      );
    } finally {
      setAdminBusy(
        false,
      );
    }
  }

  return (
    <SecondaryFeaturePage
      eyebrow="Hall of Honours"
      title="Awards"
      className="fc-awards-page"
      subtitle="Verified tournament honours, live award races and the FC Arena Ballon seasonal ranking."
      backHref="/dashboard"
      backLabel="Home"
      action={
        <span className={`${error || unauthorized ? 'border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] text-[var(--theme-danger)]' : 'theme-tone-success'} rounded-full border px-3 py-1.5 text-xs font-semibold`}>
          {error || unauthorized ? 'Refresh failed' : loading ? 'Loading honours…' : 'Updated'}
          {lastUpdated
            ? ` · ${lastUpdated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}`
            : ''}
        </span>
      }
    >
      {!data ? <TournamentHonoursGuide /> : null}
      {unauthorized ? <FcUnauthorizedState forbidden={unauthorized === 403} /> : error ? (
        <FcErrorState title={data ? 'Unable to refresh Awards' : 'Awards unavailable'} message={error} onRetry={retryOverview} busy={loading} />
      ) : null}
      {loading && !data ? <FcPanel className="p-6"><p role="status" className="theme-secondary-text text-sm">Loading FC Arena honours…</p></FcPanel> : null}
      {data ? <>
      <section className="premium-hero premium-awards-hero">
        <PremiumPitch />

        <div className="relative grid gap-7 lg:grid-cols-[minmax(0,1fr)_minmax(320px,0.82fr)] lg:items-center">
          <div className="flex flex-col items-start">
            <AwardEmblem />

            <p className="premium-eyebrow mt-6">
              Seasonal Player Honour
            </p>

            <h2 className="premium-awards-title mt-2">
              Ballon d’Or
            </h2>

            {data?.currentBallon ? (
              <>
                <p className="premium-hero-description">
                  {
                    data.currentBallon
                      .season.name
                  }{' '}
                  ·{' '}
                  {seasonRange(
                    data.currentBallon
                      .season,
                  )}
                </p>

                <div className="mt-6 flex flex-wrap gap-2">
                  <span className="rounded-full border border-sky-400/20 bg-sky-400/10 px-3 py-1.5 text-xs font-black text-[var(--theme-primary)]">
                    {
                      data.currentBallon
                        .season.status
                    }
                  </span>

                  <span className="premium-hero-tag">
                    Min.{' '}
                    {
                      data.currentBallon
                        .season
                        .minimumMatches
                    }{' '}
                    matches
                  </span>
                </div>

                <div className="mt-7 flex flex-wrap gap-2">
                  <Link
                    href={
                      `/awards/ballon/${data.currentBallon.season.id}`
                    }
                    className="theme-primary-button premium-button"
                  >
                    View Ballon Rankings →
                  </Link>

                  <Link
                    href="/awards/ballon"
                    className="theme-secondary-button premium-button"
                  >
                    All Seasons
                  </Link>
                </div>
              </>
            ) : (
              <p className="premium-hero-description">
                No Ballon season is live yet. Tournament awards continue to work normally until an administrator starts a season.
              </p>
            )}
          </div>

          <FcPanel className="premium-awards-leader overflow-hidden">
            <div className="border-b border-[var(--theme-border)] p-5">
              <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                {qualifiedLeader ? 'Current Leader' : 'Top Qualifying Player'}
              </p>

              {leader ? (
                <div className="mt-4 flex items-center gap-4">
                  <div className="relative h-14 w-14 overflow-hidden rounded-full border border-sky-400/40 bg-[var(--theme-elevated)]">
                    {leader.profileImageUrl ? (
                      <Image
                        src={
                          leader.profileImageUrl
                        }
                        alt=""
                        fill
                        unoptimized
                        className="object-cover"
                        sizes="56px"
                      />
                    ) : (
                        <div className="grid h-full w-full place-items-center text-[var(--theme-primary)]">
                          <FcIcon name="award" size={28} />
                      </div>
                    )}
                  </div>

                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xl font-black">
                      {displayName(
                        leader,
                      )}
                    </p>

                    <p className="mt-1 font-mono text-[11px] text-[var(--theme-text-secondary)]">
                      {
                        leader.playerCode ||
                        'FC Arena Player'
                      }
                    </p>
                  </div>

                  <div className="text-right">
                    <p className="text-3xl font-black tabular-nums text-[var(--theme-primary)]">
                      {
                        leader.rating
                      }
                    </p>

                    <p className="text-[11px] font-bold uppercase tracking-widest theme-muted">
                      / 100
                    </p>
                  </div>
                </div>
              ) : (
                <p className="mt-3 text-sm text-[var(--theme-text-secondary)]">
                  Rankings will appear after eligible verified matches.
                </p>
              )}
              {leader && !qualifiedLeader ? (
                <p className="theme-secondary-text mt-3 text-xs leading-5">
                  No player has qualified for an official position yet. These form scores are provisional.
                </p>
              ) : null}
            </div>

            <div className="divide-y divide-[var(--theme-border)]">
              {rankings
                .slice(
                  0,
                  5,
                )
                .map(
                  (
                    row,
                  ) => (
                    <Link
                      key={
                        row.userId
                      }
                      href={
                        data
                          ?.currentBallon
                          ? `/awards/ballon/${data.currentBallon.season.id}/players/${row.userId}`
                          : '/awards'
                      }
                      className="grid grid-cols-[32px_auto_minmax(0,1fr)_auto_auto] items-center gap-3 px-5 py-3 transition hover:bg-[var(--theme-primary-soft)]"
                    >
                      <span
                        className="text-center text-sm font-black text-[var(--theme-primary)]"
                        aria-label={row.eligible && row.position > 0 ? `Rank ${row.position}` : 'Unranked, still qualifying'}
                      >
                        {row.eligible && row.position > 0 ? `#${row.position}` : '—'}
                      </span>

                      <FcCrest
                        name={displayName(row)}
                        imageUrl={row.profileImageUrl}
                        size="sm"
                      />

                      <span className="truncate text-sm font-bold">
                        {displayName(
                          row,
                        )}
                      </span>

                      <span className="text-xs font-black tabular-nums text-[var(--theme-text-secondary)]">
                        {
                          row.rating
                        }
                      </span>

                      <span
                        className={
                          row.rankChange &&
                          row.rankChange >
                            0
                            ? 'text-xs font-bold text-[var(--theme-success)]'
                            : row.rankChange &&
                                row.rankChange <
                                  0
                              ? 'text-xs font-bold text-[var(--theme-danger)]'
                              : 'text-xs font-bold theme-muted'
                        }
                      >
                        {rankMovement(
                          row,
                        )}
                      </span>
                    </Link>
                  ),
                )}
            </div>
          </FcPanel>
        </div>
      </section>

      {data?.currentBallon && leader ? (
        <AwardCeremony
          variant="ballon"
          title={`${data.currentBallon.season.name} · ${qualifiedLeader ? 'Ballon Leader' : 'Top Qualifier'}`}
          winner={displayName(leader)}
          subtitle={`Rating ${leader.rating}/100 · ${leader.playerCode || 'FC Arena Player'}`}
        />
      ) : null}
      {data?.currentBallon ? <PremiumPodium rows={rankings} seasonId={data.currentBallon.season.id} /> : null}
      <TournamentHonoursGuide />

      {adminLeagues.length >
      0 ? (
        <details className="premium-admin-controls"><summary>Administrator controls · {selectedAdminLeague?.adminRole}</summary>
        <FcPanel className="overflow-hidden border-sky-400/20">
          <div className="flex flex-col gap-5 p-5 sm:p-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <div className="flex flex-wrap items-center gap-2">
                <span className="rounded-full border border-sky-300/25 bg-sky-300/10 px-3 py-1 text-[10px] font-black uppercase tracking-[0.16em] text-[var(--theme-primary)]">
                  Admin Only
                </span>

                <span className="text-[10px] font-black uppercase tracking-[0.16em] theme-muted">
                  {
                    selectedAdminLeague
                      ?.adminRole
                  }
                </span>
              </div>

              <h2 className="mt-3 text-xl font-black sm:text-2xl">
                Ballon Admin Controls
              </h2>

              <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
                {data
                  ?.currentBallon
                   ? 'A Ballon season is already active. Live rankings update automatically from verified SOLO, DUO and TEAM results.'
                  : draftSeason
                    ? `Draft ready: ${draftSeason.name}. Start it here without leaving Awards.`
                    : 'No live season yet. Quick Start creates a 3-month Ballon season for the selected League and immediately turns live rankings on.'}
              </p>

              {adminMessage ? (
                <p className="mt-3 text-sm font-bold text-[var(--theme-success)]">
                  ✓ {
                    adminMessage
                  }
                </p>
              ) : null}

              {adminError ? (
                <p className="mt-3 text-sm font-bold text-[var(--theme-danger)]">
                  {
                    adminError
                  }
                </p>
              ) : null}
            </div>

            <div className="flex w-full flex-col gap-3 lg:w-auto lg:min-w-[360px]">
              {adminLeagues.length >
              1 &&
              !data
                ?.currentBallon ? (
                <label className="grid gap-2">
                  <span className="text-[11px] font-black uppercase tracking-[0.15em] text-[var(--theme-text-secondary)]">
                    Ballon League
                  </span>

                  <select
                    value={
                      quickLeagueId
                    }
                    onChange={(
                      event,
                    ) => {
                      setQuickLeagueId(
                        event.target
                          .value,
                      );
                      setAdminMessage(
                        '',
                      );
                      setAdminError(
                        '',
                      );
                    }}
                    className="theme-input min-h-11 rounded-xl border px-4 text-sm font-semibold outline-none"
                  >
                    {adminLeagues.map(
                      (
                        item,
                      ) => (
                        <option
                          key={
                            item
                              .league.id
                          }
                          value={
                            item
                              .league.id
                          }
                        >
                          {
                            item
                              .league
                              .name
                          } · {
                            item.adminRole
                          }
                        </option>
                      ),
                    )}
                  </select>
                </label>
              ) : null}

              <div className="flex flex-wrap gap-2">
                {data
                  ?.currentBallon ? (
                  <Link
                    href="/admin/ballon"
                    className="inline-flex min-h-11 items-center justify-center rounded-xl border border-[var(--theme-success)]/40 bg-[var(--theme-success-soft)] px-5 text-sm font-black text-[var(--theme-success)]"
                  >
                    ● Ballon is LIVE
                  </Link>
                ) : draftSeason ? (
                  <button
                    type="button"
                    disabled={
                      adminBusy
                    }
                    onClick={() =>
                      void startDraftSeason(
                        draftSeason.id,
                      )
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-5 text-sm font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {adminBusy
                      ? 'Starting...'
                      : 'Start Ballon Season'}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={
                      adminBusy ||
                      !selectedAdminLeague
                    }
                    onClick={() =>
                      void quickCreateAndStart()
                    }
                    className="theme-primary-button min-h-11 rounded-xl px-5 text-sm font-extrabold disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {adminBusy
                      ? 'Starting...'
                      : 'Create Open Ballon Season'}
                  </button>
                )}

                <Link
                  href="/admin/ballon"
                  className="theme-secondary-button inline-flex min-h-11 items-center justify-center rounded-xl border px-5 text-sm font-semibold"
                >
                  Advanced Settings
                </Link>
              </div>

              {!data
                ?.currentBallon &&
              !draftSeason ? (
                <p className="text-[11px] leading-5 theme-muted">
                   Open Season: 3 months · 10 verified matches required · max 40 counted · SOLO, DUO and TEAM results count · Top 20. Choose stricter multi-format rules in Advanced Settings before starting.
                </p>
              ) : null}
            </div>
          </div>
        </FcPanel>
        </details>
      ) : null}

      <section id="live-tournament-awards" className="grid scroll-mt-24 gap-4 lg:grid-cols-2">
        <FcPanel className="p-5">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-400">
            Live Award Races
          </p>

          <h2 className="mt-1 text-xl font-black">
             Active Tournaments · SOLO / DUO / TEAM
          </h2>

          <div className="mt-5 space-y-2">
            {data
              ?.activeAwardTournaments
              .map(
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
                    className="theme-action-row flex items-center justify-between gap-4 rounded-xl border p-4"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-black">
                        {
                          tournament.name
                        }
                      </p>

                      <p className="mt-1 truncate text-xs text-[var(--theme-text-secondary)]">
                         {
                           tournament
                             .league.name
                         }{' '}
                         ·{' '}
                         {tournament.mode}{' '}
                         ·{' '}
                         {
                           tournament.status
                        }
                      </p>
                    </div>

                    <span className="text-lg">
                      <FcIcon name="football" size={20} />
                    </span>
                  </Link>
                ),
              )}

            {data &&
            data
              .activeAwardTournaments
              .length ===
              0 ? (
              <p className="theme-secondary-text rounded-xl border border-dashed border-[var(--theme-border)] p-5 text-sm">
                 No active tournament award races are available in your leagues.
              </p>
            ) : null}
          </div>
        </FcPanel>

        <FcPanel className="p-5">
          <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
            Recent Winners
          </p>

          <h2 className="mt-1 text-xl font-black">
            Seasonal Honours
          </h2>

          <div className="mt-5 space-y-2">
            {data
              ?.recentSeasonalWinners
              .slice(
                0,
                6,
              )
              .map(
                (
                  award,
                ) => (
                  <div
                    key={
                      award.id
                    }
                    className="flex items-center gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                  >
                    <div className="relative h-10 w-10 overflow-hidden rounded-full bg-[var(--theme-surface)]">
                      {award
                        .player
                        .profileImageUrl ? (
                        <Image
                          src={
                            award
                              .player
                              .profileImageUrl
                          }
                          alt=""
                          fill
                          className="object-cover"
                          sizes="40px"
                        />
                      ) : (
                        <div className="grid h-full place-items-center">
                          <AwardTrophyArt kind={awardArtKindFromType(award.type)} size={38} />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-black">
                        {award
                          .player
                          .inGameName ||
                          award
                            .player
                            .fullName}
                      </p>

                      <p className="mt-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--theme-text-secondary)]">
                        {award.type.replaceAll(
                          '_',
                          ' ',
                        )}
                      </p>
                    </div>
                  </div>
                ),
              )}

            {data &&
            data
              .recentSeasonalWinners
              .length ===
              0 ? (
              <p className="theme-secondary-text rounded-xl border border-dashed border-[var(--theme-border)] p-5 text-sm">
                Seasonal winners will appear after a Ballon season is locked.
              </p>
            ) : null}
          </div>
        </FcPanel>
      </section>


      <section>
        <div className="mb-4 flex items-end justify-between gap-4">
          <div>
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
              FC Arena
            </p>

            <h2 className="mt-1 text-2xl font-black">
              Award Categories
            </h2>
          </div>

          <p className="text-xs font-semibold text-[var(--theme-text-secondary)]">
            {
              cabinetTotal
            }{' '}
            honours earned
          </p>
        </div>

        <p className="theme-secondary-text mb-4 text-xs leading-5">Live award races are provisional. Official honours are confirmed only after verified results and tournament finalisation.</p>
        <div className="premium-award-lanes">
          {awardCards.map(
            (
              award,
            ) => (
              <Link
                key={
                  award.type
                }
                href={
                  award.href
                }
                className="premium-award-lane"
              >
                <AwardEmblem kind={award.icon} />
                <div><h3>{award.title}</h3><p>{award.detail}</p><span className="theme-muted text-xs">{data?.trophyCabinet[award.type] ?? 0} honours earned</span></div>
                <FcIcon name="chevronRight" size={18} />
              </Link>
            ),
          )}
          
          
        </div>
      </section>

      <section className="grid gap-3 sm:grid-cols-2">
        <Link
          href="/awards/hall-of-fame"
          className="group block"
        >
          <FcPanel className="h-full border-sky-400/20 p-5 transition group-hover:border-sky-300/40">
            <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
              FC Arena Legacy
            </p>

            <h2 className="mt-2 text-xl font-black">
              Hall of Fame
            </h2>

            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Ballon champions, season podiums, tournament winners and historic major honours.
            </p>

            <p className="mt-4 text-sm font-black text-[var(--theme-primary)]">
              Explore history →
            </p>
          </FcPanel>
        </Link>

        <Link
          href="/discover"
          className="group block"
        >
          <FcPanel className="h-full border-sky-400/20 p-5 transition group-hover:border-sky-300/45">
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
              Discover competitions
            </p>

            <h2 className="mt-2 flex items-center gap-2 text-xl font-black">
              <FcIcon name="search" size={20} className="text-[var(--theme-primary)]" />
              <span>Search FC Arena</span>
            </h2>

            <p className="mt-2 text-sm leading-6 text-[var(--theme-text-secondary)]">
              Find players, Leagues, Tournaments and Ballon seasons across FC Arena.
            </p>

            <p className="mt-4 text-sm font-black text-[var(--theme-primary)]">
              Open Discover →
            </p>
          </FcPanel>
        </Link>
      </section>


      </> : null}
    </SecondaryFeaturePage>
  );
}
