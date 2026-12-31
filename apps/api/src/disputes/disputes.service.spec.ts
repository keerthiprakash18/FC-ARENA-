import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DisputesService } from './disputes.service.js';

describe('DisputesService', () => {
  function setup() {
    const prisma = {
      match: { findUnique: vi.fn() },
      leagueAdmin: { findUnique: vi.fn().mockResolvedValue(null), findMany: vi.fn().mockResolvedValue([]) },
      tournamentAdmin: { findMany: vi.fn().mockResolvedValue([]) },
      roleAssignment: { findMany: vi.fn().mockResolvedValue([]) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $queryRawUnsafe: vi.fn().mockResolvedValue([]),
      $transactionWithRetry: vi.fn(async (fn: (tx: unknown) => unknown) => fn(prisma)),
    };
    const realtime = { publish: vi.fn() };
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(false),
      isLeagueAdmin: vi.fn().mockResolvedValue(false),
      hasTournamentPermission: vi.fn().mockResolvedValue(false),
    };
    return {
      prisma,
      realtime,
      authorization,
      service: new DisputesService(prisma as never, realtime as never, undefined, authorization as never),
    };
  }

  it('throws NotFoundException when match does not exist', async () => {
    const { prisma, service } = setup();
    prisma.match.findUnique.mockResolvedValue(null);
    await expect(service.getMatchDisputes('u1', 'missing-match')).rejects.toBeInstanceOf(NotFoundException);
  });

  it('denies non-participants and non-admins from reading match disputes', async () => {
    const { prisma, service } = setup();
    prisma.match.findUnique.mockResolvedValue({
      id: 'm1',
      tournamentId: 't1',
      tournament: { leagueId: 'l1', league: { admins: [] } },
      fixture: {
        homeRegistration: { members: [{ userId: 'other-1' }] },
        awayRegistration: { members: [{ userId: 'other-2' }] },
      },
    });
    await expect(service.getMatchDisputes('outsider', 'm1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows TournamentAdmin with VERIFY_SCORES to resolve an OPEN dispute atomically', async () => {
    const { prisma, authorization, service } = setup();
    authorization.hasTournamentPermission.mockImplementation(
      async (_u: string, _t: string, perm: string) => perm === 'VERIFY_SCORES',
    );
    prisma.$queryRawUnsafe
      .mockResolvedValueOnce([{ id: 'd1', matchId: 'm1', leagueId: 'l1', tournamentId: 't1', status: 'OPEN' }])
      .mockResolvedValueOnce([{ id: 'd1', status: 'RESOLVED' }]);

    const res = await service.resolveDispute('ta-1', 'd1', {
      status: 'RESOLVED',
      resolutionNote: 'Confirmed from video.',
    });
    expect(res.success).toBe(true);
    expect(prisma.$transactionWithRetry).toHaveBeenCalledTimes(1);
    expect(prisma.$queryRawUnsafe.mock.calls[1][0]).toContain("AND \"status\" = 'OPEN'");
  });

  it('rejects concurrent double-resolution with ConflictException when OPEN guard matches 0 rows', async () => {
    const { prisma, authorization, service } = setup();
    authorization.isLeagueAdmin.mockResolvedValue(true);
    prisma.$queryRawUnsafe
      .mockResolvedValueOnce([{ id: 'd1', matchId: 'm1', leagueId: 'l1', tournamentId: 't1', status: 'OPEN' }])
      .mockResolvedValueOnce([]);

    await expect(
      service.resolveDispute('admin-1', 'd1', { status: 'REJECTED', resolutionNote: 'Too late.' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });
});
