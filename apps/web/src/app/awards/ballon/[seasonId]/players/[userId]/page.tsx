'use client';

import Image from 'next/image';
import Link from 'next/link';
import {
  useParams,
} from 'next/navigation';
import {
  useEffect,
  useState,
} from 'react';

import {
  FcPanel,
  FcStatCard,
} from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';
import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface Ranking {
  position: number;
  userId: string;
  fullName: string;
  inGameName: string | null;
  playerCode: string | null;
  profileImageUrl: string | null;
  eligible: boolean;
  rating: number;
  ratingBreakdown:
    Record<string, number>;
  matches?: number;
  wins?: number;
  draws?: number;
  losses?: number;
  goalsFor?: number;
  goalsAgainst?: number;
  goalDifference?: number;
  cleanSheets?: number;
  tournamentsPlayed?: number;
  tournamentTitles?: number;
  longestWinStreak?: number;
  fantasyPoints?: number;
  statistics?: Record<
    string,
    number | string | null
  >;
}

interface Season {
  id: string;
  name: string;
  minimumMatches: number;
  status: string;
  scoringConfig?: {
    matchPerformance?: number;
    attack?: number;
    defence?: number;
    goalDifference?: number;
    bigMatches?: number;
    consistency?: number;
    fantasy?: number;
  } | null;
}

const breakdownLabels:
  Record<string, string> = {
    matchPerformance:
      'Match Performance',
    attack: 'Attack',
    defence: 'Defence',
    goalDifference:
      'Goal Difference',
    bigMatches:
      'Big Matches',
    consistency:
      'Consistency',
    fantasy:
      'Arena Fantasy',
  };

function stat(
  row: Ranking,
  key: string,
) {
  const direct =
    (
      row as unknown as
        Record<
          string,
          unknown
        >
    )[key];

  if (
    typeof direct ===
    'number'
  ) {
    return direct;
  }

  const stored =
    row.statistics?.[
      key
    ];

  return typeof stored ===
    'number'
    ? stored
    : 0;
}

export default function BallonPlayerPage() {
  const {
    seasonId,
    userId,
  } =
    useParams<{
      seasonId:
        string;
      userId:
        string;
    }>();

  const [
    season,
    setSeason,
  ] =
    useState<Season | null>(
      null,
    );

  const [
    ranking,
    setRanking,
  ] =
    useState<Ranking | null>(
      null,
    );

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
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active =
      true;

    let inFlight = false;
    let isTerminal = false;
    let interval = 0;

    async function loadPlayer() {
      if (!active || inFlight || isTerminal) return;
      inFlight = true;
      try {
        const response =
          await authenticatedRequest<any>(
            `/ballon/seasons/${seasonId}/players/${userId}`,
          );

        if (!active) {
          return;
        }

        const loadedSeason = response.data.season;
        setSeason(loadedSeason);
        if (loadedSeason?.status === 'LOCKED' || loadedSeason?.status === 'ARCHIVED') {
          isTerminal = true;
          if (interval) window.clearInterval(interval);
        }

        setRanking(
          response
            .data
            .ranking,
        );

        setError('');
        setLastUpdated(
          new Date(),
        );
      } catch (
        err
      ) {
        if (!active) {
          return;
        }

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load player Ballon profile.',
        );
      } finally {
        inFlight = false;
      }
    }

    void loadPlayer();

    interval =
      window.setInterval(
        () => {
          if (
            !isTerminal &&
            document.visibilityState ===
            'visible' &&
            navigator.onLine !== false
          ) {
            void loadPlayer();
          }
        },
        10_000,
      );

    const refreshOnFocus = () => {
      if (!isTerminal && document.visibilityState === 'visible' && navigator.onLine !== false) void loadPlayer();
    };
    window.addEventListener('focus', refreshOnFocus);
    document.addEventListener('visibilitychange', refreshOnFocus);

    return () => {
      window.removeEventListener('focus', refreshOnFocus);
      document.removeEventListener('visibilitychange', refreshOnFocus);
      active =
        false;
      window.clearInterval(
        interval,
      );
    };
  }, [
    seasonId,
    userId,
    attempt,
  ]);

  if (
    !ranking
  ) {
    return (
      <SecondaryFeaturePage
        eyebrow="FC Arena Ballon"
        title="Player Rating"
        subtitle={
          error ||
          'Loading player performance...'
        }
      >
        <div className="flex flex-wrap items-center gap-3">
          {error ? (
            <button
              type="button"
              onClick={() => {
                setError('');
                setAttempt((value) => value + 1);
              }}
              className="theme-primary-button min-h-10 rounded-xl px-4 text-xs font-bold"
            >
              Retry
            </button>
          ) : null}
          <Link
            href={
              `/awards/ballon/${seasonId}`
            }
            className="text-sm font-black text-[var(--theme-text-secondary)]"
          >
            ← Rankings
          </Link>
        </div>
      </SecondaryFeaturePage>
    );
  }

  const playerName =
    ranking.inGameName ||
    ranking.fullName;

  const breakdownMaximum:
    Record<string, number> = {
      matchPerformance:
        season?.scoringConfig
          ?.matchPerformance ??
        21,
      attack:
        season?.scoringConfig
          ?.attack ??
        14,
      defence:
        season?.scoringConfig
          ?.defence ??
        10.5,
      goalDifference:
        season?.scoringConfig
          ?.goalDifference ??
        10.5,
      bigMatches:
        season?.scoringConfig
          ?.bigMatches ??
        10.5,
      consistency:
        season?.scoringConfig
          ?.consistency ??
        3.5,
      fantasy:
        season?.scoringConfig
          ? (season.scoringConfig.fantasy ?? 0)
          : 30,
    };

  return (
    <SecondaryFeaturePage
      eyebrow={
        season?.name ??
        'FC Arena Ballon'
      }
      title={
        playerName
      }
      subtitle={
        ranking.eligible
          ? `#${ranking.position} · FC Arena Ballon rating breakdown`
          : `Not Yet Eligible · Minimum ${season?.minimumMatches ?? '—'} matches`
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link
          href={
            `/awards/ballon/${seasonId}`
          }
          className="text-sm font-black text-[var(--theme-text-secondary)] transition hover:text-[var(--theme-primary)]"
        >
          ← Ballon Rankings
        </Link>

        <span className={
          season?.status ===
          'LIVE'
            ? 'rounded-full border border-[var(--theme-success)]/30 bg-[var(--theme-success-soft)] px-3 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-[var(--theme-success)]'
            : 'rounded-full border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2 text-[11px] font-black uppercase tracking-[0.12em] text-[var(--theme-text-secondary)]'
        }>
          {season?.status ===
          'LIVE'
            ? '● LIVE · refresh 10s'
            : season?.status ?? 'Loading'}
          {lastUpdated
            ? ` · ${lastUpdated.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}`
            : ''}
        </span>
      </div>

      <section className="relative overflow-hidden rounded-[30px] border border-[#38BDF8]/30 bg-[#050C14] p-6 text-[#F1F5F9] shadow-[0_20px_50px_rgba(0,0,0,0.3)] sm:p-8">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-[#38BDF8]/15 blur-3xl" />

        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center">
          <div className="relative h-24 w-24 shrink-0 overflow-hidden rounded-full border-2 border-[#7DD3FC]/50 bg-[#081320]">
            {ranking.profileImageUrl ? (
              <Image
                src={
                  ranking.profileImageUrl
                }
                alt=""
                fill
                unoptimized
                className="object-cover"
                sizes="96px"
              />
            ) : (
              <div className="grid h-full place-items-center text-[#7DD3FC]">
                <FcIcon name="trophy" size={38} />
              </div>
            )}
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-black uppercase tracking-[0.2em] text-[#7DD3FC]">
              FC Arena Ballon
            </p>

            <h2 className="mt-2 truncate text-3xl font-black text-[#F1F5F9] sm:text-4xl">
              {
                playerName
              }
            </h2>

            <p className="mt-2 font-mono text-xs text-[#94A3B8]">
              {
                ranking.playerCode ||
                'FC Arena Player'
              }
            </p>
          </div>

          <div className="sm:text-right">
            <p className="text-5xl font-black tabular-nums text-[#BAE6FD]">
              {
                ranking.rating
              }
            </p>

            <p className="mt-1 text-xs font-black uppercase tracking-widest text-[#94A3B8]">
              / 100 Rating
            </p>
          </div>
        </div>
      </section>

      <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <FcStatCard
          label="Matches"
          value={
            stat(
              ranking,
              'matches',
            )
          }
        />

        <FcStatCard
          label="Wins"
          value={
            stat(
              ranking,
              'wins',
            )
          }
          tone="emerald"
        />

        <FcStatCard
          label="Goals"
          value={
            stat(
              ranking,
              'goalsFor',
            )
          }
          tone="cyan"
        />

        <FcStatCard
          label="Clean Sheets"
          value={
            stat(
              ranking,
              'cleanSheets',
            )
          }
          tone="cyan"
        />

        <FcStatCard
          label="Goals Against"
          value={
            stat(
              ranking,
              'goalsAgainst',
            )
          }
          tone="slate"
        />

        <FcStatCard
          label="Goal Difference"
          value={
            stat(
              ranking,
              'goalDifference',
            )
          }
          tone="emerald"
        />

        <FcStatCard
          label="Titles"
          value={
            stat(
              ranking,
              'tournamentTitles',
            )
          }
          tone="cyan"
        />

        <FcStatCard
          label="Longest Streak"
          value={
            stat(
              ranking,
              'longestWinStreak',
            )
          }
          tone="cyan"
        />

        {breakdownMaximum.fantasy > 0 || ranking.ratingBreakdown.fantasy !== undefined ? (
          <FcStatCard
            label="Fantasy Pts"
            value={
              Number(
                stat(
                  ranking,
                  'fantasyPoints',
                ).toFixed(1),
              )
            }
            tone="cyan"
          />
        ) : null}
      </section>

      <details className="overflow-hidden rounded-[24px] border border-[var(--theme-border)] bg-[var(--theme-surface)]">
        <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 py-4 hover:bg-[var(--theme-primary-soft)]">
          <div>
            <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
              Why this rating?
            </p>
            <h2 className="mt-1 text-base font-black">
              Scoring formula
            </h2>
          </div>
          <span className="text-sm font-black text-[var(--theme-primary)]">
            / 100
          </span>
        </summary>

        <div className="grid gap-3 border-t border-[var(--theme-border)] p-5 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['Match Performance', breakdownMaximum.matchPerformance, 'Points per match + win rate'],
            ['Attack', breakdownMaximum.attack, 'Goals per match + total goals'],
            ['Defence', breakdownMaximum.defence, 'Clean sheets + low goals conceded'],
            ['Goal Difference', breakdownMaximum.goalDifference, 'Positive GD per match'],
            ['Big Matches', breakdownMaximum.bigMatches, 'QF/SF/Final wins + placements'],
            ['Consistency', breakdownMaximum.consistency, 'Win streak + low-loss rate'],
            ...(breakdownMaximum.fantasy > 0
              ? [['Arena Fantasy', breakdownMaximum.fantasy, 'Fantasy manager points normalized against contenders']]
              : []),
          ].map((rule) => (
            <div
              key={String(rule[0])}
              className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-black">
                  {rule[0]}
                </p>
                <span className="text-xs font-black text-[var(--theme-primary)]">
                  {rule[1]}
                </span>
              </div>
              <p className="mt-1 text-[11px] leading-5 text-[var(--theme-text-secondary)]">
                {rule[2]}
              </p>
            </div>
          ))}
        </div>
      </details>

      <FcPanel className="overflow-hidden">
        <div className="border-b border-[var(--theme-border)] p-5">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
            Transparent Rating
          </p>

          <h2 className="mt-1 text-xl font-black">
            Rating Breakdown
          </h2>
        </div>

        <div className="space-y-5 p-5">
          {Object.entries(
            breakdownLabels,
          )
            .filter(
              ([key]) =>
                key !== 'fantasy' ||
                breakdownMaximum.fantasy > 0 ||
                ranking.ratingBreakdown.fantasy !== undefined,
            )
            .map(
            (
              [
                key,
                label,
              ],
            ) => {
              const value =
                Number(
                  ranking
                    .ratingBreakdown[
                    key
                  ] ??
                    0,
                );

              const maximum =
                breakdownMaximum[
                  key
                ] ??
                1;

              const width =
                Math.max(
                  0,
                  Math.min(
                    100,
                    (
                      value /
                      maximum
                    ) *
                      100,
                  ),
                );

              return (
                <div
                  key={
                    key
                  }
                >
                  <div className="flex items-center justify-between gap-4 text-sm">
                    <span className="font-bold text-[var(--theme-text-secondary)]">
                      {
                        label
                      }
                    </span>

                    <span className="font-black tabular-nums">
                      {
                        value.toFixed(
                          1,
                        )
                      }{' '}
                      /{' '}
                      {
                        maximum
                      }
                    </span>
                  </div>

                  <div className="mt-2 h-2.5 overflow-hidden rounded-full bg-[var(--theme-border)]">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width:
                          width +
                          '%',
                        backgroundImage:
                          'linear-gradient(90deg, #38BDF8 0%, #7DD3FC 65%, #BAE6FD 100%)',
                      }}
                    />
                  </div>
                </div>
              );
            },
          )}
        </div>
      </FcPanel>
    </SecondaryFeaturePage>
  );
}
