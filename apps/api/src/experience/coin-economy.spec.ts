import { describe, expect, it, vi } from 'vitest';
import {
  awardAchievementCoins,
  awardBallonPodiumCoins,
  awardConfirmedMatchCoins,
  awardFantasyPodiumCoins,
  COIN_ECONOMY,
  creditArenaCoinsIdempotent,
  effectiveCosmeticPrice,
  getWeeklyLimitedDrop,
} from './coin-economy.js';
import { claimStreakWithFreeze, cosmeticSelection, REWARD_COSMETICS } from './daily-reward-policy.js';

function makeTx() {
  const balances = new Map<string, number>();
  const entries = new Map<string, { kind: string; delta: number; balanceAfter: number }>();
  const tx = {
    $executeRaw: vi.fn().mockResolvedValue(1),
    arenaCoinEntry: {
      findUnique: vi.fn(async ({ where: { userId_reference } }: { where: { userId_reference: { userId: string; reference: string } } }) =>
        entries.has(`${userId_reference.userId}:${userId_reference.reference}`) ? { id: 'existing' } : null,
      ),
      create: vi.fn(async ({ data }: { data: { userId: string; kind: string; reference: string; delta: number; balanceAfter: number } }) => {
        entries.set(`${data.userId}:${data.reference}`, data);
        return data;
      }),
    },
    playerRewardWallet: {
      update: vi.fn(async ({ where: { userId }, data: { balance: { increment } } }: { where: { userId: string }; data: { balance: { increment: number } } }) => {
        const next = (balances.get(userId) ?? 0) + increment;
        balances.set(userId, next);
        return { balance: next };
      }),
    },
  };
  return { tx, balances, entries };
}

describe('Coin Economy & Perks (Milestone 2)', () => {
  it('credits rewards idempotently across matches, awards, Ballon podium, and Fantasy podium', async () => {
    const { tx, balances } = makeTx();
    await awardConfirmedMatchCoins(tx as never, 'm-1', ['u-1', 'u-1', 'u-2']);
    await awardConfirmedMatchCoins(tx as never, 'm-1', ['u-1', 'u-2']);
    expect(balances.get('u-1')).toBe(COIN_ECONOMY.matchConfirmed);
    expect(balances.get('u-2')).toBe(COIN_ECONOMY.matchConfirmed);

    await awardAchievementCoins(tx as never, 't-1', 'u-1', 'TOURNAMENT_CHAMPION');
    await awardAchievementCoins(tx as never, 't-1', 'u-1', 'GOLDEN_BOOT');
    await awardAchievementCoins(tx as never, 't-1', 'u-1', 'GOLDEN_BOOT');
    expect(balances.get('u-1')).toBe(5 + 200 + 150);

    await awardBallonPodiumCoins(tx as never, 's-1', [
      { userId: 'u-1', position: 1 },
      { userId: 'u-2', position: 2 },
      { userId: 'u-3', position: 3 },
      { userId: 'u-4', position: 4 },
    ]);
    expect(balances.get('u-1')).toBe(5 + 200 + 150 + 500);
    expect(balances.get('u-2')).toBe(5 + 250);
    expect(balances.get('u-3')).toBe(150);
    expect(balances.get('u-4')).toBeUndefined();

    await awardFantasyPodiumCoins(tx as never, 'r-1', [
      { userId: 'u-2', rank: 1 },
      { userId: 'u-3', rank: 2 },
    ]);
    expect(balances.get('u-2')).toBe(5 + 250 + 150);
    expect(balances.get('u-3')).toBe(150 + 100);
  });

  it('skips safely when a unit-test transaction mock omits coin tables', async () => {
    await expect(creditArenaCoinsIdempotent({} as never, 'u-1', 'MATCH_CONFIRMED', 'match:x', 5)).resolves.toBe(false);
  });

  it('protects streak with one Streak Freeze token on a single missed IST day only', () => {
    expect(claimStreakWithFreeze('2026-12-28', 6, '2026-12-29', 0)).toEqual({
      streak: 7,
      freezeUsed: false,
      missedDay: null,
    });
    expect(claimStreakWithFreeze('2026-12-27', 6, '2026-12-29', 1)).toEqual({
      streak: 7,
      freezeUsed: true,
      missedDay: '2026-12-28',
    });
    expect(claimStreakWithFreeze('2026-12-27', 6, '2026-12-29', 0)).toEqual({
      streak: 1,
      freezeUsed: false,
      missedDay: null,
    });
    expect(claimStreakWithFreeze('2026-12-26', 6, '2026-12-29', 3)).toEqual({
      streak: 1,
      freezeUsed: false,
      missedDay: null,
    });
  });

  it('activates deterministic 20% weekly drop strictly on Fri 18:00 IST -> Sun 23:59 IST', () => {
    // Friday 2027-01-01 18:30 IST = 2027-01-01T13:00:00Z
    const fridayEvening = new Date('2027-01-01T13:00:00Z');
    const fridayMorning = new Date('2027-01-01T11:00:00Z');
    const dropActive = getWeeklyLimitedDrop(fridayEvening);
    const dropInactive = getWeeklyLimitedDrop(fridayMorning);
    expect(dropActive.active).toBe(true);
    expect(dropInactive.active).toBe(false);
    expect(dropActive.itemId).toBe(dropInactive.itemId);
    expect(effectiveCosmeticPrice(dropActive.itemId, 200, fridayEvening)).toBe(160);
    expect(effectiveCosmeticPrice(dropActive.itemId, 200, fridayMorning)).toBe(200);
  });

  it('validates all 29 cosmetics and all 6 equip slots cleanly', () => {
    expect(REWARD_COSMETICS).toHaveLength(29);
    for (const item of REWARD_COSMETICS) {
      expect(item.id.length).toBeLessThanOrEqual(32);
      expect(item.price).toBeGreaterThan(0);
    }
    expect(
      cosmeticSelection('OBSIDIAN_CROWN', 'DERBY_KING', false, {
        title: 'TITLE_UNBEATEN',
        shareTheme: 'SHARE_GOLD_FOIL',
        chatFlair: 'FLAIR_GOLD_RING',
        pitchTheme: 'PITCH_GOLD_ARENA',
      }),
    ).toEqual({
      background: 'OBSIDIAN_CROWN',
      badge: 'DERBY_KING',
      title: 'TITLE_UNBEATEN',
      shareTheme: 'SHARE_GOLD_FOIL',
      chatFlair: 'FLAIR_GOLD_RING',
      pitchTheme: 'PITCH_GOLD_ARENA',
    });
  });
});
