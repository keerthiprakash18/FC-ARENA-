import { describe, expect, it } from 'vitest';
import {
  claimStreak,
  cosmeticSelection,
  PRESTIGE_COSMETICS,
  REWARD_COSMETICS,
  rewardDay,
  rewardFor,
  rewardWindow,
} from './daily-reward-policy.js';
import { summarizePlayerPrestige } from './prestige-policy.js';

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
    expect(ids.length).toBeGreaterThanOrEqual(16);
    for (const item of REWARD_COSMETICS) {
      expect(item.id.length).toBeLessThanOrEqual(32);
      expect(item.price).toBeGreaterThan(0);
    }
    for (const prestigeItem of PRESTIGE_COSMETICS) {
      expect(ids).not.toContain(prestigeItem.id);
      expect(prestigeItem.earnedOnly).toBe(true);
    }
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
