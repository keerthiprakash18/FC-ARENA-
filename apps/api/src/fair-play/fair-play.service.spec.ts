import { ConflictException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { FairPlayService } from './fair-play.service.js';

describe('FairPlayService', () => {
  function setup() {
    const prisma = {
      user: { findUnique: vi.fn().mockResolvedValue({ id: 'u1', status: 'ACTIVE' }) },
      fairPlayEvent: { findMany: vi.fn().mockResolvedValue([]), updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      fairPlayAppeal: {
        findMany: vi.fn().mockResolvedValue([]),
        findUnique: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn(),
      },
      leagueMember: { findMany: vi.fn().mockResolvedValue([]) },
      $transaction: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const authorization = { assertLeagueAdmin: vi.fn() };
    const notifications = { createNotification: vi.fn() };
    const safety = { isInteractionBlocked: vi.fn().mockResolvedValue(false) };
    return {
      prisma,
      safety,
      service: new FairPlayService(prisma as never, authorization as never, notifications as never, safety as never),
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

  it('blocks public fair play summary when interaction is blocked', async () => {
    const { safety, service } = setup();
    safety.isInteractionBlocked.mockResolvedValue(true);
    await expect(service.getPublicSummary('u1', 'u2')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects concurrent double-resolve of appeal inside transaction', async () => {
    const { prisma, service } = setup();
    prisma.fairPlayAppeal.findUnique.mockResolvedValue({
      id: 'a1',
      eventId: 'e1',
      status: 'PENDING',
      appealedByUserId: 'u2',
      event: { leagueId: 'l1', revokedAt: null },
    });
    prisma.fairPlayAppeal.updateMany.mockResolvedValue({ count: 0 });
    await expect(
      service.resolveAppeal('admin-1', 'a1', { status: 'OVERTURNED', resolutionNote: 'Approved.' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
