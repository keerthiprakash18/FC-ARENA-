import type { Prisma } from '../generated/prisma/client.js';

export type PrestigeTier = 'LEGEND' | 'PODIUM' | 'CHAMPION' | 'HONOURED' | 'NONE';

export interface PrestigeBadgeSummary {
  id: string;
  label: string;
  shortLabel: string;
  count: number;
  tone: 'gold' | 'silver' | 'amber' | 'cyan';
}

export interface CompactPrestige {
  tier: Exclude<PrestigeTier, 'NONE'>;
  badges: PrestigeBadgeSummary[];
}

export interface PlayerPrestige {
  tier: PrestigeTier;
  ballonWins: number;
  ballonPodiums: number;
  championships: number;
  goldenBoots: number;
  goldenGloves: number;
  bestPlayers: number;
  canEquipLegendGold: boolean;
  badges: PrestigeBadgeSummary[];
}

export interface PrestigeCounts {
  ballonWins: number;
  ballonPodiums: number;
  championships: number;
  goldenBoots: number;
  goldenGloves: number;
  bestPlayers: number;
}

export const EMPTY_PLAYER_PRESTIGE: PlayerPrestige = {
  tier: 'NONE',
  ballonWins: 0,
  ballonPodiums: 0,
  championships: 0,
  goldenBoots: 0,
  goldenGloves: 0,
  bestPlayers: 0,
  canEquipLegendGold: false,
  badges: [],
};

export function summarizePlayerPrestige(counts: PrestigeCounts): PlayerPrestige {
  const canEquipLegendGold = counts.ballonWins > 0 || counts.bestPlayers > 0;
  const badges: PrestigeBadgeSummary[] = [];

  if (counts.ballonWins > 0) {
    badges.push({
      id: 'BALLON_WINNER',
      label: counts.ballonWins > 1 ? `${counts.ballonWins}× Arena Golden Ball` : 'Arena Golden Ball Winner',
      shortLabel: counts.ballonWins > 1 ? `${counts.ballonWins}× Golden Ball` : 'Golden Ball',
      count: counts.ballonWins,
      tone: 'gold',
    });
  } else if (counts.ballonPodiums > 0) {
    badges.push({
      id: 'BALLON_PODIUM',
      label: counts.ballonPodiums > 1 ? `${counts.ballonPodiums}× Season Podium` : 'Season Podium Finisher',
      shortLabel: 'Podium',
      count: counts.ballonPodiums,
      tone: 'silver',
    });
  }

  if (counts.championships > 0) {
    badges.push({
      id: 'TOURNAMENT_CHAMPION',
      label: counts.championships > 1 ? `${counts.championships}× Tournament Champion` : 'Tournament Champion',
      shortLabel: counts.championships > 1 ? `${counts.championships}× Champ` : 'Champion',
      count: counts.championships,
      tone: 'gold',
    });
  }

  if (counts.goldenBoots > 0) {
    badges.push({
      id: 'GOLDEN_BOOT',
      label: counts.goldenBoots > 1 ? `${counts.goldenBoots}× Golden Boot` : 'Golden Boot Winner',
      shortLabel: counts.goldenBoots > 1 ? `${counts.goldenBoots}× Boot` : 'Golden Boot',
      count: counts.goldenBoots,
      tone: 'amber',
    });
  }

  if (counts.goldenGloves > 0) {
    badges.push({
      id: 'GOLDEN_GLOVE',
      label: counts.goldenGloves > 1 ? `${counts.goldenGloves}× Golden Glove` : 'Golden Glove Winner',
      shortLabel: counts.goldenGloves > 1 ? `${counts.goldenGloves}× Glove` : 'Golden Glove',
      count: counts.goldenGloves,
      tone: 'cyan',
    });
  }

  if (counts.bestPlayers > 0) {
    badges.push({
      id: 'BEST_PLAYER',
      label: counts.bestPlayers > 1 ? `${counts.bestPlayers}× Best Player` : 'Best Player Honour',
      shortLabel: 'MVP',
      count: counts.bestPlayers,
      tone: 'gold',
    });
  }

  const tier: PrestigeTier =
    counts.ballonWins > 0 || counts.bestPlayers > 0
      ? 'LEGEND'
      : counts.ballonPodiums > 0
        ? 'PODIUM'
        : counts.championships > 0
          ? 'CHAMPION'
          : counts.goldenBoots > 0 || counts.goldenGloves > 0
            ? 'HONOURED'
            : 'NONE';

  return {
    tier,
    ...counts,
    canEquipLegendGold,
    badges,
  };
}

/**
 * Computes unbuyable competitive trophy prestige directly from verified
 * locked/archived Ballon seasons and official Achievement records.
 */
export async function computePlayerPrestige(
  db: Prisma.TransactionClient,
  userId: string,
): Promise<PlayerPrestige> {
  const [ballonWins, ballonPodiums, achievements] = await Promise.all([
    db.ballonSeason.count({
      where: {
        finalWinnerUserId: userId,
        status: { in: ['LOCKED', 'ARCHIVED'] },
      },
    }),
    db.ballonFinalRanking.count({
      where: {
        userId,
        rank: { in: [1, 2, 3] },
        season: { status: { in: ['LOCKED', 'ARCHIVED'] } },
      },
    }),
    db.achievement.groupBy({
      by: ['type'],
      where: {
        userId,
        type: {
          in: ['TOURNAMENT_CHAMPION', 'GOLDEN_BOOT', 'GOLDEN_GLOVE', 'BEST_PLAYER'],
        },
      },
      _count: { _all: true },
    }),
  ]);

  const byType = new Map<string, number>();
  for (const row of achievements) {
    byType.set(row.type, row._count._all);
  }

  return summarizePlayerPrestige({
    ballonWins,
    ballonPodiums,
    championships: byType.get('TOURNAMENT_CHAMPION') ?? 0,
    goldenBoots: byType.get('GOLDEN_BOOT') ?? 0,
    goldenGloves: byType.get('GOLDEN_GLOVE') ?? 0,
    bestPlayers: byType.get('BEST_PLAYER') ?? 0,
  });
}

export function compactPrestige(prestige?: PlayerPrestige | null): CompactPrestige | null {
  if (!prestige || prestige.tier === 'NONE') return null;
  return {
    tier: prestige.tier,
    badges: prestige.badges.slice(0, 2),
  };
}

/**
 * Computes unbuyable competitive trophy prestige for many players in at most
 * 3 batched groupBy queries (O(1) round-trips). Gracefully returns an empty
 * map for empty inputs or minimal unit-test mocks without groupBy methods.
 */
export async function computePlayerPrestigeBatch(
  db: Prisma.TransactionClient,
  userIds: string[],
): Promise<Map<string, PlayerPrestige>> {
  const result = new Map<string, PlayerPrestige>();
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string' && id.length > 0))];
  if (!ids.length) return result;

  const hasBallonSeason = typeof db?.ballonSeason?.groupBy === 'function';
  const hasBallonFinalRanking = typeof db?.ballonFinalRanking?.groupBy === 'function';
  const hasAchievement = typeof db?.achievement?.groupBy === 'function';
  if (!hasBallonSeason && !hasBallonFinalRanking && !hasAchievement) {
    return result;
  }

  const [winRows, podiumRows, achievementRows] = await Promise.all([
    hasBallonSeason
      ? db.ballonSeason.groupBy({
          by: ['finalWinnerUserId'],
          where: {
            finalWinnerUserId: { in: ids },
            status: { in: ['LOCKED', 'ARCHIVED'] },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    hasBallonFinalRanking
      ? db.ballonFinalRanking.groupBy({
          by: ['userId'],
          where: {
            userId: { in: ids },
            rank: { in: [1, 2, 3] },
            season: { status: { in: ['LOCKED', 'ARCHIVED'] } },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
    hasAchievement
      ? db.achievement.groupBy({
          by: ['userId', 'type'],
          where: {
            userId: { in: ids },
            type: {
              in: ['TOURNAMENT_CHAMPION', 'GOLDEN_BOOT', 'GOLDEN_GLOVE', 'BEST_PLAYER'],
            },
          },
          _count: { _all: true },
        })
      : Promise.resolve([]),
  ]);

  const ballonWinsByUser = new Map<string, number>();
  for (const row of winRows) {
    if (row.finalWinnerUserId) {
      ballonWinsByUser.set(row.finalWinnerUserId, row._count._all);
    }
  }

  const ballonPodiumsByUser = new Map<string, number>();
  for (const row of podiumRows) {
    ballonPodiumsByUser.set(row.userId, row._count._all);
  }

  const achievementsByUser = new Map<string, Map<string, number>>();
  for (const row of achievementRows) {
    let byType = achievementsByUser.get(row.userId);
    if (!byType) {
      byType = new Map<string, number>();
      achievementsByUser.set(row.userId, byType);
    }
    byType.set(row.type, row._count._all);
  }

  for (const userId of ids) {
    const byType = achievementsByUser.get(userId);
    result.set(
      userId,
      summarizePlayerPrestige({
        ballonWins: ballonWinsByUser.get(userId) ?? 0,
        ballonPodiums: ballonPodiumsByUser.get(userId) ?? 0,
        championships: byType?.get('TOURNAMENT_CHAMPION') ?? 0,
        goldenBoots: byType?.get('GOLDEN_BOOT') ?? 0,
        goldenGloves: byType?.get('GOLDEN_GLOVE') ?? 0,
        bestPlayers: byType?.get('BEST_PLAYER') ?? 0,
      }),
    );
  }

  return result;
}
