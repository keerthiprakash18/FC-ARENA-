'use client';

import { AppShell } from '@/components/app/app-shell';
import { BackHeader } from '@/components/app/back-header';
import { CareerLeagueFilter } from '@/components/career/career-league-filter';
import { CareerNavigation } from '@/components/career/career-navigation';
import { PlayerPerformance } from '@/components/career/player-performance';
import { FcErrorState, FcLoadingScreen } from '@/components/fc/fc-ui';
import {
  careerHref,
  useCareerData,
  type CareerScopeData,
} from '@/lib/career-scope';
import type { PerformanceMatch } from '@/lib/player-performance';
import styles from '@/components/career/career.module.css';

interface PerformanceCareer extends CareerScopeData {
  profile: { fullName: string; identity: { inGameName: string } | null };
  lifetimeStatistics: { matches: number };
  matchHistory: PerformanceMatch[];
}

export default function CareerPerformancePage() {
  const { user, career, leagueId, error, retry } =
    useCareerData<PerformanceCareer>();
  if (error)
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcErrorState message={error} onRetry={retry} />
      </AppShell>
    );
  if (!user || !career)
    return <FcLoadingScreen label="Loading Performance..." />;
  return (
    <AppShell
      currentUser={user}
      playerName={
        career.profile.identity?.inGameName || career.profile.fullName
      }
    >
      <div className={styles.page}>
        <BackHeader
          backHref={careerHref('/career', leagueId)}
          backLabel="Career Stats"
          title="Performance"
          subtitle="Follow your form, match by match."
        />
        <CareerNavigation />
        <CareerLeagueFilter data={career} />
        <PlayerPerformance
          key={leagueId ?? 'overall'}
          matches={career.matchHistory}
          totalMatches={career.lifetimeStatistics.matches}
        />
      </div>
    </AppShell>
  );
}
