import { describe, it, expect, vi } from 'vitest';
import { RankingsService } from './rankings.service.js';
function setup(previous: Record<string, number> | null) {
  const statistic = (id: string, wins: number) => ({
    userId: id,
    tournamentId: 'cup',
    user: { id, fullName: id, player: null },
    matches: 3,
    wins,
    draws: 0,
    losses: 3 - wins,
    goalsFor: 5,
    goalsAgainst: 2,
    goalDifference: 3,
    form: 'WLW',
    updatedAt: new Date(),
  });
  const prisma: any = {
    leagueMember: { findUnique: vi.fn().mockResolvedValue({}) },
    league: {
      findUnique: vi
        .fn()
        .mockResolvedValue({
          id: 'league',
          name: 'League',
          code: 'CODE',
          members: [{ userId: 'one' }, { userId: 'two' }],
        }),
    },
    playerTournamentStatistic: {
      findMany: vi
        .fn()
        .mockResolvedValue([statistic('one', 3), statistic('two', 1)]),
    },
    tournament: { count: vi.fn().mockResolvedValue(1) },
    tournamentRegistrationMember: { findMany: vi.fn().mockResolvedValue([]) },
    match: { count: vi.fn().mockResolvedValue(3) },
    fixture: { findMany: vi.fn().mockResolvedValue([]) },
    rankingSnapshot: {
      findUnique: vi.fn().mockResolvedValue(null),
      upsert: vi.fn().mockResolvedValue({}),
      findFirst: vi
        .fn()
        .mockResolvedValue(
          previous
            ? {
                positions: previous,
                capturedAt: new Date('2026-09-01T12:00:00Z'),
              }
            : null,
        ),
    },
  };
  return { prisma, statistic, service: new RankingsService(prisma) };
}
describe('Persisted rank comparison', () => {
  it('coalesces concurrent authorized readers while preserving each own rank and fresh later reads', async () => {
    const {service,prisma}=setup(null);
    const [one,two]=await Promise.all([service.getLeagueRankings('one','league'),service.getLeagueRankings('two','league')]);
    expect(one.data.myPosition).toBe(1);expect(two.data.myPosition).toBe(2);
    expect(prisma.leagueMember.findUnique).toHaveBeenCalledTimes(2);
    expect(prisma.playerTournamentStatistic.findMany).toHaveBeenCalledTimes(1);
    await service.getLeagueRankings('one','league');
    expect(prisma.playerTournamentStatistic.findMany).toHaveBeenCalledTimes(2);
  });
  it('does not contend on an already recorded immutable daily snapshot', async () => {
    const {service,prisma}=setup(null);
    prisma.rankingSnapshot.findUnique.mockResolvedValue({id:'observed'});
    await service.getLeagueRankings('one','league');
    expect(prisma.rankingSnapshot.upsert).not.toHaveBeenCalled();
  });
  it('leaves players without a verified match out of ranks and saved snapshots', async () => {
    const { service, prisma, statistic } = setup(null);
    prisma.playerTournamentStatistic.findMany.mockResolvedValue([
      statistic('one', 1),
      { ...statistic('two', 0), matches: 0, losses: 0 },
    ]);
    const response = await service.getLeagueRankings('two', 'league');
    expect(response.data.myPosition).toBeNull();
    expect(response.data.summary.rankedPlayers).toBe(1);
    expect(response.data.rankings.map(row => row.userId)).toEqual(['one']);
    expect(prisma.rankingSnapshot.upsert.mock.calls[0][0].create.positions).toEqual({ one: 1 });
  });
  it('labels players with their tournament entry without changing their score or league rank', async () => {
    const { service, prisma } = setup(null);
    prisma.tournamentRegistrationMember.findMany.mockResolvedValue([
      { userId: 'one', registrationId: 'south-korea', registration: { entryName: 'South Korea', tournamentId: 'cup', tournament: { name: 'International friendlies' } } },
      { userId: 'one', registrationId: 'future-entry', registration: { entryName: 'Future team', tournamentId: 'future-cup', tournament: { name: 'Not played yet' } } },
    ]);
    const response = await service.getLeagueRankings('one', 'league', 'SOLO');
    expect(response.data.rankings[0]).toMatchObject({ userId: 'one', performancePoints: 9, position: 1,
      entries: [{ registrationId: 'south-korea', tournamentId: 'cup', entryName: 'South Korea', tournamentName: 'International friendlies' }],
    });
    expect(response.data.rankings[0].entries).toHaveLength(1);
    expect(prisma.tournamentRegistrationMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { tournament: { leagueId: 'league', status: { not: 'CANCELLED' }, mode: 'SOLO' }, registration: { status: 'APPROVED' } },
    }));
  });
  it('keeps players beyond rank 100 visible and returns their own rank', async () => {
    const { service, prisma, statistic } = setup(null);
    const rows = Array.from({ length: 105 }, (_, i) => statistic(`player-${String(i).padStart(3, '0')}`, 1));
    prisma.playerTournamentStatistic.findMany.mockResolvedValue(rows);
    prisma.league.findUnique.mockResolvedValue({ id: 'league', name: 'League', members: rows.map(row => ({ userId: row.userId })) });
    const response = await service.getLeagueRankings('player-104', 'league');
    expect(response.data.rankings).toHaveLength(105);
    expect(response.data.myPosition).toBe(105);
    expect(response.data.summary.rankedPlayers).toBe(105);
  });
  it('does not invent movement before a previous-day snapshot exists', async () => {
    const { service, prisma } = setup(null);
    const result = await service.getLeagueRankings('one', 'league');
    expect(result.data.rankings[0].rankChange).toBeNull();
    expect(prisma.rankingSnapshot.upsert.mock.calls[0][0].update).toEqual({});
  });
  it('compares by stable account ID within the selected competition mode', async () => {
    const { service, prisma } = setup({ one: 2, two: 1 });
    const result = await service.getLeagueRankings('one', 'league', 'solo');
    expect(result.data.rankings.map((r) => r.rankChange)).toEqual([1, -1]);
    expect(prisma.rankingSnapshot.findFirst.mock.calls[0][0].where.scope).toBe(
      'SOLO',
    );
  });
  it('requires league membership before reading or writing snapshots', async () => {
    const { service, prisma } = setup(null);
    prisma.leagueMember.findUnique.mockResolvedValue(null);
    await expect(
      service.getLeagueRankings('outsider', 'league'),
    ).rejects.toThrow();
    expect(prisma.rankingSnapshot.upsert).not.toHaveBeenCalled();
  });
});

describe('read-only personal rank history', () => {
  it('returns observed days only and hides other users and full snapshot JSON', async () => {
    const { service, prisma } = setup(null);
    prisma.rankingSnapshot.findMany = vi.fn().mockResolvedValue([
      {
        day: new Date('2026-11-10T00:00:00Z'),
        capturedAt: new Date('2026-11-10T12:00:00Z'),
        positions: { one: 2, two: 1 },
      },
      {
        day: new Date('2026-11-11T00:00:00Z'),
        capturedAt: new Date('2026-11-11T12:00:00Z'),
        positions: { two: 1 },
      },
    ]);
    const result = await service.getMyLeagueRankHistory('one', 'league', 'solo');
    expect(result.data.scope).toBe('SOLO');
    expect(result.data.history.map((p) => p.position)).toEqual([2, null]);
    expect(JSON.stringify(result.data)).not.toContain('"two"');
    expect(prisma.rankingSnapshot.findMany.mock.calls[0][0]).toMatchObject({
      where: { leagueId: 'league', scope: 'SOLO' },
      take: 90,
      orderBy: { day: 'asc' },
    });
    expect(prisma.rankingSnapshot.upsert).not.toHaveBeenCalled();
  });

  it('blocks non-members before requesting private snapshots', async () => {
    const { service, prisma } = setup(null);
    prisma.rankingSnapshot.findMany = vi.fn();
    prisma.leagueMember.findUnique.mockResolvedValue(null);
    await expect(service.getMyLeagueRankHistory('outsider', 'league')).rejects.toThrow();
    expect(prisma.rankingSnapshot.findMany).not.toHaveBeenCalled();
  });

  it('does not invent prior history from an empty snapshot set', async () => {
    const { service, prisma } = setup(null);
    prisma.rankingSnapshot.findMany = vi.fn().mockResolvedValue([]);
    const result = await service.getMyLeagueRankHistory('one', 'league');
    expect(result.data.history).toEqual([]);
    expect(result.data.source).toBe('OBSERVED_DAILY_SNAPSHOTS');
  });
});

describe('stable league ties', () => {
  it('sorts identical names and scores using immutable player IDs', async () => {
    const { service, prisma } = setup(null);
    const sameStats = (id: string) => ({
      userId: id,
      user: { id, fullName: 'Same Name', player: null },
      matches: 1, wins: 1, draws: 0, losses: 0,
      goalsFor: 1, goalsAgainst: 0, goalDifference: 1,
      form: 'W', updatedAt: new Date('2026-11-12T00:00:00Z'),
    });
    prisma.playerTournamentStatistic.findMany.mockResolvedValue([
      sameStats('two'), sameStats('one'),
    ]);
    const result = await service.getLeagueRankings('one', 'league');
    expect(result.data.rankings.map(row => row.userId)).toEqual(['one', 'two']);
  });

  it('attaches compact prestige onto ranked player rows using batched queries', async () => {
    const { service, prisma } = setup(null);
    prisma.ballonSeason = {
      groupBy: vi.fn().mockResolvedValue([{ finalWinnerUserId: 'one', _count: { _all: 1 } }]),
    };
    prisma.ballonFinalRanking = { groupBy: vi.fn().mockResolvedValue([]) };
    prisma.achievement = { groupBy: vi.fn().mockResolvedValue([]) };
    const result = await service.getLeagueRankings('one', 'league');
    expect(result.data.rankings[0]).toMatchObject({
      userId: 'one',
      prestige: { tier: 'LEGEND', badges: [expect.objectContaining({ id: 'BALLON_WINNER' })] },
    });
    expect(result.data.rankings[1].prestige).toBeNull();
    expect(prisma.ballonSeason.groupBy).toHaveBeenCalledTimes(1);
  });
});
