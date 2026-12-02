import { career } from './phase-ui-harness.mjs';

export const designHistory = Array.from({ length: 24 }, (_, index) => {
  const confirmedAt = new Date();
  confirmedAt.setDate(confirmedAt.getDate() - (1 + Math.floor(index / 2)));
  confirmedAt.setHours(8 + index % 2, 0, 0, 0);
  const outcome = ['W', 'D', 'W', 'W', 'L', 'D', 'W', 'L'][index % 8];
  return {
    id: `design-match-${index}`, confirmedAt: confirmedAt.toISOString(), outcome,
    teamGoalsFor: outcome === 'W' ? 3 : outcome === 'D' ? 1 : 0,
    teamGoalsAgainst: outcome === 'L' ? 2 : 1,
  };
});
export const designCareer = {
  ...career,
  profile: { ...career.profile, fullName: 'Arjun Kumar', playerCode: 'FCA-P-0042', identity: { inGameName: 'Arjun FC', isVerified: true } },
  lifetimeStatistics: {
    ...career.lifetimeStatistics, matches: 24, wins: 12, draws: 6, losses: 6,
    goalsFor: 42, goalsAgainst: 30, goalDifference: 12, winRate: 50,
    form: ['W', 'D', 'W', 'W', 'L'], tournaments: 3, achievements: 2,
  },
  matchHistory: designHistory,
};
