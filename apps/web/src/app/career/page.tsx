'use client';

import Link from 'next/link';
import {
  useCareerData,
  careerHref,
  type CareerScopeData,
} from '@/lib/career-scope';
import type { PerformanceMatch } from '@/lib/player-performance';
import { CareerLeagueFilter } from '@/components/career/career-league-filter';
import { CareerNavigation } from '@/components/career/career-navigation';
import { PlayerPerformancePreview } from '@/components/career/player-performance';
import { ShareCard } from '@/components/fc/share-card';
import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
import {
  FcCrest,
  FcErrorState,
  FcLoadingScreen,
  FcPanel,
  FcStatusBadge,
} from '@/components/fc/fc-ui';
import styles from '@/components/career/career.module.css';

interface CareerData extends CareerScopeData {
  profile: {
    fullName: string;
    playerCode: string | null;
    profileImageUrl: string | null;
    identity: { inGameName: string; isVerified: boolean } | null;
    primaryLeague: { league: { id: string; name: string } } | null;
    secondaryLeague: { league: { id: string; name: string } } | null;
  };
  lifetimeStatistics: {
    matches: number;
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    winRate: number;
    form: string[];
    tournaments: number;
    achievements: number;
  };
  matchHistory: PerformanceMatch[];
  tournamentHistory: unknown[];
  leagueHistory: unknown[];
  achievements: unknown[];
}

export default function CareerPage() {
  const { user, career, leagueId, error, retry } = useCareerData<CareerData>();
  if (error)
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message={error} onRetry={retry} />
      </AppShell>
    );
  if (!user || !career)
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Career Stats..." embedded />
      </AppShell>
    );

  const stats = career.lifetimeStatistics;
  const profile = career.profile;
  const ign = profile.identity?.inGameName || profile.fullName;
  // Both goal meters retain the same verified denominator.
  const goalScale = Math.max(stats.goalsFor, stats.goalsAgainst, 1);
  const leagues = [
    profile.primaryLeague?.league,
    profile.secondaryLeague?.league,
  ].filter((league): league is { id: string; name: string } => Boolean(league));

  return (
    <AppShell currentUser={user} playerName={ign}>
      <div className={styles.page}>
        <BackHeader
          backHref="/more"
          backLabel="More"
          eyebrow="Player"
          title="Career Stats"
          subtitle="Your verified record. Your progress."
        />
        <CareerNavigation />
        <CareerLeagueFilter data={career} />

        <FcPanel className={`fc-career-identity ${styles.overview}`}>
          <div className={styles.identity}>
            <FcCrest name={ign} imageUrl={profile.profileImageUrl} size="md" />
            <div className={styles.identityCopy}>
              <h2>{ign}</h2>
              <p className={styles.playerCode}>
                {profile.playerCode || 'FC ARENA ID pending'}
              </p>
            </div>
            {profile.identity?.isVerified ? (
              <FcStatusBadge label="Verified" tone="emerald" />
            ) : null}
          </div>
          {leagues.length ? (
            <div className={styles.memberships}>
              {leagues.map((league, index) => (
                <Link
                  key={`${league.id}-${index}`}
                  href={`/leagues/${league.id}`}
                >
                  {league.name}
                </Link>
              ))}
            </div>
          ) : null}
          <section aria-label="Verified career totals">
            <dl className={styles.totals}>
              {[
                [
                  'Matches',
                  stats.matches,
                  `${stats.wins} wins · ${stats.draws} draws`,
                ],
                ['Win Rate', `${stats.winRate}%`, `${stats.losses} losses`],
                [
                  'Goals',
                  stats.goalsFor,
                  `GA ${stats.goalsAgainst} · GD ${stats.goalDifference > 0 ? '+' : ''}${stats.goalDifference}`,
                ],
                [
                  'Achievements',
                  stats.achievements,
                  `${stats.tournaments} tournaments`,
                ],
              ].map(([label, value, detail]) => (
                <div key={label}>
                  <dt>{label}</dt>
                  <dd>
                    <strong>{value}</strong>
                    <span>{detail}</span>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
          <div className={styles.recentForm}>
            <p>Recent Form</p>
            <div
              className={styles.formResults}
              aria-label="Recent match results"
            >
              {stats.form.length ? (
                stats.form.map((result, index) => (
                  <span
                    key={`${result}-${index}`}
                    className={
                      result === 'W'
                        ? styles.formWin
                        : result === 'D'
                          ? styles.formDraw
                          : styles.formLoss
                    }
                    aria-label={
                      result === 'W' ? 'Win' : result === 'D' ? 'Draw' : 'Loss'
                    }
                  >
                    {result}
                  </span>
                ))
              ) : (
                <p className="theme-secondary-text text-xs">
                  No completed matches yet.
                </p>
              )}
            </div>
          </div>
        </FcPanel>

        <PlayerPerformancePreview
          key={leagueId ?? 'overall'}
          matches={career.matchHistory}
          leagueId={leagueId}
        />

        <details className={styles.breakdown}>
          <summary>Career breakdown</summary>
          <div className={styles.breakdownGrid}>
            <FcPanel className="p-5">
              <section aria-labelledby="career-outcomes-title">
                <h2
                  id="career-outcomes-title"
                  className="theme-text font-semibold"
                >
                  Match outcomes
                </h2>
                <p className="theme-secondary-text mt-1 text-xs">
                  Verified results in your selected career scope.
                </p>
                {stats.matches > 0 ? (
                  <div className="mt-4 grid gap-4">
                    {[
                      {
                        label: 'Wins',
                        count: stats.wins,
                        barClass: 'bg-[var(--theme-success)]',
                      },
                      {
                        label: 'Draws',
                        count: stats.draws,
                        barClass: 'bg-[var(--theme-warning)]',
                      },
                      {
                        label: 'Losses',
                        count: stats.losses,
                        barClass: 'bg-[var(--theme-danger)]',
                      },
                    ].map(({ label, count, barClass }) => {
                      const pct = Math.min(100, Math.max(0, Math.round((count / stats.matches) * 100)));
                      return (
                        <div key={label} className="min-w-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="theme-secondary-text text-sm">
                              {label}
                            </span>
                            <strong className="theme-text tabular-nums">
                              {count}
                            </strong>
                          </div>
                          <div
                            role="meter"
                            aria-valuemin={0}
                            aria-valuemax={stats.matches}
                            aria-valuenow={Math.min(stats.matches, Math.max(0, count))}
                            aria-label={`${label}: ${count} of ${stats.matches} matches`}
                            className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[var(--theme-border)]"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${barClass}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <p className="theme-secondary-text mt-3 text-sm">
                    Your match outcome breakdown appears after your first
                    verified match.
                  </p>
                )}
              </section>
            </FcPanel>
            <FcPanel className="p-5">
              <section aria-labelledby="career-goals-title">
                <h2
                  id="career-goals-title"
                  className="theme-text font-semibold"
                >
                  Goal balance
                </h2>
                <p className="theme-secondary-text mt-1 text-xs">
                  Verified goals scored and conceded on the same scale.
                </p>
                {stats.matches > 0 ? (
                  <div className="mt-4 grid gap-4">
                    {[
                      {
                        label: 'Goals scored',
                        count: stats.goalsFor,
                        barClass: 'bg-[var(--theme-success)]',
                      },
                      {
                        label: 'Goals conceded',
                        count: stats.goalsAgainst,
                        barClass: 'bg-[var(--theme-danger)]',
                      },
                    ].map(({ label, count, barClass }) => {
                      const pct = Math.min(100, Math.max(0, Math.round((count / goalScale) * 100)));
                      return (
                        <div key={label} className="min-w-0">
                          <div className="flex items-baseline justify-between gap-2">
                            <span className="theme-secondary-text text-sm">
                              {label}
                            </span>
                            <strong className="theme-text tabular-nums">
                              {count}
                            </strong>
                          </div>
                          <div
                            role="meter"
                            aria-valuemin={0}
                            aria-valuemax={goalScale}
                            aria-valuenow={count}
                            aria-label={`${label}: ${count}`}
                            className="mt-2 h-2.5 w-full overflow-hidden rounded-full bg-[var(--theme-border)]"
                          >
                            <div
                              className={`h-full rounded-full transition-all ${barClass}`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                    <p className="theme-secondary-text text-sm">
                      Goal difference:{' '}
                      <strong className="theme-text tabular-nums">
                        {stats.goalDifference > 0 ? '+' : ''}
                        {stats.goalDifference}
                      </strong>
                    </p>
                  </div>
                ) : (
                  <p className="theme-secondary-text mt-3 text-sm">
                    Goal balance appears after your first verified match.
                  </p>
                )}
              </section>
            </FcPanel>
          </div>
        </details>

        <section className={styles.share} aria-label="Verified career snapshot">
          <div>
            <h2>{leagueId ? 'League Career Snapshot' : 'Career Snapshot'}</h2>
            <p>Share your verified career with your community.</p>
          </div>
          <ShareCard
            label="Share my career card"
            eyebrow="PLAYER WRAPPED"
            aspect="story"
            accent="cyan"
            shareUrl={
              profile.playerCode
                ? `https://fcarena.in/public/players/${encodeURIComponent(profile.playerCode)}`
                : 'https://fcarena.in/career'
            }
            title={`${ign} · Career`}
            filename="fc-arena-career-snapshot"
            lines={[
              leagueId ? 'Selected league career' : 'Verified overall career',
              `Matches: ${stats.matches}`,
              `Wins: ${stats.wins} · Draws: ${stats.draws}`,
              `Goals: ${stats.goalsFor} · GD: ${stats.goalDifference > 0 ? '+' : ''}${stats.goalDifference}`,
              `Win rate: ${stats.winRate}%`,
              `Tournaments: ${stats.tournaments} · Achievements: ${stats.achievements}`,
            ]}
          />
          <details className={styles.about}>
            <summary>About this snapshot</summary>
            <p>
              This is a career snapshot, not a dated season recap or an official
              award certificate.
            </p>
          </details>
        </section>

        <nav className={styles.destinations} aria-label="Explore your career">
          {[
            [
              'Match History',
              'Verified match-by-match results',
              '/career/matches',
            ],
            [
              'Tournament History',
              'Your competition record',
              '/career/tournaments',
            ],
            ['League History', 'Your communities', '/career/leagues'],
            ['Achievements', 'Awards and milestones', '/career/achievements'],
            ['Season Recaps', 'Your verified seasons', '/career/season-recaps'],
            ['FC ARENA Clubs', 'Your club community', '/clubs'],
          ].map(([title, description, href]) => (
            <Link
              key={href}
              href={
                href === '/clubs' || href === '/career/season-recaps'
                  ? href
                  : careerHref(href, leagueId)
              }
            >
              <span>
                {title}
                <small>{description}</small>
              </span>
              <span aria-hidden="true">↗</span>
            </Link>
          ))}
        </nav>
      </div>
    </AppShell>
  );
}
