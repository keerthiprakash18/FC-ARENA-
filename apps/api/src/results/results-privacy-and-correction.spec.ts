import { ForbiddenException, Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { ResultsService } from './results.service.js';
import { ResultCorrectionService } from './result-correction.service.js';

describe('ResultsService privacy, authorization, stats guard and logging', () => {
  it('enforces PRIVATE tournament visibility in getMatchResults and getStandings', async () => {
    const privateTournament = {
      id: 't-priv',
      name: 'Private Cup',
      leagueId: 'l-1',
      visibility: 'PRIVATE',
      createdByUserId: 'creator-1',
      format: 'LEAGUE',
      mode: 'SOLO',
      status: 'ACTIVE',
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
      duoAggregateEnabled: false,
      teamSize: 1,
      _count: { groups: 0 },
    };
    const match = {
      id: 'm-1',
      tournamentId: 't-priv',
      status: 'SCHEDULED',
      confirmedResultSubmissionId: null,
      duoGameProgress: null,
      tournament: privateTournament,
      fixture: {
        homeRegistrationId: 'reg-h',
        awayRegistrationId: 'reg-a',
        homeRegistration: { id: 'reg-h', createdAt: new Date(), registeredByUserId: 'h1', members: [{ userId: 'h1', createdAt: new Date(), user: { id: 'h1', fullName: 'H', player: null } }] },
        awayRegistration: { id: 'reg-a', createdAt: new Date(), registeredByUserId: 'a1', members: [{ userId: 'a1', createdAt: new Date(), user: { id: 'a1', fullName: 'A', player: null } }] },
      },
    };
    const prisma: any = {
      match: { findUnique: vi.fn().mockResolvedValue(match) },
      tournament: { findUnique: vi.fn().mockResolvedValue(privateTournament) },
      user: { findUnique: vi.fn().mockResolvedValue({ role: 'USER' }) },
      league: { findUnique: vi.fn().mockResolvedValue({ creatorUserId: 'owner-1' }) },
      leagueAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
      tournamentAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
      tournamentRegistrationMember: { findUnique: vi.fn().mockResolvedValue(null) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue([]) },
      resultSubmission: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const authorization: any = {
      canVerifyResult: vi.fn().mockResolvedValue(false),
      canManageStandings: vi.fn().mockResolvedValue(false),
    };
    const service = new ResultsService(prisma, authorization, { publish: vi.fn() } as any);

    await expect(service.getMatchResults('stranger', 'm-1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.getStandings('stranger', 't-priv')).rejects.toBeInstanceOf(ForbiddenException);

    // Registered member is allowed
    prisma.tournamentRegistrationMember.findUnique.mockResolvedValueOnce({ id: 'rm-1' });
    await expect(service.getMatchResults('h1', 'm-1')).resolves.toMatchObject({ success: true });

    // League owner is allowed
    prisma.league.findUnique.mockResolvedValueOnce({ creatorUserId: 'owner-1' });
    prisma.tournamentRegistrationMember.findUnique.mockResolvedValueOnce(null);
    await expect(service.getStandings('owner-1', 't-priv')).resolves.toMatchObject({ success: true });

    // SUPER_ADMIN is allowed
    prisma.user.findUnique.mockResolvedValueOnce({ role: 'SUPER_ADMIN' });
    prisma.league.findUnique.mockResolvedValueOnce({ creatorUserId: 'other' });
    await expect(service.getStandings('super-1', 't-priv')).resolves.toMatchObject({ success: true });
  });

  it('re-verifies participant membership inside Serializable transaction for SOLO matches', async () => {
    const preMatch = {
      id: 'm-solo',
      tournamentId: 't-1',
      status: 'SCHEDULED',
      confirmedResultSubmissionId: null,
      tournament: { id: 't-1', mode: 'SOLO', duoAggregateEnabled: false, competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' },
      fixture: {
        homeRegistration: { members: [{ userId: 'u-submitter' }] },
        awayRegistration: { members: [{ userId: 'u-away' }] },
      },
    };
    const txMatch = {
      ...preMatch,
      fixture: {
        homeRegistration: { members: [{ userId: 'u-replacement' }] },
        awayRegistration: { members: [{ userId: 'u-away' }] },
      },
    };
    const tx: any = {
      match: { findUnique: vi.fn().mockResolvedValue(txMatch) },
      resultSubmission: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    };
    const prisma: any = {
      match: { findUnique: vi.fn().mockResolvedValue(preMatch) },
      $transactionWithRetry: vi.fn(async (fn: any) => fn(tx)),
    };
    const authorization: any = { canVerifyResult: vi.fn().mockResolvedValue(false) };
    const service = new ResultsService(prisma, authorization, { publish: vi.fn() } as any);

    await expect(
      service.submitResult('u-submitter', 'm-solo', { homeScore: 2, awayScore: 1 }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(tx.resultSubmission.create).not.toHaveBeenCalled();
  });

  it('skips corrupt/missing duoGames in getMyStatistics instead of throwing ConflictException', async () => {
    const tournament = {
      id: 't-duo',
      leagueId: 'l-1',
      duoAggregateEnabled: true,
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
    };
    const prisma: any = {
      tournament: { findUnique: vi.fn().mockResolvedValue(tournament) },
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }) },
      tournamentRegistrationMember: { findUnique: vi.fn().mockResolvedValue({ registrationId: 'r-1' }) },
      fixture: {
        findMany: vi.fn().mockResolvedValue([
          {
            id: 'fx-corrupt',
            groupId: null,
            phase: 'STAGE',
            sequence: 1,
            matchday: 1,
            roundNumber: 1,
            homeRegistrationId: 'r-1',
            awayRegistrationId: 'r-2',
            status: 'COMPLETED',
            match: {
              id: 'm-1',
              status: 'COMPLETED',
              confirmedResultSubmissionId: 'res-1',
              confirmedResult: {
                id: 'res-1',
                status: 'CONFIRMED',
                homeScore: 2,
                awayScore: 1,
                duoGames: null,
                statEvents: [],
              },
            },
          },
        ]),
      },
    };
    const service = new ResultsService(prisma, {} as any, { publish: vi.fn() } as any);
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    try {
      const res = await service.getMyStatistics('u-1', 't-duo');
      expect(res.data.statistic).toMatchObject({ matches: 0, wins: 0, goalsFor: 0 });
      expect(warnSpy).toHaveBeenCalled();
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('logs settleMatch errors via Logger instead of silently swallowing', async () => {
    const warnSpy = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    const prisma: any = {
      resultSubmission: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'sub-1',
          homeScore: 2,
          awayScore: 1,
          match: { id: 'm-1', tournamentId: 't-1', tournament: { id: 't-1' } },
        }),
      },
      $transactionWithRetry: vi.fn().mockResolvedValue({ success: true, data: { message: 'ok' }, error: null }),
    };
    const predictions: any = {
      settleMatch: vi.fn().mockRejectedValue(new Error('db timeout')),
    };
    const service = new ResultsService(
      prisma,
      { assertCanVerifyResult: vi.fn().mockResolvedValue(undefined) } as any,
      { publish: vi.fn() } as any,
      undefined,
      undefined,
      predictions,
    );
    try {
      await service.confirmResult('admin-1', 'sub-1');
      await new Promise((r) => setImmediate(r));
      expect(warnSpy).toHaveBeenCalledWith(expect.stringContaining('db timeout'));
    } finally {
      warnSpy.mockRestore();
    }
  });
});

describe('ResultCorrectionService prediction coin reversals', () => {
  function setupWallet(initialBalance: number, paidDelta = 25, existingReversal = false) {
    const entries = new Map<string, { id: string; delta: number }>([
      ['u-1:prediction:m-1', { id: 'e-1', delta: paidDelta }],
    ]);
    if (existingReversal) {
      entries.set('u-1:prediction-reversal:m-1', { id: 'rev-1', delta: -paidDelta });
    }
    let balance = initialBalance;
    const tx: any = {
      matchPrediction: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'p-1', userId: 'u-1', pick: 'HOME', status: 'WON', rewardCoins: paidDelta },
        ]),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      arenaCoinEntry: {
        findUnique: vi.fn(async ({ where }: any) => entries.get(`${where.userId_reference.userId}:${where.userId_reference.reference}`) ?? null),
        create: vi.fn(async ({ data }: any) => {
          entries.set(`${data.userId}:${data.reference}`, { id: 'new', delta: data.delta });
          return data;
        }),
      },
      playerRewardWallet: {
        findUnique: vi.fn(async () => ({ balance })),
        update: vi.fn(async ({ data }: any) => {
          balance = data.balance;
          return { balance };
        }),
      },
    };
    return { tx, getBalance: () => balance, entries };
  }

  it('reverses paid prediction wins idempotently and clamps balance >= 0 during resettlePredictions', async () => {
    const service = new ResultCorrectionService({} as any, {} as any, { publish: vi.fn() } as any);
    const { tx, getBalance } = setupWallet(10, 25, false);

    await (service as any).resettlePredictions(tx, 'm-1', 0, 2);
    expect(getBalance()).toBe(0);
    expect(tx.arenaCoinEntry.create).toHaveBeenCalledWith({
      data: {
        userId: 'u-1',
        kind: 'PREDICTION_REVERSAL',
        reference: 'prediction-reversal:m-1',
        delta: -10,
        balanceAfter: 0,
      },
    });

    // Running reversal a second time is a no-op (idempotent)
    await (service as any).resettlePredictions(tx, 'm-1', 0, 2);
    expect(tx.arenaCoinEntry.create).toHaveBeenCalledTimes(1);
    expect(getBalance()).toBe(0);
  });

  it('reverses paid prediction wins inside reverseResult before resetting predictions to PENDING', async () => {
    const { tx, getBalance } = setupWallet(40, 25, false);
    const match = {
      id: 'm-1',
      tournamentId: 't-1',
      tournament: { format: 'LEAGUE', competitionFormat: 'CUSTOM_MANUAL', status: 'ACTIVE', _count: { groups: 0 } },
      confirmedResult: { id: 'sub-1', homeScore: 2, awayScore: 0 },
      fixture: {
        id: 'fx-1',
        groupId: null,
        phase: 'STAGE',
        scheduledAt: null,
        homeRegistration: { id: 'r-h' },
        awayRegistration: { id: 'r-a' },
      },
    };
    Object.assign(tx, {
      match: { findUnique: vi.fn().mockResolvedValue(match), update: vi.fn().mockResolvedValue({}) },
      matchResultStatEvent: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      resultSubmission: { update: vi.fn().mockResolvedValue({}) },
      fixture: { update: vi.fn().mockResolvedValue({}) },
      tournament: { update: vi.fn().mockResolvedValue({}), findUnique: vi.fn().mockResolvedValue({ format: 'LEAGUE', duoAggregateEnabled: false, competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', _count: { groups: 0 } }) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentStanding: { deleteMany: vi.fn().mockResolvedValue({}) },
      playerTournamentStatistic: { deleteMany: vi.fn().mockResolvedValue({}) },
    });
    tx.match.findMany = vi.fn().mockResolvedValue([]);
    const prisma: any = {
      match: { findUnique: vi.fn().mockResolvedValue(match) },
      $transactionWithRetry: vi.fn(async (fn: any) => fn(tx)),
    };
    const service = new ResultCorrectionService(
      prisma,
      { assertCanVerifyResult: vi.fn().mockResolvedValue(undefined) } as any,
      { publish: vi.fn() } as any,
    );

    await service.reverseResult('admin-1', 'm-1', { reason: 'Wrong score' });
    expect(getBalance()).toBe(15);
    expect(tx.arenaCoinEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'u-1',
        kind: 'PREDICTION_REVERSAL',
        reference: 'prediction-reversal:m-1',
        delta: -25,
        balanceAfter: 15,
      }),
    });
    expect(tx.matchPrediction.updateMany).toHaveBeenCalledWith({
      where: { matchId: 'm-1', status: { in: ['WON', 'LOST'] } },
      data: { status: 'PENDING', rewardCoins: 0, settledAt: null },
    });
  });

  it('re-credits prediction reward on A -> B -> A score swings without duplicating payouts', async () => {
    const ledger: Array<{ id: string; userId: string; reference: string; delta: number }> = [];
    let balance = 0;
    const tx: any = {
      $executeRaw: vi.fn().mockResolvedValue(1),
      matchPrediction: {
        findMany: vi.fn(),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      arenaCoinEntry: {
        findMany: vi.fn(async ({ where }: any) =>
          ledger.filter((row) => row.userId === where.userId && where.OR.some((clause: any) =>
            typeof clause.reference === 'string'
              ? row.reference === clause.reference
              : row.reference.startsWith(clause.reference.startsWith),
          )),
        ),
        findUnique: vi.fn(async ({ where }: any) =>
          ledger.find((row) => row.userId === where.userId_reference.userId && row.reference === where.userId_reference.reference) ?? null,
        ),
        create: vi.fn(async ({ data }: any) => {
          ledger.push({ id: `e-${ledger.length + 1}`, userId: data.userId, reference: data.reference, delta: data.delta });
          return data;
        }),
      },
      playerRewardWallet: {
        findUnique: vi.fn(async () => ({ balance })),
        update: vi.fn(async ({ data }: any) => {
          balance = typeof data.balance === 'number' ? data.balance : balance + data.balance.increment;
          return { balance };
        }),
      },
    };
    const service = new ResultCorrectionService({} as any, {} as any, { publish: vi.fn() } as any);

    // 1. Initial outcome A (HOME wins)
    tx.matchPrediction.findMany.mockResolvedValueOnce([{ id: 'p-1', userId: 'u-1', pick: 'HOME', status: 'PENDING', rewardCoins: 0 }]);
    await (service as any).resettlePredictions(tx, 'm-aba', 2, 0);
    expect(balance).toBe(25);

    // 2. Corrected to B (AWAY wins) -> reverses initial credit
    tx.matchPrediction.findMany.mockResolvedValueOnce([{ id: 'p-1', userId: 'u-1', pick: 'HOME', status: 'WON', rewardCoins: 25 }]);
    await (service as any).resettlePredictions(tx, 'm-aba', 0, 2);
    expect(balance).toBe(0);

    // 3. Corrected back to A (HOME wins) -> re-credits under :r1 reference
    tx.matchPrediction.findMany.mockResolvedValueOnce([{ id: 'p-1', userId: 'u-1', pick: 'HOME', status: 'LOST', rewardCoins: 0 }]);
    await (service as any).resettlePredictions(tx, 'm-aba', 2, 1);
    expect(balance).toBe(25);
    expect(ledger.map((row) => [row.reference, row.delta])).toEqual([
      ['prediction:m-aba', 25],
      ['prediction-reversal:m-aba', -25],
      ['prediction:m-aba:r1', 25],
    ]);
  });

  it('rejects confirmResult on CANCELLED match, blocks reverseResult with active goal adjustments, and allows DOUBLE_CHANCE playoff rematches', async () => {
    // confirmResult on CANCELLED match
    const cancelledSubmission = {
      id: 'sub-c',
      matchId: 'm-c',
      status: 'PENDING_VERIFICATION',
      homeScore: 1,
      awayScore: 0,
      match: {
        id: 'm-c',
        tournamentId: 't-1',
        status: 'CANCELLED',
        confirmedResultSubmissionId: null,
        tournament: { competitionFormat: 'CUSTOM_MANUAL', duoAggregateEnabled: false, _count: { groups: 0 } },
        fixture: { status: 'CANCELLED', homeRegistration: { id: 'h', members: [] }, awayRegistration: { id: 'a', members: [] } },
      },
    };
    const resultsPrisma: any = {
      resultSubmission: { findUnique: vi.fn().mockResolvedValue(cancelledSubmission) },
      $transactionWithRetry: vi.fn(async (fn: any) => fn({ resultSubmission: { findUnique: vi.fn().mockResolvedValue(cancelledSubmission) } })),
      fixture: { findFirst: vi.fn().mockResolvedValue(null) },
    };
    const resultsSvc = new ResultsService(
      resultsPrisma,
      { assertCanVerifyResult: vi.fn().mockResolvedValue(undefined) } as any,
      { publish: vi.fn() } as any,
    );
    await expect(resultsSvc.confirmResult('admin-1', 'sub-c')).rejects.toMatchObject({
      response: { error: { code: 'MATCH_CANCELLED' } },
    });

    // assertPairNotAlreadyCompleted scopes PLAYOFF rematches by roundNumber & matchday across all formats
    await (resultsSvc as any).assertPairNotAlreadyCompleted(resultsPrisma, {
      tournamentId: 't-dc',
      tournament: { competitionFormat: 'ROUND_ROBIN', legType: 'HOME_AWAY' },
      fixture: { id: 'fx-gf', groupId: null, phase: 'PLAYOFF', roundNumber: 4, matchday: 4, homeRegistrationId: 'r1', awayRegistrationId: 'r2' },
    });
    expect(resultsPrisma.fixture.findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        phase: 'PLAYOFF',
        roundNumber: 4,
        matchday: 4,
      }),
    }));

    // reverseResult blocks when active match-linked goal adjustment exists
    const adjMatch = {
      id: 'm-adj',
      tournamentId: 't-1',
      tournament: { format: 'LEAGUE', competitionFormat: 'CUSTOM_MANUAL', status: 'ACTIVE', _count: { groups: 0 } },
      confirmedResult: { id: 'sub-1', homeScore: 2, awayScore: 0 },
      fixture: { id: 'fx-1', groupId: null, phase: 'STAGE', scheduledAt: null, homeRegistration: { id: 'h' }, awayRegistration: { id: 'a' } },
    };
    const adjPrisma: any = {
      match: { findUnique: vi.fn().mockResolvedValue(adjMatch) },
      tournamentStandingAdjustment: { findMany: vi.fn().mockResolvedValue([{ id: 'adj-1' }]) },
      $transactionWithRetry: vi.fn(async (fn: any) => fn(adjPrisma)),
    };
    const corrSvc = new ResultCorrectionService(
      adjPrisma,
      { assertCanVerifyResult: vi.fn().mockResolvedValue(undefined) } as any,
      { publish: vi.fn() } as any,
    );
    await expect(corrSvc.reverseResult('admin-1', 'm-adj', { reason: 'fix' })).rejects.toMatchObject({
      response: { error: { code: 'MATCH_HAS_ACTIVE_STANDING_ADJUSTMENTS' } },
    });
  });

  it('enforces PRIVATE tournament visibility on getStandingAdjustments', async () => {
    const prisma: any = {
      tournament: { findUnique: vi.fn().mockResolvedValue({ id: 't-priv', leagueId: 'l-1', visibility: 'PRIVATE', createdByUserId: 'owner' }) },
      user: { findUnique: vi.fn().mockResolvedValue({ role: 'PLAYER' }) },
      league: { findUnique: vi.fn().mockResolvedValue({ creatorUserId: 'owner' }) },
      leagueAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
      tournamentAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
      tournamentRegistrationMember: { findUnique: vi.fn().mockResolvedValue(null) },
    };
    const service = new ResultsService(prisma, {} as any, { publish: vi.fn() } as any);
    await expect(service.getStandingAdjustments('stranger', 't-priv')).rejects.toBeInstanceOf(ForbiddenException);
  });
});
