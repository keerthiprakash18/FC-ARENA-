import type { Prisma } from '../generated/prisma/client.js';

export const COIN_ECONOMY = {
  matchConfirmed: 5,
  weeklyMission: 20,
  predictionWin: 25,
  bountyPlay2Matches: 30,
  bountyMake3Predictions: 20,
  bountySendMatchGg: 15,
  fantasyPodium: { 1: 150, 2: 100, 3: 50 } as Record<number, number>,
  tournamentChampion: 200,
  individualAward: 150,
  ballonPodium: { 1: 500, 2: 250, 3: 150 } as Record<number, number>,
  streakFreezePrice: 100,
  maxStreakFreezes: 3,
  weeklyDropDiscountPercent: 20,
} as const;

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export const WEEKLY_DROP_POOL = [
  'ROYAL_GOLD_FOIL',
  'OBSIDIAN_CROWN',
  'AURORA_STADIUM',
  'DERBY_KING',
  'TITLE_UNBEATEN',
  'SHARE_GOLD_FOIL',
  'PITCH_GOLD_ARENA',
  'NEON_TURF',
] as const;

export interface WeeklyLimitedDrop {
  itemId: string;
  discountPercent: number;
  active: boolean;
  startsAt: string;
  endsAt: string;
}

/**
 * Deterministic weekend limited drop (Fri 18:00 IST -> Sun 23:59:59 IST).
 * Zero manual admin maintenance required.
 */
export function getWeeklyLimitedDrop(now = new Date()): WeeklyLimitedDrop {
  const ist = new Date(now.getTime() + IST_OFFSET_MS);
  const utcDay = ist.getUTCDay(); // 0=Sun..5=Fri, 6=Sat
  const daysSinceMonday = (utcDay + 6) % 7;
  const mondayUtc = Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - daysSinceMonday * DAY_MS;
  const weekNumber = Math.floor(mondayUtc / (7 * DAY_MS));
  const itemId = WEEKLY_DROP_POOL[((weekNumber % WEEKLY_DROP_POOL.length) + WEEKLY_DROP_POOL.length) % WEEKLY_DROP_POOL.length];

  const startsAtMs = mondayUtc + 4 * DAY_MS + 18 * 3_600_000 - IST_OFFSET_MS;
  const endsAtMs = mondayUtc + 7 * DAY_MS - 1 - IST_OFFSET_MS;
  const nowMs = now.getTime();
  return {
    itemId,
    discountPercent: COIN_ECONOMY.weeklyDropDiscountPercent,
    active: nowMs >= startsAtMs && nowMs <= endsAtMs,
    startsAt: new Date(startsAtMs).toISOString(),
    endsAt: new Date(endsAtMs).toISOString(),
  };
}

export function effectiveCosmeticPrice(itemId: string, basePrice: number, now = new Date()): number {
  const drop = getWeeklyLimitedDrop(now);
  if (drop.active && drop.itemId === itemId) {
    return Math.max(1, Math.round(basePrice * (100 - drop.discountPercent) / 100));
  }
  return basePrice;
}

type CoinTx = Pick<Prisma.TransactionClient, '$executeRaw' | 'arenaCoinEntry' | 'playerRewardWallet'>;

/**
 * Idempotent coin credit guarded by UNIQUE(userId, reference) on arena_coin_entries.
 * Safe to invoke inside or after transactions without ever double-crediting.
 */
export async function creditArenaCoinsIdempotent(
  tx: CoinTx,
  userId: string,
  kind: string,
  reference: string,
  delta: number,
): Promise<boolean> {
  if (!userId || delta <= 0) return false;
  if (!tx.$executeRaw || !tx.arenaCoinEntry || !tx.playerRewardWallet) return false;

  await tx.$executeRaw`INSERT INTO player_reward_wallets ("userId", "updatedAt") VALUES (${userId}::uuid, NOW()) ON CONFLICT ("userId") DO NOTHING`;
  const existing = await tx.arenaCoinEntry.findUnique({
    where: { userId_reference: { userId, reference } },
    select: { id: true },
  });
  if (existing) return false;

  const updated = await tx.playerRewardWallet.update({
    where: { userId },
    data: { balance: { increment: delta } },
    select: { balance: true },
  });

  await tx.arenaCoinEntry.create({
    data: {
      userId,
      kind,
      reference,
      delta,
      balanceAfter: updated.balance,
    },
  });
  return true;
}

export async function awardConfirmedMatchCoins(
  tx: CoinTx,
  matchId: string,
  userIds: readonly string[],
): Promise<void> {
  const uniqueUsers = [...new Set(userIds.filter(Boolean))];
  for (const userId of uniqueUsers) {
    await creditArenaCoinsIdempotent(tx, userId, 'MATCH_CONFIRMED', `match:${matchId}`, COIN_ECONOMY.matchConfirmed);
  }
}

export async function awardAchievementCoins(
  tx: CoinTx,
  tournamentId: string,
  userId: string,
  type: 'TOURNAMENT_CHAMPION' | 'GOLDEN_BOOT' | 'GOLDEN_GLOVE' | 'BEST_PLAYER',
): Promise<void> {
  const delta = type === 'TOURNAMENT_CHAMPION' ? COIN_ECONOMY.tournamentChampion : COIN_ECONOMY.individualAward;
  await creditArenaCoinsIdempotent(tx, userId, 'AWARD_REWARD', `award:${tournamentId}:${type}`, delta);
}

export async function awardBallonPodiumCoins(
  tx: CoinTx,
  seasonId: string,
  podium: ReadonlyArray<{ userId: string; position: number }>,
): Promise<void> {
  for (const row of podium) {
    const delta = COIN_ECONOMY.ballonPodium[row.position];
    if (!delta) continue;
    await creditArenaCoinsIdempotent(tx, row.userId, 'BALLON_PODIUM', `ballon:${seasonId}:rank:${row.position}`, delta);
  }
}

export async function awardFantasyPodiumCoins(
  tx: CoinTx,
  roundId: string,
  podium: ReadonlyArray<{ userId: string; rank: number }>,
): Promise<void> {
  for (const row of podium) {
    const delta = COIN_ECONOMY.fantasyPodium[row.rank];
    if (!delta) continue;
    await creditArenaCoinsIdempotent(tx, row.userId, 'FANTASY_PODIUM', `fantasy:${roundId}:rank:${row.rank}`, delta);
  }
}
