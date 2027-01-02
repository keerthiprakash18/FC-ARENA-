'use client';

import Link from 'next/link';
import { AwardEmblem, awardEmblemKind, cleanHonourTitle, PremiumHero } from '@/components/fc/premium-ui';
import { ShareCard } from '@/components/fc/share-card';
import { PublicPlayerCard } from '@/components/experience/player-identity-card';
import {
  useEffect,
  useState,
} from 'react';

import {
  useParams,
} from 'next/navigation';

import {
  FcEmptyState,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';

import {
  SecondaryFeaturePage,
} from '@/components/fc/secondary-feature-page';

import {
  authenticatedRequest,
  getCurrentUser,
  type CurrentUser,
} from '@/lib/auth-client';

interface PublicFairPlay {
  score: number;
  status: string;
  activePenaltyEvents: number;
  commendations: number;
  lastUpdatedAt: string | null;
  detailVisibility: string;
}

interface PublicPlayerData {
  player: {
    userId: string;
    fullName: string;
    inGameName: string | null;
    playerCode: string;
    profileImageUrl: string | null;
    joinedAt: string;
    verified: boolean;
  };

  leagues: Array<{
    type: string;
    joinedAt: string;

    league: {
      id: string;
      name: string;
      logoUrl: string | null;
      region: string | null;
    };
  }>;

  lifetimeStatistics: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    winRate: number;
    achievements: number;
    seasonalAwards: number;
  };

  achievements: Array<{
    id: string;
    type: string;
    title: string;
    description: string | null;
    awardedAt: string;

    tournament: {
      id: string;
      name: string;
      code: string;
      completedAt: string | null;

      league: {
        id: string;
        name: string;
      };
    };
  }>;

  seasonalAwards: Array<{
    id: string;
    type: string;
    title: string;
    description: string | null;
    awardedAt: string;

    season: {
      id: string;
      name: string;
      status: string;
      startAt: string;
      endAt: string;
    };
  }>;

  ballonHistory: Array<{
    rank: number;
    rating: number;
    createdAt: string;

    season: {
      id: string;
      name: string;
      status: string;
      startAt: string;
      endAt: string;
    };
  }>;
}

function nameFor(
  data:
    PublicPlayerData,
) {
  return (
    data.player
      .inGameName ||
    data.player
      .fullName
  );
}

export default function PublicPlayerPage() {
  const params =
    useParams<{
      userId: string;
    }>();

  const [
    data,
    setData,
  ] =
    useState<PublicPlayerData | null>(
      null,
    );

  const [
    error,
    setError,
  ] =
    useState('');

  const [
    fairPlay,
    setFairPlay,
  ] =
    useState<PublicFairPlay | null>(
      null,
    );

  const [viewer, setViewer] = useState<CurrentUser | null>(null);

  useEffect(() => {
    void getCurrentUser()
      .then((current) => setViewer(current))
      .catch(() => setViewer(null));
  }, []);

  useEffect(() => {
    let active = true;
    setData(null);
    setError('');
    void authenticatedRequest<{
      success: true;
      data: PublicPlayerData;
      error: null;
    }>(
      `/discover/players/${params.userId}`,
    )
      .then(
        (
          response,
        ) => {
          if (active) setData(response.data);
        },
      )
      .catch(
        (
          err,
        ) => {
          if (active) {
            setError(
              err instanceof Error
                ? err.message
                : 'Unable to load player.',
            );
          }
        },
      );
    return () => {
      active = false;
    };
  }, [
    params.userId,
  ]);

  useEffect(() => {
    let active = true;
    setFairPlay(null);
    void authenticatedRequest<{
      success: true;

      data: {
        fairPlay:
          PublicFairPlay;
      };

      error: null;
    }>(
      `/fair-play/players/${params.userId}`,
    )
      .then(
        (
          response,
        ) => {
          if (active) setFairPlay(response.data.fairPlay);
        },
      )
      .catch(
        () => {
          if (active) setFairPlay(null);
        },
      );
    return () => {
      active = false;
    };
  }, [
    params.userId,
  ]);

  return (
    <SecondaryFeaturePage
      eyebrow="Discover Player"
      title={
        data
          ? nameFor(
              data,
            )
          : 'Player Profile'
      }
      subtitle="Public FC Arena competition identity, verified statistics and honours."
      backHref="/discover"
      backLabel="Discover"
      className="premium-player-page"
      header={data ? <PremiumHero eyebrow="FC Arena · Player identity" title={nameFor(data)} description="Verified competition statistics and a career built on the pitch." action={<div className="flex flex-col items-start gap-4 lg:items-end"><PublicPlayerCard userId={data.player.userId} player={{ name: nameFor(data), code: data.player.playerCode, avatar: data.player.profileImageUrl, verified: data.player.verified, matches: data.lifetimeStatistics.matches, wins: data.lifetimeStatistics.wins, goals: data.lifetimeStatistics.goalsFor, winRate: data.lifetimeStatistics.winRate }} /><div className="flex flex-wrap gap-2">{viewer?.player?.playerCode && viewer.id !== data.player.userId && !/^DEL-/i.test(data.player.playerCode) ? <Link href={`/public/h2h/${encodeURIComponent(viewer.player.playerCode)}/${encodeURIComponent(data.player.playerCode)}`} className="inline-flex min-h-10 items-center rounded-xl border border-emerald-400/45 bg-emerald-500/15 px-4 text-xs font-bold uppercase tracking-[0.08em] text-emerald-700 transition hover:bg-emerald-500/25 dark:text-emerald-300">H2H vs You</Link> : null}{!/^DEL-/i.test(data.player.playerCode) ? <Link href={`/public/players/${encodeURIComponent(data.player.playerCode)}#compare-h2h`} className="inline-flex min-h-10 items-center rounded-xl border border-sky-400/40 bg-sky-500/12 px-4 text-xs font-bold uppercase tracking-[0.08em] text-sky-700 transition hover:bg-sky-500/22 dark:text-[#bae6fd]">Compare Opponents</Link> : null}<ShareCard label="Share player card" filename="fc-arena-player" aspect="story" accent="cyan" shareUrl={`https://fcarena.in/public/players/${encodeURIComponent(data.player.playerCode)}`} title={nameFor(data)} lines={[data.player.playerCode, `${data.lifetimeStatistics.matches} matches · ${data.lifetimeStatistics.wins} wins`, `${data.lifetimeStatistics.goalsFor} goals · ${data.lifetimeStatistics.winRate}% win rate`]} /></div></div>}>
        <div className="premium-hero-tags"><span>{data.player.playerCode}</span><span>Member since {new Date(data.player.joinedAt).toLocaleDateString()}</span>{data.player.verified ? <FcStatusBadge label="Verified" tone="emerald" /> : null}</div>
        {fairPlay ? <div className="premium-player-fair-play"><strong>{fairPlay.score}</strong><div><p>Fair Play · {fairPlay.status.replaceAll('_', ' ')}</p><small>Summary only · event details private</small></div></div> : null}
      </PremiumHero> : undefined}
    >
      {!data &&
      !error ? (
        <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)]">
          Loading public player profile...
        </FcPanel>
      ) : null}

      {error ? (
        <FcEmptyState
          title="Player unavailable"
          description={
            error
          }
          actionLabel="Back to Discover"
          actionHref="/discover"
        />
      ) : null}

      {data ? (
        <>
          <section className="premium-metrics premium-player-metrics" aria-label="Player career summary">
            {[
              [
                'Matches',
                data
                  .lifetimeStatistics
                  .matches,
              ],
              [
                'Wins',
                data
                  .lifetimeStatistics
                  .wins,
              ],
              [
                'Win Rate',
                `${data.lifetimeStatistics.winRate}%`,
              ],
              [
                'Goals',
                data
                  .lifetimeStatistics
                  .goalsFor,
              ],
              [
                'GD',
                data
                  .lifetimeStatistics
                  .goalDifference,
              ],
              [
                'Awards',
                data
                  .lifetimeStatistics
                  .achievements,
              ],
              [
                'Season Honours',
                data
                  .lifetimeStatistics
                  .seasonalAwards,
              ],
            ].map(
              (
                item,
              ) => (
                <FcPanel
                  key={
                    item[0]
                  }
                  className="p-4 text-center"
                >
                  <p className="text-xl font-black">
                    {
                      item[1]
                    }
                  </p>

                  <p className="mt-1 text-[11px] font-bold uppercase tracking-wider theme-muted">
                    {
                      item[0]
                    }
                  </p>
                </FcPanel>
              ),
            )}
          </section>

          <section className="premium-spread">
            <FcPanel className="p-5">
              <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                League Identity
              </p>

              <h2 className="mt-1 text-xl font-black">
                Leagues
              </h2>

              <div className="mt-4 space-y-2">
                {data.leagues.map(
                  (
                    membership,
                  ) => (
                    <div
                      key={
                        membership
                          .league.id
                      }
                      className="flex items-center justify-between gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3"
                    >
                      <div className="min-w-0">
                        <p className="truncate font-black">
                          {
                            membership
                              .league
                              .name
                          }
                        </p>

                        <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                          {
                            membership
                              .league
                              .region ||
                            'FC Arena League'
                          }
                        </p>
                      </div>

                      <FcStatusBadge
                        label={
                          membership.type
                        }
                        tone={
                          membership.type ===
                          'PRIMARY'
                            ? 'cyan'
                            : 'slate'
                        }
                      />
                    </div>
                  ),
                )}

                {data.leagues
                  .length ===
                  0 ? (
                  <p className="text-sm text-[var(--theme-text-secondary)]">
                    No current League membership.
                  </p>
                ) : null}
              </div>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                Ballon History
              </p>

              <h2 className="mt-1 text-xl font-black">
                Seasonal Record
              </h2>

              <div className="mt-4 space-y-2">
                {data
                  .ballonHistory
                  .map(
                    (
                      row,
                    ) => (
                      <Link
                        key={
                          row
                            .season
                            .id
                        }
                        href={
                          `/awards/ballon/${row.season.id}`
                        }
                        className="flex items-center justify-between gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3 transition hover:border-[var(--theme-primary)]/45"
                      >
                        <div className="min-w-0">
                          <p className="truncate font-black">
                            {
                              row
                                .season
                                .name
                            }
                          </p>

                          <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                            Rating{' '}
                            {
                              row.rating
                            }
                          </p>
                        </div>

                        <span className="text-xl font-black text-[var(--theme-primary)]">
                          #
                          {
                            row.rank
                          }
                        </span>
                      </Link>
                    ),
                  )}

                {data
                  .ballonHistory
                  .length ===
                  0 ? (
                  <p className="text-sm text-[var(--theme-text-secondary)]">
                    No locked Ballon ranking history yet.
                  </p>
                ) : null}
              </div>
            </FcPanel>
          </section>

          <section>
            <div className="mb-3 flex items-end justify-between gap-3">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                  Trophy Cabinet
                </p>

                <h2 className="mt-1 text-xl font-black">
                  Honours
                </h2>
              </div>

              <Link
                href="/awards/hall-of-fame"
                className="text-xs font-black text-[var(--theme-primary)]"
              >
                Hall of Fame →
              </Link>
            </div>

            <div className="premium-player-honours">
              {data
                .seasonalAwards
                .map(
                  (
                    award,
                  ) => (
                    <Link
                      key={
                        award.id
                      }
                      href={
                        `/awards/ballon/${award.season.id}`
                      }
                    >
                      <FcPanel className="premium-honour-row h-full border-sky-400/15 p-4">
                        <AwardEmblem kind={awardEmblemKind(award.type)} />
                        <div>
                        <p className="text-[10px] font-black uppercase tracking-wider text-[var(--theme-primary)]">
                          Seasonal Honour
                        </p>

                        <p className="mt-2 font-black">
                          {cleanHonourTitle(award.title)}
                        </p>

                        <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                          {
                            award
                              .season
                              .name
                          }
                        </p>
                        </div>
                      </FcPanel>
                    </Link>
                  ),
                )}

              {data
                .achievements
                .map(
                  (
                    achievement,
                  ) => (
                    <FcPanel
                      key={
                        achievement.id
                      }
                      className="premium-honour-row h-full p-4"
                    >
                      <AwardEmblem kind={awardEmblemKind(achievement.type)} />
                      <div>
                      <p className="text-[11px] font-black uppercase tracking-wider text-[var(--theme-primary)]">
                        Tournament Honour
                      </p>

                      <p className="mt-2 font-black">
                        {cleanHonourTitle(achievement.title)}
                      </p>

                      <p className="mt-1 text-xs text-[var(--theme-text-secondary)]">
                        {
                          achievement
                            .tournament
                            .name
                        }{' '}
                        ·{' '}
                        {
                          achievement
                            .tournament
                            .league
                            .name
                        }
                      </p>
                      </div>
                    </FcPanel>
                  ),
                )}

              {data
                .seasonalAwards
                .length ===
                0 &&
              data
                .achievements
                .length ===
                0 ? (
                <FcPanel className="p-8 text-center text-sm text-[var(--theme-text-secondary)] md:col-span-2">
                  No major honours recorded yet.
                </FcPanel>
              ) : null}
            </div>
          </section>
        </>
      ) : null}
    </SecondaryFeaturePage>
  );
}
