import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DiscoverService } from './discover.service.js';

describe('DiscoverService', () => {
  function setup() {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1', status: 'ACTIVE' }) },
      leagueMember: { findMany: vi.fn().mockResolvedValue([{ leagueId: 'l1' }]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      league: { findMany: vi.fn().mockResolvedValue([]) },
      ballonSeason: { findMany: vi.fn().mockResolvedValue([]) },
      seasonalAward: { findMany: vi.fn().mockResolvedValue([]) },
    };
    return { prisma, service: new DiscoverService(prisma as never) };
  }

  it('returns empty search results below minimum query length without scanning tables', async () => {
    const { prisma, service } = setup();
    const res = await service.search('u1', 'a', 'all', '8');
    expect(res.success).toBe(true);
    expect(res.data.minimumQueryLength).toBe(2);
    expect(res.data.total).toBe(0);
    expect(prisma.tournament.findMany).not.toHaveBeenCalled();
  });

  it('rejects inactive users cleanly', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'SUSPENDED' });
    await expect(service.featured('u1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('caches featured discovery results when RedisCacheService is attached', async () => {
    const { prisma } = setup();
    const cache = {
      getOrSetJson: vi.fn(async (_k: string, _ttl: number, fn: () => Promise<unknown>) => fn()),
    };
    const service = new DiscoverService(prisma as never, cache as never);
    const result = await service.featured('u1');
    expect(result.success).toBe(true);
    expect(cache.getOrSetJson).toHaveBeenCalledWith('discover:featured:v1:u1', 45, expect.any(Function));
  });

  it('filters hallOfFame achievements to PUBLIC non-cancelled tournaments and blocks publicPlayer when interaction is blocked', async () => {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1', status: 'ACTIVE' }), findFirst: vi.fn() },
      ballonSeason: { findMany: vi.fn().mockResolvedValue([]) },
      achievement: { findMany: vi.fn().mockResolvedValue([]) },
      seasonalAward: { findMany: vi.fn().mockResolvedValue([]) },
      ballonFinalRanking: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const safety = { isInteractionBlocked: vi.fn().mockResolvedValue(true) };
    const service = new DiscoverService(prisma as never, undefined, safety as never);

    await service.hallOfFame('u1');
    expect(prisma.achievement.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        tournament: { visibility: 'PUBLIC', status: { not: 'CANCELLED' } },
      }),
    }));

    await expect(service.publicPlayer('u1', 'u2')).rejects.toMatchObject({
      response: { error: { code: 'DISCOVER_PLAYER_NOT_FOUND' } },
    });
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
  });
});
