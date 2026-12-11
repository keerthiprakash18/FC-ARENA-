import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DisputesService } from './disputes.service.js';

describe('DisputesService', () => {
  function setup() {
    const prisma = {
      match: { findUnique: vi.fn() },
      leagueAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
      $queryRawUnsafe: vi.fn().mockResolvedValue([]),
    };
    const realtime = { publish: vi.fn() };
    return { prisma, realtime, service: new DisputesService(prisma as never, realtime as never) };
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
      tournament: { leagueId: 'l1', league: { admins: [] } },
      fixture: {
        homeRegistration: { members: [{ userId: 'other-1' }] },
        awayRegistration: { members: [{ userId: 'other-2' }] },
      },
    });
    await expect(service.getMatchDisputes('outsider', 'm1')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
