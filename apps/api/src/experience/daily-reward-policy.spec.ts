import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import {
  claimStreak,
  cosmeticSelection,
  PRESTIGE_COSMETICS,
  REWARD_COSMETICS,
  rewardDay,
  rewardFor,
  rewardWindow,
} from './daily-reward-policy.js';
import {
  compactPrestige,
  computePlayerPrestigeBatch,
  summarizePlayerPrestige,
} from './prestige-policy.js';
import { DailyRewardsService } from './daily-rewards.service.js';

describe('Daily rewards use calendar days in IST', () => {
  it('changes day exactly at midnight IST, independent of host or phone timezone', () => {
    expect(rewardDay(new Date('2026-11-03T18:29:59.999Z'))).toBe('2026-11-03');
    expect(rewardDay(new Date('2026-11-03T18:30:00Z'))).toBe('2026-11-04');
    expect(rewardWindow(new Date('2026-11-03T18:29:59Z')).nextResetAt).toBe('2026-11-03T18:30:00.000Z');
  });

  it('continues streaks across months, years and leap days, but restarts after a gap', () => {
    expect(claimStreak('2026-10-31', 6, '2026-11-01')).toBe(7);
    expect(claimStreak('2026-12-31', 13, '2027-01-01')).toBe(14);
    expect(claimStreak('2028-02-29', 3, '2028-03-01')).toBe(4);
    expect(claimStreak('2026-11-01', 6, '2026-11-03')).toBe(1);
    expect(claimStreak(null, 0, '2026-11-03')).toBe(1);
  });

  it('gives 10 daily coins and exactly 30 extra every seventh consecutive day', () => {
    expect(Array.from({ length: 14 }, (_, i) => rewardFor(i + 1).totalCoins)).toEqual([
      10, 10, 10, 10, 10, 10, 40, 10, 10, 10, 10, 10, 10, 40,
    ]);
  });

  it('limits calendar filters to valid current/past months without trusting client dates', () => {
    const now = new Date('2026-11-03T12:00:00Z');
    for (const month of ['2026-13', '2026-00', '2026-12', '2026-11;DROP', 'invalid']) {
      expect(() => rewardWindow(now, month)).toThrow();
    }
    expect(rewardWindow(now, '2024-02').endsAt.toISOString()).toBe('2024-03-01T00:00:00.000Z');
  });

  it('falls back safely for removed, invalid, or unearned prestige cosmetic IDs', () => {
    const defaults = { title: null, shareTheme: 'CLASSIC', chatFlair: null, pitchTheme: 'CLASSIC' };
    expect(cosmeticSelection('ARENA_SPARK', 'ROYAL_STRIPE')).toEqual({ background: 'CLASSIC', badge: null, ...defaults });
    expect(cosmeticSelection('MIDNIGHT_GRID', 'ARENA_SPARK')).toEqual({ background: 'MIDNIGHT_GRID', badge: 'ARENA_SPARK', ...defaults });
    expect(cosmeticSelection('PRESTIGE_GOLD', null, false)).toEqual({ background: 'CLASSIC', badge: null, ...defaults });
    expect(cosmeticSelection('PRESTIGE_GOLD', 'DERBY_KING', true)).toEqual({ background: 'PRESTIGE_GOLD', badge: 'DERBY_KING', ...defaults });
  });

  it('keeps store catalog unique, VarChar(32)-safe, positive-priced, and free of earned-only prestige IDs', () => {
    const ids = REWARD_COSMETICS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(29);
    for (const item of REWARD_COSMETICS) {
      expect(item.id.length).toBeLessThanOrEqual(32);
      expect(item.price).toBeGreaterThan(0);
    }
    const byId = new Map(REWARD_COSMETICS.map((item) => [item.id, item]));
    expect(byId.get('PLAYMAKER')?.name).toBe('Playmaker Crest');
    expect(byId.get('DERBY_KING')?.name).toBe('Derby King Crest');
    expect(byId.get('TITLE_PLAYMAKER')?.name).toBe('Playmaker Title');
    expect(byId.get('TITLE_DERBY_KING')?.name).toBe('Derby King Title');
    expect(byId.get('ROYAL_GOLD_FOIL')?.description).toBe(
      'Brushed 24K collector foil crafted for elite competitors.',
    );
    expect(byId.get('OBSIDIAN_CROWN')?.description).toBe(
      'Matte stealth obsidian framed with champagne gold.',
    );
    expect(PRESTIGE_COSMETICS.map((item) => item.id)).toEqual([
      'PRESTIGE_GOLD',
      'PRESTIGE_CHAMPION',
      'PRESTIGE_BOOT',
      'PRESTIGE_GLOVE',
      'PRESTIGE_PODIUM',
    ]);
    for (const prestigeItem of PRESTIGE_COSMETICS) {
      expect(ids).not.toContain(prestigeItem.id);
      expect(prestigeItem.earnedOnly).toBe(true);
      expect(prestigeItem.id.length).toBeLessThanOrEqual(32);
    }
  });
});

describe('Prestige batch & collector vault', () => {
  it('computes prestige in 3 batched groupBy queries and deduplicates userIds', async () => {
    const db = {
      ballonSeason: {
        groupBy: vi.fn().mockResolvedValue([{ finalWinnerUserId: 'u1', _count: { _all: 2 } }]),
      },
      ballonFinalRanking: {
        groupBy: vi.fn().mockResolvedValue([
          { userId: 'u1', _count: { _all: 2 } },
          { userId: 'u2', _count: { _all: 1 } },
        ]),
      },
      achievement: {
        groupBy: vi.fn().mockResolvedValue([
          { userId: 'u1', type: 'TOURNAMENT_CHAMPION', _count: { _all: 1 } },
          { userId: 'u1', type: 'GOLDEN_BOOT', _count: { _all: 1 } },
          { userId: 'u1', type: 'GOLDEN_GLOVE', _count: { _all: 1 } },
          { userId: 'u3', type: 'GOLDEN_GLOVE', _count: { _all: 1 } },
        ]),
      },
    };
    const map = await computePlayerPrestigeBatch(db as never, ['u1', 'u1', 'u2', 'u3', '']);
    expect(db.ballonSeason.groupBy).toHaveBeenCalledTimes(1);
    expect(db.ballonFinalRanking.groupBy).toHaveBeenCalledTimes(1);
    expect(db.achievement.groupBy).toHaveBeenCalledTimes(1);
    expect(db.ballonSeason.groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        by: ['finalWinnerUserId'],
        where: { finalWinnerUserId: { in: ['u1', 'u2', 'u3'] }, status: { in: ['LOCKED', 'ARCHIVED'] } },
      }),
    );
    expect(map.get('u1')?.tier).toBe('LEGEND');
    expect(map.get('u2')?.tier).toBe('PODIUM');
    expect(map.get('u3')?.tier).toBe('HONOURED');
    expect(compactPrestige(map.get('u1'))?.badges).toHaveLength(2);
    expect(compactPrestige(summarizePlayerPrestige({
      ballonWins: 0,
      ballonPodiums: 0,
      championships: 0,
      goldenBoots: 0,
      goldenGloves: 0,
      bestPlayers: 0,
    }))).toBeNull();
    expect(compactPrestige(null)).toBeNull();
  });

  it('returns an empty map cleanly for empty input or minimal mocks lacking groupBy', async () => {
    expect((await computePlayerPrestigeBatch({} as never, [])).size).toBe(0);
    expect((await computePlayerPrestigeBatch({} as never, ['u1'])).size).toBe(0);
  });

  it('computes earned & equipped flags for all 5 merit vault items and rejects equipping auto-display honours', async () => {
    const now = new Date('2026-11-03T12:00:00Z');
    const tx = {
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
      playerRewardWallet: {
        findUnique: vi.fn().mockResolvedValue({
          userId: 'u1',
          balance: 100,
          currentStreak: 1,
          longestStreak: 1,
          lastClaimDay: null,
          background: 'CLASSIC',
          badge: null,
          title: null,
          shareTheme: 'CLASSIC',
          chatFlair: null,
          pitchTheme: 'CLASSIC',
          streakFreezes: 0,
        }),
      },
      playerDailyCheckIn: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn().mockResolvedValue(null),
      },
      playerOwnedCosmetic: { findMany: vi.fn().mockResolvedValue([]) },
      arenaCoinEntry: { findMany: vi.fn().mockResolvedValue([]) },
      ballonSeason: { count: vi.fn().mockResolvedValue(0) },
      ballonFinalRanking: { count: vi.fn().mockResolvedValue(1) },
      achievement: {
        groupBy: vi.fn().mockResolvedValue([
          { type: 'TOURNAMENT_CHAMPION', _count: { _all: 1 } },
          { type: 'GOLDEN_BOOT', _count: { _all: 2 } },
        ]),
      },
    };
    const prisma = {
      $transaction: vi.fn(async (fn: (db: typeof tx) => unknown) => fn(tx)),
    };
    const limits = { consume: vi.fn() };
    const service = new DailyRewardsService(prisma as never, limits as never);
    const mine = await service.getMine('u1');
    const vault = new Map(mine.data.prestigeCatalog.map((item) => [item.id, item]));
    expect(mine.data.prestigeCatalog).toHaveLength(5);
    expect(vault.get('PRESTIGE_GOLD')).toMatchObject({ earned: false, equipped: false });
    expect(vault.get('PRESTIGE_CHAMPION')).toMatchObject({ earned: true, equipped: true });
    expect(vault.get('PRESTIGE_BOOT')).toMatchObject({ earned: true, equipped: true });
    expect(vault.get('PRESTIGE_GLOVE')).toMatchObject({ earned: false, equipped: false });
    expect(vault.get('PRESTIGE_PODIUM')).toMatchObject({ earned: true, equipped: true });

    await expect(service.equip('u1', 'PRESTIGE_CHAMPION')).rejects.toBeInstanceOf(BadRequestException);
    expect(limits.consume).not.toHaveBeenCalled();
  });
});

describe('summarizePlayerPrestige', () => {
  it('grants LEGEND tier and 24K Arena Gold eligibility only for Ballon winners or Best Player honours', () => {
    const legend = summarizePlayerPrestige({
      ballonWins: 1,
      ballonPodiums: 1,
      championships: 2,
      goldenBoots: 1,
      goldenGloves: 0,
      bestPlayers: 0,
    });
    expect(legend.tier).toBe('LEGEND');
    expect(legend.canEquipLegendGold).toBe(true);
    expect(legend.badges.map((b) => b.id)).toEqual(['BALLON_WINNER', 'TOURNAMENT_CHAMPION', 'GOLDEN_BOOT']);

    const podiumOnly = summarizePlayerPrestige({
      ballonWins: 0,
      ballonPodiums: 2,
      championships: 0,
      goldenBoots: 0,
      goldenGloves: 1,
      bestPlayers: 0,
    });
    expect(podiumOnly.tier).toBe('PODIUM');
    expect(podiumOnly.canEquipLegendGold).toBe(false);
    expect(podiumOnly.badges.map((b) => b.id)).toEqual(['BALLON_PODIUM', 'GOLDEN_GLOVE']);

    const none = summarizePlayerPrestige({
      ballonWins: 0,
      ballonPodiums: 0,
      championships: 0,
      goldenBoots: 0,
      goldenGloves: 0,
      bestPlayers: 0,
    });
    expect(none.tier).toBe('NONE');
    expect(none.canEquipLegendGold).toBe(false);
    expect(none.badges).toEqual([]);
  });
});
