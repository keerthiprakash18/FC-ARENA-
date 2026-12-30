'use client';

import { AwardCeremony } from '@/components/fc/award-ceremony';
import { AwardTrophyArt } from '@/components/fc/award-trophy-art';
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
  FcCrest,
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatCard,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import {
  TournamentNavigation,
} from '@/components/tournaments/tournament-navigation';
import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from '@/lib/auth-client';

interface EntrySummary {
  registrationId: string;
  name: string;
  logoUrl: string | null;
  members: Array<{
    userId: string;
    name: string;
    playerCode: string | null;
    profileImageUrl: string | null;
  }>;
}

interface AwardWinner {
  userId: string;
  name: string;
  playerCode: string | null;
  profileImageUrl: string | null;
  description: string | null;
  metadata: Record<string, unknown> | null;
}

interface TournamentSummary {
  version: number;
  tournament: {
    id: string;
    name: string;
    code: string;
    mode: string;
    format: string;
    competitionFormat: string;
    logoUrl: string | null;
    completedAt: string | null;
  };
  placements: {
    champion: EntrySummary | null;
    runnerUp: EntrySummary | null;
    thirdPlace: EntrySummary[];
  };
  awards: {
    goldenBoot: AwardWinner[];
    goldenGlove: AwardWinner[];
    playerOfTournament: AwardWinner[];
  };
  teamHonours?: {
    scope: 'TEAM';
    source: 'CONFIRMED_FIXTURE_RESULTS';
    goldenBoot: Array<{ entry: EntrySummary | null; goals: number; matches: number }>;
    defensiveRecord: Array<{ entry: EntrySummary | null; cleanSheets: number; matches: number }>;
  } | null;
  stats: {
    entries: number;
    completedMatches: number;
    totalGoals: number;
    averageGoalsPerMatch: number;
    highestScoringTeam: {
      entry: EntrySummary | null;
      goals: number;
    } | null;
    bestDefence: {
      entry: EntrySummary | null;
      goalsAgainst: number;
    } | null;
    biggestWin: {
      margin: number;
      roundName: string;
      home: EntrySummary | null;
      away: EntrySummary | null;
      homeScore: number;
      awayScore: number;
    } | null;
  };
}

interface SummaryResponse {
  available: boolean;
  tournament: {
    id: string;
    name: string;
    code: string;
    status: string;
    logoUrl: string | null;
  };
  summary: TournamentSummary | null;
  publishedAt: string | null;
  legacyDerived: boolean;
}

function PodiumCard({
  label,
  kind,
  entry,
  featured = false,
}: {
  label: string;
  kind: 'champion' | 'runner-up' | 'third';
  entry: EntrySummary | null;
  featured?: boolean;
}) {
  return (
    <FcPanel
      className={
        featured
          ? 'fc-award-reveal relative overflow-hidden border-[#38bdf8]/45 bg-[#081320] p-5 text-center text-[#f6f8f7] shadow-[0_18px_40px_rgba(56,189,248,0.14)] md:-translate-y-2'
          : 'fc-award-reveal relative overflow-hidden p-5 text-center'
      }
    >
      <div className="mx-auto flex justify-center">
        <AwardTrophyArt kind={kind} size={featured ? 56 : 46} />
      </div>
      <p className={`mt-3 text-[10px] font-black uppercase tracking-[0.2em] ${featured ? 'text-[#7dd3fc]' : 'theme-muted'}`}>
        {label}
      </p>
      <div className="mt-3 flex justify-center">
        <FcCrest
          name={entry?.name ?? label}
          imageUrl={entry?.logoUrl}
          size="lg"
        />
      </div>
      <h3 className={`mt-3 font-black ${featured ? 'text-xl text-[#bae6fd]' : 'theme-text text-lg'}`}>
        {entry?.name ?? 'Not awarded'}
      </h3>
      {entry?.members?.length ? (
        <p className={`mt-1.5 text-xs leading-5 ${featured ? 'text-[#b9c7d0]' : 'theme-secondary-text'}`}>
          {entry.members.map((member) => member.name).join(' • ')}
        </p>
      ) : null}
    </FcPanel>
  );
}

function AwardCard({
  kind,
  title,
  winners,
}: {
  kind: 'boot' | 'glove' | 'playmaker';
  title: string;
  winners: AwardWinner[];
}) {
  return (
    <FcPanel className="fc-award-reveal relative overflow-hidden p-4 sm:p-5">
      <div className="flex items-center gap-3">
        <AwardTrophyArt kind={kind} size={46} />
        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-[#0369a1] dark:text-[#7dd3fc]">
          {title}
        </p>
      </div>
      {winners.length ? (
        <div className="mt-3.5 space-y-3">
          {winners.map((winner) => (
            <div key={winner.userId} className="flex items-start gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3">
              <FcCrest name={winner.name} imageUrl={winner.profileImageUrl} size="sm" />
              <div className="min-w-0 flex-1">
                <p className="theme-text truncate text-base font-bold">{winner.name}</p>
                <p className="theme-muted mt-0.5 font-mono text-[10px]">
                  {winner.playerCode || 'FC Arena Player'}
                </p>
                {winner.description ? (
                  <p className="theme-secondary-text mt-1.5 text-xs leading-5">
                    {winner.description}
                  </p>
                ) : null}
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className="theme-muted mt-3 text-sm">Not awarded for this tournament.</p>
      )}
    </FcPanel>
  );
}

export default function TournamentSummaryPage() {
  const { tournamentId } =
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
    data,
    setData,
  ] =
    useState<SummaryResponse | null>(
      null,
    );

  const [
    error,
    setError,
  ] =
    useState('');

  useEffect(() => {
    let active = true;

    void (async () => {
      try {
        const [
          current,
          response,
        ] =
          await Promise.all([
            getCurrentUser(),
            authenticatedRequest<{
              success: true;
              data: SummaryResponse;
              error: null;
            }>(
              `/tournaments/${tournamentId}/summary`,
            ),
          ]);

        if (!active) {
          return;
        }

        setUser(current);
        setData(response.data);
      } catch (err) {
        if (!active) {
          return;
        }

        setError(
          err instanceof Error
            ? err.message
            : 'Unable to load tournament summary.',
        );
      }
    })();

    return () => {
      active = false;
    };
  }, [
    router,
    tournamentId,
  ]);

  if (error && (!user || !data)) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message={error} onRetry={() => window.location.reload()} />
      </AppShell>
    );
  }

  if (
    !user ||
    !data
  ) {
    return (
      <FcLoadingScreen
        label="Loading Tournament Summary..."
      />
    );
  }

  if (
    !data.available ||
    !data.summary
  ) {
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
              `/tournaments/${tournamentId}`
            }
            backLabel="Tournament Overview"
            eyebrow={
              data.tournament
                .name
            }
            title="Tournament Summary"
            subtitle="The official recap unlocks after the tournament is completed and verified."
          />

          <TournamentNavigation
            tournamentId={
              tournamentId
            }
          />

          <FcEmptyState
            title="Summary not published yet"
            description="Complete every required match, verify the results, then complete the tournament from Awards. FC Arena will lock the final podium, awards and competition statistics into this summary."
            actionLabel="Open Awards"
            actionHref={
              `/tournaments/${tournamentId}/achievements`
            }
          />
        </div>
      </AppShell>
    );
  }

  const summary =
    data.summary;

  const thirdPlace =
    summary.placements
      .thirdPlace;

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
            `/tournaments/${tournamentId}`
          }
          backLabel="Tournament Overview"
          eyebrow="Official Tournament Recap"
          title={
            summary.tournament
              .name
          }
          subtitle="Final placements, individual honours and verified competition statistics."
        />

        <TournamentNavigation
          tournamentId={
            tournamentId
          }
        />

        <Link href={`/tournaments/${tournamentId}/report`} className="theme-primary-button inline-flex min-h-12 items-center rounded-xl px-5 text-sm font-bold">View & Export Full Report →</Link>

        <section className="fc-stadium-surface relative overflow-hidden rounded-[30px] border border-sky-300/20 p-6 sm:p-8">
          <div className="relative z-10 flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <div className="flex flex-wrap gap-2">
                <FcStatusBadge
                  label="COMPLETED"
                  tone="emerald"
                />
                <FcStatusBadge
                  label={
                    summary.tournament
                      .competitionFormat
                  }
                  tone="cyan"
                />
                {data.legacyDerived ? (
                  <FcStatusBadge
                    label="LEGACY RECAP"
                    tone="slate"
                  />
                ) : null}
              </div>

              <p className="mt-7 text-[10px] font-black uppercase tracking-[0.24em] text-[var(--theme-primary)]">
                🏆 Champions
              </p>

              <h1 className="mt-2 text-4xl font-black tracking-[-0.04em] sm:text-6xl">
                {
                  summary.placements
                    .champion
                    ?.name ??
                  'Champion'
                }
              </h1>

              <p className="mt-3 max-w-2xl text-sm leading-6 text-[var(--theme-text-secondary)]">
                {
                  summary.tournament
                    .completedAt
                    ? `Completed ${new Date(
                        summary.tournament.completedAt,
                      ).toLocaleDateString()}`
                    : 'Official FC Arena tournament summary'
                }
              </p>
            </div>

            <FcCrest
              name={
                summary.placements
                  .champion
                  ?.name ??
                summary.tournament
                  .name
              }
              imageUrl={
                summary.placements
                  .champion
                  ?.logoUrl ??
                summary.tournament
                  .logoUrl
              }
              size="lg"
            />
          </div>
        </section>

        <section>
          <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
                Final Standings
              </p>
              <h2 className="mt-1 text-2xl font-black">
                Tournament Podium
              </h2>
            </div>

            <Link
              href="/tournaments/history"
              className="text-sm font-black text-sky-300"
            >
              Tournament History →
            </Link>
          </div>

          {summary.placements.champion && <AwardCeremony variant="champion" title="Champion" winner={summary.placements.champion.name} />}
          <div className="grid gap-4 md:grid-cols-3 md:items-end">
            <PodiumCard
              label="Runner-Up"
              kind="runner-up"
              entry={
                summary.placements
                  .runnerUp
              }
            />

            <PodiumCard
              label="Champion"
              kind="champion"
              featured
              entry={
                summary.placements
                  .champion
              }
            />

            <PodiumCard
              label={
                thirdPlace.length >
                1
                  ? 'Joint Third'
                  : 'Third Place'
              }
              kind="third"
              entry={
                thirdPlace[0] ??
                null
              }
            />
          </div>

          {thirdPlace.length >
          1 ? (
            <p className="mt-3 text-center text-xs text-[var(--theme-text-secondary)]">
              Joint third: {
                thirdPlace
                  .map(
                    (
                      entry,
                    ) =>
                      entry.name,
                  )
                  .join(' • ')
              }
            </p>
          ) : null}
        </section>

        {summary.teamHonours ? (
          <section id="team-honours" aria-label="Official team honours" className="scroll-mt-24 space-y-3">
            <div>
              <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-primary)]">Verified Team Honours</p>
              <h2 className="mt-1 text-xl font-black">Official DUO / TEAM Trophy Archive</h2>
              <p className="mt-1 text-xs leading-5 text-[var(--theme-text-secondary)]">
                Recorded at finalisation from confirmed team fixtures. Individual awards below use separate verified player data.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-2">
              {[
                { id: 'team-boot', label: 'Team Golden Boot', icon: '⚽',
                  winners: summary.teamHonours.goldenBoot.map(row => ({ entry: row.entry, value: row.goals, unit: 'verified goals' })) },
                { id: 'team-defence', label: 'Team Defensive Record', icon: '🛡️',
                  winners: summary.teamHonours.defensiveRecord.map(row => ({ entry: row.entry, value: row.cleanSheets, unit: 'clean sheets' })) },
              ].map(category => (
                <FcPanel key={category.id} className="p-4 sm:p-5">
                  <h3 className="flex items-center gap-2.5 text-base font-black">
                    <AwardTrophyArt kind={category.id === 'team-boot' ? 'boot' : 'glove'} size={34} />
                    <span>{category.label}</span>
                  </h3>
                  {category.winners.length ? category.winners.map(winner => (
                    <div key={winner.entry?.registrationId ?? category.id} className="mt-3 flex items-center gap-3">
                      <FcCrest name={winner.entry?.name ?? 'Team'} imageUrl={winner.entry?.logoUrl} size="sm" />
                      <p className="min-w-0 text-sm"><strong className="block truncate">{winner.entry?.name ?? 'Team'}</strong>
                        <span className="theme-muted">{winner.value} {winner.unit}</span></p>
                    </div>
                  )) : <p className="theme-muted mt-3 text-xs">No eligible verified winner for this award.</p>}
                </FcPanel>
              ))}
            </div>
          </section>
        ) : null}

        <section>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
            Tournament Honours
          </p>
          <h2 className="mt-1 text-2xl font-black">
            Individual Awards
          </h2>

          {summary.awards.goldenBoot.length > 0 && <AwardCeremony variant="boot" title="Golden Boot"
            winner={summary.awards.goldenBoot.map(winner => winner.name).join(' · ')} />}
          <div className="mt-4 grid gap-4 md:grid-cols-3">
            <AwardCard
              kind="boot"
              title="Golden Boot"
              winners={
                summary.awards
                  .goldenBoot
              }
            />
            <AwardCard
              kind="glove"
              title="Golden Glove"
              winners={
                summary.awards
                  .goldenGlove
              }
            />
            <AwardCard
              kind="playmaker"
              title="Player of the Tournament"
              winners={
                summary.awards
                  .playerOfTournament
              }
            />
          </div>
        </section>

        <section>
          <p className="text-[10px] font-black uppercase tracking-[0.2em] text-[var(--theme-text-secondary)]">
            Competition Numbers
          </p>
          <h2 className="mt-1 text-2xl font-black">
            Tournament Statistics
          </h2>

          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
            <FcStatCard
              label="Entries"
              value={
                summary.stats
                  .entries
              }
            />
            <FcStatCard
              label="Matches"
              value={
                summary.stats
                  .completedMatches
              }
              tone="emerald"
            />
            <FcStatCard
              label="Goals"
              value={
                summary.stats
                  .totalGoals
              }
              tone="amber"
            />
            <FcStatCard
              label="Goals / Match"
              value={
                summary.stats
                  .averageGoalsPerMatch
              }
              tone="slate"
            />
          </div>

          <div className="mt-4 grid gap-4 lg:grid-cols-3">
            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-sky-300">
                Highest Scoring Team
              </p>
              <p className="mt-3 text-xl font-black">
                {
                  summary.stats
                    .highestScoringTeam
                    ?.entry?.name ??
                  '—'
                }
              </p>
              <p className="mt-1 text-sm text-[var(--theme-text-secondary)]">
                {
                  summary.stats
                    .highestScoringTeam
                    ? `${summary.stats.highestScoringTeam.goals} goals`
                    : 'No verified data'
                }
              </p>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-emerald-300">
                Best Defence
              </p>
              <p className="mt-3 text-xl font-black">
                {
                  summary.stats
                    .bestDefence
                    ?.entry?.name ??
                  '—'
                }
              </p>
              <p className="mt-1 text-sm text-[var(--theme-text-secondary)]">
                {
                  summary.stats
                    .bestDefence
                    ? `${summary.stats.bestDefence.goalsAgainst} goals conceded`
                    : 'No verified data'
                }
              </p>
            </FcPanel>

            <FcPanel className="p-5">
              <p className="text-[10px] font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
                Biggest Win
              </p>
              {summary.stats
                .biggestWin ? (
                <>
                  <p className="mt-3 text-xl font-black">
                    {
                      summary.stats
                        .biggestWin
                        .home?.name ??
                      'Home'
                    }{' '}
                    {
                      summary.stats
                        .biggestWin
                        .homeScore
                    }
                    {' – '}
                    {
                      summary.stats
                        .biggestWin
                        .awayScore
                    }{' '}
                    {
                      summary.stats
                        .biggestWin
                        .away?.name ??
                      'Away'
                    }
                  </p>
                  <p className="mt-1 text-sm text-[var(--theme-text-secondary)]">
                    {
                      summary.stats
                        .biggestWin
                        .roundName
                    }
                  </p>
                </>
              ) : (
                <p className="mt-3 text-sm text-[var(--theme-text-secondary)]">
                  No verified data
                </p>
              )}
            </FcPanel>
          </div>
        </section>
      </div>
    </AppShell>
  );
}
