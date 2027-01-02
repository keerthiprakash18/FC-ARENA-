import { describe, expect, it, vi } from 'vitest';
import { LeaguesService } from './leagues.service.js';

describe('League join request notifications', () => {
  it('notifies the league admin immediately after an Android or web join request is stored', async () => {
    const application = {
      id: 'application-1',
      leagueId: 'league-1',
      userId: 'player-1',
      status: 'PENDING',
    };
    const transaction = {
      leagueApplication: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        findUniqueOrThrow: vi.fn().mockResolvedValue(application),
        updateMany: vi.fn(),
      },
    };
    const prisma = {
      league: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'league-1',
          code: 'CHENNAI',
          creatorUserId: 'owner-1',
          maxMembers: 100,
          _count: { members: 1 },
        }),
      },
      leagueMember: {
        findUnique: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
      },
      leagueApplication: {
        findUnique: vi.fn().mockResolvedValue(null),
      },
      $transactionWithRetry: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const notifications = {
      notifyLeagueJoinRequest: vi.fn().mockResolvedValue(undefined),
    };
    const service = new LeaguesService(
      prisma as never,
      { isInteractionBlocked: vi.fn().mockResolvedValue(false) } as never,
      {} as never,
      notifications as never,
    );

    const response = await service.requestToJoin('player-1', 'CHENNAI');

    expect(response.success).toBe(true);
    expect(prisma.leagueApplication.findUnique).toHaveBeenCalled();
    expect(prisma.$transactionWithRetry).toHaveBeenCalled();
    expect(notifications.notifyLeagueJoinRequest).toHaveBeenCalledWith('application-1', false);
  });

  it('allows players who previously left or were removed (APPROVED app, no membership) to re-apply', async () => {
    const updatedApp = {
      id: 'application-old',
      leagueId: 'league-1',
      userId: 'player-1',
      status: 'PENDING',
    };
    const transaction = {
      leagueApplication: {
        createMany: vi.fn(),
        findUniqueOrThrow: vi.fn().mockResolvedValue(updatedApp),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const prisma = {
      league: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'league-1',
          code: 'CHENNAI',
          creatorUserId: 'owner-1',
          maxMembers: 100,
          _count: { members: 1 },
        }),
      },
      leagueMember: {
        findUnique: vi.fn().mockResolvedValue(null),
        count: vi.fn().mockResolvedValue(0),
      },
      leagueApplication: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'application-old',
          leagueId: 'league-1',
          userId: 'player-1',
          status: 'APPROVED',
        }),
      },
      $transactionWithRetry: vi.fn(async (callback: (tx: unknown) => Promise<unknown>) =>
        callback(transaction),
      ),
    };
    const notifications = {
      notifyLeagueJoinRequest: vi.fn().mockResolvedValue(undefined),
    };
    const service = new LeaguesService(
      prisma as never,
      { isInteractionBlocked: vi.fn().mockResolvedValue(false) } as never,
      {} as never,
      notifications as never,
    );

    const response = await service.requestToJoin('player-1', 'CHENNAI');
    expect(response.success).toBe(true);
    expect(transaction.leagueApplication.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'application-old', status: 'APPROVED' },
      data: expect.objectContaining({ status: 'PENDING' }),
    }));
  });
});
