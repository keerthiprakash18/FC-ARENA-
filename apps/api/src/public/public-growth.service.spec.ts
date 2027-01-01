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
    expect(h2hSql).toContain("t.status <> 'CANCELLED'");
    expect(h2hSql).toContain("WHEN t.visibility = 'PUBLIC' THEN t.name ELSE 'FC ARENA League'");
    expect(h2hSql).toContain('dg.direct_game_count > 0');
    expect(h2hSql).not.toContain('LIMIT 50');

    expect(res.data.summary).toEqual({
      totalMatches: 2,
      playerAWins: 1,
      playerBWins: 0,
      draws: 1,
      playerAGoals: 6,
      playerBGoals: 3,
    });
    expect(res.data.insights).toMatchObject({
      winRateA: 50,
      winRateB: 0,
      drawRate: 50,
      avgGoalsA: 3,
      avgGoalsB: 1.5,
      avgTotalGoals: 4.5,
      cleanSheetsA: 0,
      cleanSheetsB: 0,
      leader: 'A',
      form: ['A', 'D'],
      currentStreak: { leader: 'A', count: 1 },
    });
    expect(res.data.tournaments).toEqual([
      {
        tournamentName: 'FC ARENA League',
        tournamentCode: '',
        matches: 2,
        playerAWins: 1,
        playerBWins: 0,
        draws: 1,
        playerAGoals: 6,
        playerBGoals: 3,
      },
    ]);
    expect(res.data.meetings).toHaveLength(2);
    expect(res.data.recentMeetings[0]).toMatchObject({
      tournamentName: 'FC ARENA League',
      tournamentCode: '',
      scoreA: 4,
      scoreB: 1,
      winnerCode: 'FCA-A',
    });
  });

  it('resolves shorthand FCA-0002 codes to canonical FCA-P-000002 and rejects inactive players clearly', async () => {
    const playerFindFirst = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({
        userId: 'user-2',
        playerCode: 'FCA-P-000002',
        profileImageUrl: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        user: { fullName: 'Second', status: 'ACTIVE' },
        identity: { inGameName: 'SecondFC', isVerified: true },
      })
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ id: 'inactive-1' });

    const service = new PublicGrowthService({
      player: { findFirst: playerFindFirst },
      $queryRaw: vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]),
      achievement: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { count: vi.fn().mockResolvedValue(0) },
    } as never);

    const profile = await service.getPlayerProfile('FCA-0002');
    expect(profile.data.player.playerCode).toBe('FCA-P-000002');

    await expect(service.getPlayerProfile('DEL-467832F2C03F')).rejects.toMatchObject({
      response: {
        error: { code: 'PUBLIC_PLAYER_INACTIVE' },
      },
    });
  });

  it('searches active players without exposing emails, phones, or userIds', async () => {
    const findMany = vi.fn().mockResolvedValueOnce([
      {
        playerCode: 'FCA-P-000004',
        profileImageUrl: null,
        user: { fullName: 'Abu' },
        identity: { inGameName: 'Abuu07', isVerified: false },
      },
    ]);
    const service = new PublicGrowthService({ player: { findMany } } as never);

    const shortRes = await service.searchPublicPlayers('a');
    expect(shortRes.data.players).toEqual([]);
    expect(findMany).not.toHaveBeenCalled();

    const res = await service.searchPublicPlayers('FCA-0004', '10');
    expect(res.data.players).toEqual([
      {
        playerCode: 'FCA-P-000004',
        displayName: 'Abuu07',
        profileImageUrl: null,
        isVerified: false,
      },
    ]);
    const searchWhere = findMany.mock.calls[0][0].where;
    expect(JSON.stringify(searchWhere.OR)).not.toContain('fullName');
  });

  it('never returns or queries raw legal user.fullName in public player responses', async () => {
    const findFirst = vi.fn().mockResolvedValue({
      userId: 'user-no-ign',
      playerCode: 'FCA-P-000077',
      profileImageUrl: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      user: { fullName: 'Secret Legal Name', status: 'ACTIVE' },
      identity: null,
    });
    const queryRaw = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new PublicGrowthService({
      player: { findFirst },
      achievement: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { count: vi.fn().mockResolvedValue(0) },
      $queryRaw: queryRaw,
    } as never);

    const profile = await service.getPlayerProfile('FCA-P-000077');
    expect(profile.data.player.displayName).toBe('FCA-P-000077');
    expect(JSON.stringify(profile.data)).not.toContain('Secret Legal Name');
    expect(findFirst.mock.calls[0][0].select.user.select).toEqual({ status: true });
    expect(queryRaw.mock.calls[1][0].strings.join(' ')).not.toContain('opp_user."fullName"');
  });

  it('lists active opponents in getPlayerProfile/opponents while masking inactive DEL players', async () => {
    const playerFindFirst = vi.fn().mockResolvedValue({
      userId: '11111111-1111-1111-1111-111111111111',
      playerCode: 'FCA-P-000001',
      profileImageUrl: null,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      user: { fullName: 'One', status: 'ACTIVE' },
      identity: { inGameName: 'OneFC', isVerified: true },
    });
    const queryRaw = vi.fn().mockResolvedValueOnce([
      {
        playerCode: 'FCA-P-000004',
        displayName: 'Abuu07',
        profileImageUrl: null,
        isVerified: true,
        matches: 4,
        wins: 2,
        draws: 1,
        losses: 1,
        goalsFor: 9,
        goalsAgainst: 6,
        lastPlayedAt: new Date('2026-12-30T10:00:00.000Z'),
      },
    ]);
    const service = new PublicGrowthService({
      player: { findFirst: playerFindFirst },
      $queryRaw: queryRaw,
    } as never);

    const res = await service.listPlayerOpponents('FCA-P-000001');
    const sql = queryRaw.mock.calls[0][0].strings.join(' ');
    expect(sql).toContain("opp_user.status = 'ACTIVE'");
    expect(sql).toContain("NOT ILIKE 'DEL-%'");
    expect(sql).toContain("t.visibility IN ('PUBLIC', 'LEAGUE')");
    expect(res.data.opponents[0]).toMatchObject({
      playerCode: 'FCA-P-000004',
      matches: 4,
      wins: 2,
      draws: 1,
      losses: 1,
    });
  });

  it('masks inactive opponent codes in recentMatches SQL', async () => {
    const queryRaw = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const service = new PublicGrowthService({
      player: {
        findFirst: vi.fn().mockResolvedValue({
          userId: 'user-1',
          playerCode: 'FCA-P-000001',
          profileImageUrl: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          user: { fullName: 'One', status: 'ACTIVE' },
          identity: null,
        }),
      },
      achievement: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { count: vi.fn().mockResolvedValue(0) },
      $queryRaw: queryRaw,
    } as never);

    await service.getPlayerProfile('FCA-P-000001');
    const recentSql = queryRaw.mock.calls[1][0].strings.join(' ');
    expect(recentSql).toContain("WHEN opp_user.status = 'ACTIVE'");
    expect(recentSql).toContain("THEN 'Former Player'");
    expect(recentSql).toContain("NOT ILIKE 'DEL-%'");
  });
});
