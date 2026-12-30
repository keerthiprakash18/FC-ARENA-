import { describe, expect, it, vi } from 'vitest';
import { PublicGrowthService } from './public-growth.service.js';

describe('PublicGrowthService', () => {
  it('lists only PUBLIC tournaments and maps approved counts safely', async () => {
    const findMany = vi.fn().mockResolvedValue([
      {
        code: 'GLOBAL-CUP',
        name: 'Global Cup',
        logoUrl: null,
        status: 'ACTIVE',
        mode: 'SOLO',
        format: 'KNOCKOUT',
        maxEntries: 32,
        startAt: new Date('2026-12-01T00:00:00.000Z'),
        endAt: null,
        updatedAt: new Date('2026-12-20T00:00:00.000Z'),
        league: { name: 'World League', code: 'WRL', logoUrl: null, region: 'Global' },
        _count: { registrations: 24 },
      },
    ]);
    const service = new PublicGrowthService({ tournament: { findMany } } as never);

    const res = await service.listTournaments({ limit: 500, status: 'DRAFT' });

    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        take: 50,
        where: expect.objectContaining({
          visibility: 'PUBLIC',
          status: { in: ['ACTIVE', 'REGISTRATION_OPEN', 'COMPLETED'] },
        }),
      }),
    );
    expect(res.data.tournaments[0]).toMatchObject({
      code: 'GLOBAL-CUP',
      approvedEntries: 24,
      maxEntries: 32,
    });
  });

  it('records sanitized growth events without PII', async () => {
    const create = vi.fn().mockResolvedValue({ id: '1' });
    const service = new PublicGrowthService({ auditLog: { create } } as never);

    const res = await service.recordGrowthEvent({
      event: 'PLAY_STORE_CLICK',
      source: 'discord',
      refCode: 'fca-0001',
      path: '/public/tournaments/CUP',
    });

    expect(res.data.recorded).toBe(true);
    expect(create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        actorUserId: null,
        action: 'GROWTH_EVENT',
        targetId: 'PLAY_STORE_CLICK',
        metadata: expect.objectContaining({
          source: 'discord',
          refCode: 'FCA-0001',
          path: '/public/tournaments/CUP',
        }),
      }),
    });
  });

  it('rejects non-leading-slash paths by storing null', async () => {
    const create = vi.fn().mockResolvedValue({ id: '2' });
    const service = new PublicGrowthService({ auditLog: { create } } as never);

    await service.recordGrowthEvent({
      event: 'SHARE_CARD_DOWNLOAD',
      path: 'https://evil.example/steal',
    });

    expect(create.mock.calls[0][0].data.metadata.path).toBeNull();
  });

  it('includes PUBLIC and LEAGUE stats while excluding PRIVATE and masking league names', async () => {
    const playerFindFirst = vi.fn().mockResolvedValue({
      userId: 'user-1',
      playerCode: 'FCA-P-000001',
      profileImageUrl: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      user: { fullName: 'Arun Kumar' },
      identity: { inGameName: 'ArunFC', isVerified: true },
    });
    const achievementFindMany = vi.fn().mockResolvedValue([
      {
        id: 'ach-1',
        title: 'ðŸ † Secret League Champion',
        type: 'TOURNAMENT_CHAMPION',
        awardedAt: new Date('2026-10-01T00:00:00.000Z'),
        tournament: { visibility: 'LEAGUE', name: 'Secret League' },
      },
    ]);
    const memberCount = vi.fn().mockResolvedValue(3);
    const queryRaw = vi
      .fn()
      .mockResolvedValueOnce([
        { matches: 10, wins: 7, draws: 1, losses: 2, goalsFor: 24, goalsAgainst: 11 },
      ])
      .mockResolvedValueOnce([
        {
          matchId: 'm-1',
          tournamentName: 'FC ARENA League',
          tournamentCode: '',
          roundName: 'MD 5',
          confirmedAt: new Date('2026-12-20T00:00:00.000Z'),
          playerScore: 3,
          opponentScore: 1,
          opponentName: 'RivalFC',
          opponentPlayerCode: 'FCA-P-000002',
        },
        {
          matchId: 'm-2',
          tournamentName: 'Open Cup',
          tournamentCode: 'OPEN-1',
          roundName: 'Final',
          confirmedAt: new Date('2026-12-18T00:00:00.000Z'),
          playerScore: 2,
          opponentScore: 2,
          opponentName: null,
          opponentPlayerCode: 'FCA-P-000003',
        },
      ]);

    const service = new PublicGrowthService({
      player: { findFirst: playerFindFirst },
      achievement: { findMany: achievementFindMany },
      tournamentRegistrationMember: { count: memberCount },
      $queryRaw: queryRaw,
    } as never);

    const res = await service.getPlayerProfile('fca-p-000001');

    expect(playerFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { playerCode: 'FCA-P-000001', user: { status: 'ACTIVE' } },
      }),
    );
    expect(achievementFindMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          tournament: { visibility: { in: ['PUBLIC', 'LEAGUE'] } },
        },
      }),
    );
    expect(memberCount).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          userId: 'user-1',
          registration: { status: 'APPROVED' },
          tournament: { visibility: { in: ['PUBLIC', 'LEAGUE'] }, status: { not: 'CANCELLED' } },
        },
      }),
    );

    const statsSql = queryRaw.mock.calls[0][0].strings.join(' ');
    const recentSql = queryRaw.mock.calls[1][0].strings.join(' ');
    expect(statsSql).toContain("t.visibility IN ('PUBLIC', 'LEAGUE')");
    expect(statsSql).not.toContain("'PRIVATE'");
    expect(statsSql).toContain('result."duoGames"');
    expect(recentSql).toContain("WHEN t.visibility = 'PUBLIC' THEN t.name ELSE 'FC ARENA League'");
    expect(recentSql).toContain("WHEN t.visibility = 'PUBLIC' THEN t.code ELSE ''");
    expect(recentSql).toContain('dg.opponent_user_id');

    expect(res.data.stats).toEqual({
      matches: 10,
      wins: 7,
      draws: 1,
      losses: 2,
      goalsFor: 24,
      goalsAgainst: 11,
      goalDifference: 13,
      winRate: 70,
      tournaments: 3,
      achievements: 1,
      form: ['W', 'D'],
    });
    expect(res.data.recentMatches[0]).toMatchObject({
      tournamentName: 'FC ARENA League',
      tournamentCode: '',
      playerScore: 3,
      opponentScore: 1,
      outcome: 'W',
      opponentName: 'RivalFC',
    });
    expect(res.data.recentMatches[1].opponentName).toBe('FCA-P-000003');
    expect(res.data.achievements[0].title).toBe('League Champion');
  });

  it('returns zeroed stats cleanly when a player has no confirmed matches', async () => {
    const service = new PublicGrowthService({
      player: {
        findFirst: vi.fn().mockResolvedValue({
          userId: 'user-empty',
          playerCode: 'FCA-P-000099',
          profileImageUrl: null,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
          user: { fullName: 'New Player' },
          identity: null,
        }),
      },
      achievement: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { count: vi.fn().mockResolvedValue(0) },
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
    } as never);

    const res = await service.getPlayerProfile('FCA-P-000099');
    expect(res.data.stats).toEqual({
      matches: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      winRate: 0,
      tournaments: 0,
      achievements: 0,
      form: [],
    });
  });

  it('uses direct duoGames scores and masks LEAGUE tournament metadata in head-to-head', async () => {
    const playerFindFirst = vi
      .fn()
      .mockResolvedValueOnce({
        userId: 'user-a',
        playerCode: 'FCA-A',
        profileImageUrl: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        user: { fullName: 'Alpha' },
        identity: { inGameName: 'AlphaFC', isVerified: true },
      })
      .mockResolvedValueOnce({
        userId: 'user-b',
        playerCode: 'FCA-B',
        profileImageUrl: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        user: { fullName: 'Beta' },
        identity: { inGameName: 'BetaFC', isVerified: false },
      });
    const queryRaw = vi.fn().mockResolvedValueOnce([
      {
        matchId: 'm-10',
        tournamentName: 'FC ARENA League',
        tournamentCode: '',
        roundName: 'MD 9',
        confirmedAt: new Date('2026-12-22T00:00:00.000Z'),
        homeScore: 4,
        awayScore: 1,
        aIsHome: true,
      },
      {
        matchId: 'm-11',
        tournamentName: 'FC ARENA League',
        tournamentCode: '',
        roundName: 'MD 12',
        confirmedAt: new Date('2026-12-25T00:00:00.000Z'),
        homeScore: 2,
        awayScore: 2,
        aIsHome: false,
      },
    ]);

    const service = new PublicGrowthService({
      player: { findFirst: playerFindFirst },
      $queryRaw: queryRaw,
    } as never);

    const res = await service.getHeadToHead('FCA-A', 'FCA-B');
    const h2hSql = queryRaw.mock.calls[0][0].strings.join(' ');
    expect(h2hSql).toContain("t.visibility IN ('PUBLIC', 'LEAGUE')");
    expect(h2hSql).toContain("WHEN t.visibility = 'PUBLIC' THEN t.name ELSE 'FC ARENA League'");
    expect(h2hSql).toContain('dg.direct_game_count > 0');

    expect(res.data.summary).toEqual({
      totalMatches: 2,
      playerAWins: 1,
      playerBWins: 0,
      draws: 1,
      playerAGoals: 6,
      playerBGoals: 3,
    });
    expect(res.data.recentMeetings[0]).toMatchObject({
      tournamentName: 'FC ARENA League',
      tournamentCode: '',
      scoreA: 4,
      scoreB: 1,
      winnerCode: 'FCA-A',
    });
  });
});
