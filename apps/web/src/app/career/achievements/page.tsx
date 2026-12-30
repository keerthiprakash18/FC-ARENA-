'use client';

import Link from 'next/link';
import { useCareerData, careerHref, type CareerScopeData } from '@/lib/career-scope';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { CareerLeagueFilter } from '@/components/career/career-league-filter';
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
  CareerNavigation,
} from '@/components/career/career-navigation';
import {
  AwardEmblem,
  awardEmblemKind,
  cleanHonourTitle,
} from '@/components/fc/premium-ui';
import {
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
} from '@/components/fc/fc-ui';

import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface Achievement {
  id: string;
  type: string;
  title: string;
  description: string | null;
  awardedAt: string;

  tournament: {
    id: string;
    name: string;
    code: string;
  };
}

interface SeasonalAward {
  id: string;
  type: string;
  title: string;
  description: string | null;
  awardedAt: string;
  seasonId: string;
}

interface CareerData extends CareerScopeData {
  profile: {
    fullName: string;
    identity: {
      inGameName: string;
    } | null;
  };

  achievements:
    Achievement[];
}

interface AwardsOverview {
  trophyCabinet:
    Record<string, number>;
  mySeasonalAwards:
    SeasonalAward[];
}

function publicName(
  type: string,
) {
  if (
    type ===
    'BEST_PLAYER'
  ) {
    return 'Player of the Tournament';
  }

  if (
    type ===
    'FC_ARENA_BALLON'
  ) {
    return 'FC Arena Ballon';
  }

  return type
    .replaceAll(
      '_',
      ' ',
    )
    .toLowerCase()
    .replace(
      /\b\w/g,
      (
        character,
      ) =>
        character.toUpperCase(),
    );
}

export default function CareerAchievementsPage() {
  const { user, career, leagueId, ...careerLoad } = useCareerData<CareerData>();
  const [overallAwards, setOverallAwards] = useState<AwardsOverview | null>(null);
  const awardLoad = useRecoverableLoad(async signal => {
    if (leagueId) return;
    const response = await authenticatedRequest<{ data: AwardsOverview }>('/awards/overview', { signal });
    if (!signal.aborted) setOverallAwards(response.data);
  }, leagueId ?? 'overall');
  const error = careerLoad.error || (!leagueId ? awardLoad.error : '');
  if (error) return <AppShell><FcErrorState message={error} onRetry={() => { careerLoad.retry(); awardLoad.retry(); }} /></AppShell>;
  if (!user || !career || (!leagueId && !overallAwards)) return <FcLoadingScreen label="Loading Achievements..." />;
  const awards: AwardsOverview = leagueId ? {
    trophyCabinet: career.achievements.reduce<Record<string, number>>((counts, achievement) => {
      const key = achievement.type === 'BEST_PLAYER' ? 'PLAYER_OF_TOURNAMENT' : achievement.type;
      counts[key] = (counts[key] ?? 0) + 1; return counts;
    }, {}), mySeasonalAwards: [],
  } : overallAwards!;

  const playerName =
    career.profile.identity
      ?.inGameName ||
    career.profile.fullName;

  const cabinet = [
    [
      'FC_ARENA_BALLON',
      'FC Arena Ballon',
    ],
    [
      'TOURNAMENT_CHAMPION',
      'Championships',
    ],
    [
      'GOLDEN_BOOT',
      'Golden Boot',
    ],
    [
      'GOLDEN_GLOVE',
      'Golden Glove',
    ],
    [
      'PLAYER_OF_TOURNAMENT',
      'Player of Tournament',
    ],
    [
      'RISING_STAR',
      'Rising Star',
    ],
    [
      'WINNING_STREAK',
      'Winning Streak',
    ],
    [
      'TOURNAMENT_PARTICIPATION',
      'Participation',
    ],
  ] as const;

  const noAwards =
    career.achievements
      .length ===
      0 &&
    awards.mySeasonalAwards
      .length ===
      0;

  return (
    <AppShell
      playerName={
        playerName
      }
    >
      <div className="space-y-6">
        <BackHeader
          backHref={careerHref('/career', leagueId)}
          backLabel="Career Stats"
          eyebrow="Player Career"
          title="Trophy Cabinet"
          subtitle="Tournament honours, FC Arena Ballon awards and verified milestones."
        />

        <CareerNavigation />
        <CareerLeagueFilter data={career} />

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {cabinet.map(
            (
              [
                type,
                label,
              ],
            ) => (
              <FcPanel
                key={
                  type
                }
                className="flex flex-col items-start gap-2.5 p-4"
              >
                <AwardEmblem kind={awardEmblemKind(type)} className="!h-14 !w-12" />

                <p className="text-sm font-black">
                  {
                    label
                  }
                </p>

                <p className="text-2xl font-black text-[var(--theme-primary)] dark:text-[var(--theme-primary)] tabular-nums">
                  {
                    awards
                      .trophyCabinet[
                      type
                    ] ??
                    0
                  }
                </p>
              </FcPanel>
            ),
          )}
        </section>

        {noAwards ? (
          <FcEmptyState
            title="No achievements yet"
            description="Tournament awards, Ballon honours and milestones will appear here after they are generated."
            actionLabel="Open Tournaments"
            actionHref="/tournaments"
          />
        ) : (
          <>
            {awards
              .mySeasonalAwards
              .length >
            0 ? (
              <section>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-primary)]">
                  Seasonal Honours
                </p>

                <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {awards.mySeasonalAwards.map(
                    (
                      award,
                    ) => (
                      <Link
                        key={
                          award.id
                        }
                        href={
                          `/awards/ballon/${award.seasonId}`
                        }
                        className="group"
                      >
                        <FcPanel className="h-full border-sky-400/20 p-5 transition group-hover:border-sky-400/45">
                          <AwardEmblem kind={awardEmblemKind(award.type)} className="!h-16 !w-[54px]" />

                          <p className="mt-4 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)] dark:text-[var(--theme-primary)]">
                            {publicName(
                              award.type,
                            )}
                          </p>

                          <h2 className="mt-2 text-lg font-black">
                            {cleanHonourTitle(award.title)}
                          </h2>

                          {award.description ? (
                            <p className="mt-3 text-sm leading-6 text-[var(--theme-text-secondary)]">
                              {
                                award.description
                              }
                            </p>
                          ) : null}

                          <p className="mt-4 text-xs theme-muted">
                            {new Date(
                              award.awardedAt,
                            ).toLocaleDateString()}
                          </p>
                        </FcPanel>
                      </Link>
                    ),
                  )}
                </div>
              </section>
            ) : null}

            {career.achievements
              .length >
            0 ? (
              <section>
                <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
                  Tournament Honours
                </p>

                <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
                  {career.achievements.map(
                    (
                      achievement,
                    ) => (
                      <Link
                        key={
                          achievement.id
                        }
                        href={
                          `/tournaments/${achievement.tournament.id}/achievements`
                        }
                        className="group"
                      >
                        <FcPanel className="h-full border-sky-400/20 p-5 transition group-hover:border-sky-400/45">
                          <AwardEmblem kind={awardEmblemKind(achievement.type)} className="!h-16 !w-[54px]" />

                          <p className="mt-4 text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-text-secondary)]">
                            {publicName(
                              achievement.type,
                            )}
                          </p>

                          <h2 className="mt-2 text-lg font-black">
                            {cleanHonourTitle(achievement.title)}
                          </h2>

                          <p className="mt-2 text-sm font-black text-[var(--theme-primary)]">
                            {
                              achievement
                                .tournament
                                .name
                            }
                          </p>

                          {achievement.description ? (
                            <p className="mt-3 text-sm leading-6 text-[var(--theme-text-secondary)]">
                              {
                                achievement.description
                              }
                            </p>
                          ) : null}

                          <p className="mt-4 text-xs theme-muted">
                            {new Date(
                              achievement.awardedAt,
                            ).toLocaleDateString()}
                          </p>
                        </FcPanel>
                      </Link>
                    ),
                  )}
                </div>
              </section>
            ) : null}
          </>
        )}

        <Link
          href="/awards"
          className="inline-flex min-h-11 items-center rounded-xl border border-sky-400/60 bg-gradient-to-br from-blue-600 to-sky-600 px-5 py-3 text-sm font-extrabold text-white shadow-lg shadow-blue-950/30"
        >
          Open Hall of Honours →
        </Link>
      </div>
    </AppShell>
  );
}
