import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FairPlayService } from './fair-play.service.js';

describe('FairPlayService', () => {
  function setup() {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1', status: 'ACTIVE' }) },
      fairPlayEvent: { findMany: vi.fn().mockResolvedValue([]) },
      fairPlayAppeal: { findMany: vi.fn().mockResolvedValue([]) },
      leagueMember: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const authorization = { assertLeagueAdmin: vi.fn() };
    const notifications = { createNotification: vi.fn() };
    return {
      prisma,
      service: new FairPlayService(prisma as never, authorization as never, notifications as never),
    };
  }

  it('rejects suspended users from viewing fair play records', async () => {
    const { prisma, service } = setup();
    prisma.user.findUnique.mockResolvedValue({ id: 'u1', status: 'SUSPENDED' });
    await expect(service.getMyFairPlay('u1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('returns summary and bounded event list for an active player', async () => {
    const { service } = setup();
    const result = await service.getMyFairPlay('u1');
    expect(result.success).toBe(true);
    expect(result.data).toHaveProperty('summary');
    expect(result.data).toHaveProperty('events');
  });
});
