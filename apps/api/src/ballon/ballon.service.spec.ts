import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';

import {
  BallonService,
} from './ballon.service.js';

function basePrisma() {
  return {
    user: {
      findUnique:
        vi.fn().mockResolvedValue({
          role:
            'SUPER_ADMIN',
          status:
            'ACTIVE',
        }),
      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),
    },

    league: {
      count:
        vi.fn().mockResolvedValue(
          0,
        ),
    },

    leagueAdmin: {
      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),
    },

    tournament: {
      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),
    },

    ballonSeason: {
      create:
        vi.fn().mockImplementation(
          async ({
            data,
          }: any) => ({
            id:
              'season-1',
            status:
              'DRAFT',
            ...data,
          }),
        ),

      findUnique:
        vi.fn(),

      update:
        vi.fn(),

      delete:
        vi.fn(),

      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),

      findFirst:
        vi.fn().mockResolvedValue(
          null,
        ),
    },

    ballonFinalRanking: {
      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),
    },

    seasonalAward: {
      findMany:
        vi.fn().mockResolvedValue(
          [],
        ),
    },
  };
}

function dto(
  startAt: string,
  endAt: string,
) {
  return {
    name:
      'FC Arena Ballon Test',
    startAt,
    endAt,
    eligibleLeagueIds:
      [],
    eligibleTournamentIds:
      [],
  };
}

describe('BallonService rules', () => {
  it.each([
    [
      '2026-10-01T00:00:00.000Z',
      '2026-10-31T23:59:59.000Z',
       10,
    ],
    [
      '2026-10-01T00:00:00.000Z',
      '2026-11-30T23:59:59.000Z',
       10,
    ],
    [
      '2026-10-01T00:00:00.000Z',
      '2026-12-31T23:59:59.000Z',
       10,
    ],
  ])(
    'uses safe live-ranking defaults',
    async (
      startAt,
      endAt,
      expectedMinimum,
    ) => {
      const prisma =
        basePrisma();

      const service =
        new BallonService(
          prisma as any,
        );

      const response:
        any =
        await service.createSeason(
          'admin',
          dto(
            startAt,
            endAt,
          ),
        );

      expect(
        response.data.season
          .minimumMatches,
      ).toBe(
        expectedMinimum,
      );

      expect(
        response.data.season.maximumMatches,
      ).toBe(40);

      expect(
        response.data.season.tournamentRequirements,
      ).toEqual({
        SOLO: 0,
        DUO: 0,
        TEAM: 0,
      });

      expect(
        response.data.season.scoringConfig,
      ).toEqual({
        matchPerformance: 21,
        attack: 14,
        defence: 10.5,
        goalDifference: 10.5,
        bigMatches: 10.5,
        consistency: 3.5,
        fantasy: 30,
      });
    },
  );

  it('rejects a maximum match cap below the minimum', async () => {
    const prisma = basePrisma();
    const service = new BallonService(prisma as any);

    await expect(
      service.createSeason('admin', {
        ...dto(
          '2026-10-01T00:00:00.000Z',
          '2026-12-31T23:59:59.000Z',
        ),
        minimumMatches: 10,
        maximumMatches: 5,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('deletes editable seasons so an administrator can restart cleanly', async () => {
    const prisma = basePrisma();
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-1',
      status: 'LIVE',
      eligibleLeagueIds: [],
      eligibleTournamentIds: [],
    });
    const service = new BallonService(prisma as any);

    const response = await service.deleteSeason('admin', 'season-1');

    expect(response.data.deleted).toBe(true);
    expect(prisma.ballonSeason.delete).toHaveBeenCalledWith({
      where: { id: 'season-1' },
    });
  });

  it('invalidates the Ballon Redis cache on season deletion', async () => {
    const prisma = basePrisma();
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-1',
      status: 'LIVE',
      eligibleLeagueIds: [],
      eligibleTournamentIds: [],
    });
    const cache = { delByPrefix: vi.fn().mockResolvedValue(undefined) };
    const service = new BallonService(prisma as any, cache as any);

    await service.deleteSeason('admin', 'season-1');

    expect(cache.delByPrefix).toHaveBeenCalledWith('ballon:v1:');
  });

  it('rejects invalid scoring totals', async () => {
    const prisma =
      basePrisma();

    const service =
      new BallonService(
        prisma as any,
      );

    await expect(
      service.createSeason(
        'admin',
        {
          ...dto(
            '2026-10-01T00:00:00.000Z',
            '2026-10-31T23:59:59.000Z',
          ),

          scoringConfig: {
            matchPerformance:
              30,
            attack: 20,
            defence: 15,
            goalDifference:
              15,
            bigMatches: 15,
            consistency: 10,
          },
        },
      ),
    ).rejects.toBeTruthy();
  });

  it('freezes configuration after DRAFT', async () => {
    const prisma =
      basePrisma();

    prisma.ballonSeason
      .findUnique
      .mockResolvedValue({
        id: 'season-1',
        status: 'LIVE',
        startAt:
          new Date(
            '2026-10-01T00:00:00.000Z',
          ),
        endAt:
          new Date(
            '2026-12-31T23:59:59.000Z',
          ),
        eligibleLeagueIds:
          [],
        eligibleTournamentIds:
          [],
        scoringConfig: {
          matchPerformance:
            30,
          attack: 20,
          defence: 15,
          goalDifference: 15,
          bigMatches: 15,
          consistency: 5,
        },
      });

    const service =
      new BallonService(
        prisma as any,
      );

    await expect(
      service.updateSeason(
        'admin',
        'season-1',
        {
          name:
            'Changed',
        },
      ),
    ).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('blocks early finalization', async () => {
    const prisma =
      basePrisma();

    prisma.ballonSeason
      .findUnique
      .mockResolvedValue({
        id: 'season-1',
        status: 'LIVE',
        startAt:
          new Date(
            '2099-01-01T00:00:00.000Z',
          ),
        endAt:
          new Date(
            '2099-02-01T00:00:00.000Z',
          ),
        eligibleLeagueIds:
          [],
        eligibleTournamentIds:
          [],
      });

    const service =
      new BallonService(
        prisma as any,
      );

    await expect(
      service.finalizeSeason(
        'admin',
        'season-1',
      ),
    ).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('does not expose DRAFT seasons to ordinary users by id', async () => {
    const prisma =
      basePrisma();

    prisma.user
      .findUnique
      .mockResolvedValue({
        role: 'USER',
        status: 'ACTIVE',
      });

    prisma.ballonSeason
      .findUnique
      .mockResolvedValue({
        id: 'season-1',
        status: 'DRAFT',
        eligibleLeagueIds:
          [],
        eligibleTournamentIds:
          [],
        rankingLimit: 20,
      });

    const service =
      new BallonService(
        prisma as any,
      );

    await expect(
      service.getSeason(
        'player',
        'season-1',
      ),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows locked historical seasons to remain readable', async () => {
    const prisma =
      basePrisma();

    prisma.user
      .findUnique
      .mockResolvedValue({
        role: 'USER',
        status: 'ACTIVE',
      });

    prisma.ballonSeason
      .findUnique
      .mockResolvedValue({
        id: 'season-1',
        status: 'LOCKED',
        rankingLimit: 20,
        eligibleLeagueIds:
          [],
        eligibleTournamentIds:
          [],
      });

    const service =
      new BallonService(
        prisma as any,
      );

    const response:
      any =
      await service.getSeason(
        'player',
        'season-1',
      );

    expect(
      response.data.rankings
        .locked,
    ).toBe(true);
  });

  it('rejects a non-admin global season creation', async () => {
    const prisma =
      basePrisma();

    prisma.user
      .findUnique
      .mockResolvedValue({
        role: 'USER',
        status: 'ACTIVE',
      });

    const service =
      new BallonService(
        prisma as any,
      );

    await expect(
      service.createSeason(
        'player',
        dto(
          '2026-10-01T00:00:00.000Z',
          '2026-10-31T23:59:59.000Z',
        ),
      ),
    ).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('uses explicit eligibleTournamentIds precedence over eligibleLeagueIds and fails closed when both are empty', async () => {
    const prisma = basePrisma() as any;
    prisma.ballonRankingSnapshot = {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      findFirst: vi.fn().mockResolvedValue(null),
    };
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-scoped',
      status: 'LIVE',
      startAt: new Date('2026-10-01T00:00:00.000Z'),
      endAt: new Date('2026-12-31T23:59:59.000Z'),
      rankingLimit: 20,
      eligibleLeagueIds: ['global-league'],
      eligibleTournamentIds: ['event-cup-1'],
      tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 },
      scoringConfig: null,
    });
    prisma.tournament.findMany.mockResolvedValue([]);
    const service = new BallonService(prisma);

    await service.getRankings('viewer', 'season-scoped', 'all');
    const firstCallWhere = prisma.tournament.findMany.mock.calls.at(-1)?.[0]?.where;
    expect(firstCallWhere.id).toEqual({ in: ['event-cup-1'] });
    expect(firstCallWhere.OR).toBeUndefined();
    expect(firstCallWhere.leagueId).toBeUndefined();

    // When both eligibleTournamentIds and eligibleLeagueIds are empty, fail closed (return [] without querying all tournaments).
    prisma.tournament.findMany.mockClear();
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-empty',
      status: 'LIVE',
      startAt: new Date('2026-10-01T00:00:00.000Z'),
      endAt: new Date('2026-12-31T23:59:59.000Z'),
      rankingLimit: 20,
      eligibleLeagueIds: [],
      eligibleTournamentIds: [],
      tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 },
      scoringConfig: null,
    });
    const emptyRes = await service.getRankings('viewer', 'season-empty', 'all');
    expect(emptyRes.data.rows).toEqual([]);
    expect(emptyRes.data.tournaments).toEqual([]);
    expect(prisma.tournament.findMany).not.toHaveBeenCalled();
  });

  it('blocks unauthorized viewers from PRIVATE-only Ballon seasons and PRIVATE tournament drill-down', async () => {
    const prisma = basePrisma();
    prisma.user.findUnique.mockResolvedValue({ role: 'USER', status: 'ACTIVE' });
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-private',
      status: 'LIVE',
      startAt: new Date('2026-10-01T00:00:00.000Z'),
      endAt: new Date('2026-12-31T23:59:59.000Z'),
      rankingLimit: 20,
      eligibleLeagueIds: ['global-league'],
      eligibleTournamentIds: ['private-wm'],
      tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 },
      scoringConfig: null,
    });
    prisma.tournament.findMany.mockResolvedValue([
      { id: 'private-wm', leagueId: 'global-league', visibility: 'PRIVATE', createdByUserId: 'owner' },
    ]);
    const auth = {
      canAccessTournamentVisibility: vi.fn().mockResolvedValue(false),
      assertCanAccessTournamentVisibility: vi.fn().mockRejectedValue(new ForbiddenException('private')),
    };
    const service = new BallonService(prisma as any, undefined, auth as any);
    await expect(service.getRankings('ordinary-member', 'season-private', 'all')).rejects.toBeInstanceOf(
      ForbiddenException,
    );

    // Mixed season drill-down into a private tournament must also reject unauthorized viewers.
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-mixed',
      status: 'LIVE',
      startAt: new Date('2026-10-01T00:00:00.000Z'),
      endAt: new Date('2026-12-31T23:59:59.000Z'),
      rankingLimit: 20,
      eligibleLeagueIds: ['global-league'],
      eligibleTournamentIds: [],
      tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 },
      scoringConfig: null,
    });
    (prisma.tournament as any).findUnique = vi.fn().mockResolvedValue({
      id: 'private-wm',
      leagueId: 'global-league',
      visibility: 'PRIVATE',
      createdByUserId: 'owner',
    });
    await expect(
      service.getRankings('ordinary-member', 'season-mixed', 'all', 'private-wm'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rethrows unexpected database errors from walkover claim filtering instead of swallowing them', async () => {
    const prisma = basePrisma() as any;
    prisma.ballonSeason.findUnique.mockResolvedValue({
      id: 'season-err',
      status: 'LIVE',
      startAt: new Date('2026-10-01T00:00:00.000Z'),
      endAt: new Date('2026-10-31T23:59:59.000Z'),
      rankingLimit: 20,
      eligibleLeagueIds: ['league-1'],
      eligibleTournamentIds: [],
      tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 },
      scoringConfig: null,
    });
    prisma.tournament.findMany.mockResolvedValue([
      { id: 'cup-1', name: 'Cup', leagueId: 'league-1', visibility: 'PUBLIC', mode: 'SOLO', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' },
    ]);
    prisma.match = {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'match-1',
          tournamentId: 'cup-1',
          confirmedResult: { id: 'r1', status: 'CONFIRMED', reviewedAt: new Date('2026-10-10T12:00:00Z'), updatedAt: new Date('2026-10-10T12:00:00Z') },
          fixture: { homeRegistration: { members: [] }, awayRegistration: { members: [] } },
        },
      ]),
    };
    prisma.eventCampaignWalkoverClaim = {
      findMany: vi.fn().mockRejectedValue(new Error('DB connection lost')),
    };
    const service = new BallonService(prisma);
    await expect(service.getRankings('viewer', 'season-err', 'all')).rejects.toThrow('DB connection lost');
  });

  it('skips global snapshot writes when a season includes PRIVATE tournaments and requires explicit admin permissions in assertCanManageScope', async () => {
    const prisma = basePrisma() as any;
    prisma.tournament.findMany.mockResolvedValue([{ id: 't-priv', leagueId: 'l1', visibility: 'PRIVATE', mode: 'SOLO' }]);
    const service = new BallonService(prisma);
    const snapSpy = vi.spyOn(service as any, 'captureDailySnapshot').mockResolvedValue(undefined);
    vi.spyOn(service as any, 'computeRankings').mockResolvedValue({ tournaments: [], rows: [] });
    vi.spyOn(service as any, 'previousPositions').mockResolvedValue(new Map());
    await (service as any).getRankingsData({ id: 's1', status: 'LIVE', rankingLimit: 20, eligibleTournamentIds: ['t-priv'], eligibleLeagueIds: [] }, 10, undefined, 'viewer');
    expect(snapSpy).not.toHaveBeenCalled();

    // Bare leagueAdmin row with no management permission or OWNER role must be rejected.
    prisma.user.findUnique.mockResolvedValue({ role: 'USER', status: 'ACTIVE' });
    prisma.league.findMany = vi.fn().mockResolvedValue([{ id: 'l1', creatorUserId: 'someone-else' }]);
    prisma.leagueAdmin.findMany.mockResolvedValue([{ leagueId: 'l1', role: 'ADMIN', permissions: ['VIEW_REPORTS'] }]);
    await expect((service as any).assertCanManageScope('viewer', ['l1'], [])).rejects.toBeInstanceOf(ForbiddenException);
  });
});
