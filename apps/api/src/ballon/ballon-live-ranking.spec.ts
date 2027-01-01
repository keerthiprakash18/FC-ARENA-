import { describe, expect, it, vi } from 'vitest';
import { BallonService } from './ballon.service.js';

function fixture(sequence: number, homeScore: number, awayScore: number) {
  const member = (id: string) => ({ userId: id, user: { id, fullName: id, player: null } });
  return {
    id: `match-${sequence}`, tournamentId: 'cup', status: 'COMPLETED',
    confirmedResultSubmissionId: `result-${sequence}`,
    confirmedResult: { id: `result-${sequence}`, status: 'CONFIRMED', homeScore, awayScore,
      reviewedAt: new Date(`2026-10-${String(sequence + 1).padStart(2, '0')}T12:00:00Z`) },
    fixture: { id: `fixture-${sequence}`, sequence, matchday: sequence, roundNumber: sequence,
      phase: 'LEAGUE', status: 'COMPLETED', homeRegistrationId: 'home', awayRegistrationId: 'away',
      homeRegistration: { members: [member('home-player')] }, awayRegistration: { members: [member('away-player')] } },
  };
}
function setup() {
  const season = { id: 'season', status: 'LIVE', startAt: new Date('2026-10-01'), endAt: new Date('2026-10-31'),
    minimumMatches: 1, maximumMatches: 2, rankingLimit: 20, eligibleLeagueIds: ['league'], eligibleTournamentIds: [],
    tournamentRequirements: { SOLO: 0, DUO: 0, TEAM: 0 }, scoringConfig: null };
  const matches = [fixture(1, 9, 0), fixture(2, 0, 1)];
  const prisma = {
    user: { findUnique: vi.fn().mockResolvedValue({ status: 'ACTIVE' }), findMany: vi.fn().mockResolvedValue([]) },
    ballonSeason: { findUnique: vi.fn().mockImplementation(async () => season) },
    tournament: { findMany: vi.fn().mockResolvedValue([{ id: 'cup', mode: 'SOLO', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' }]) },
    match: { findMany: vi.fn().mockImplementation(async () => matches) },
    achievement: { findMany: vi.fn().mockResolvedValue([]) },
    tournamentRegistrationMember: { findMany: vi.fn().mockResolvedValue([]) },
    seasonalAward: { findMany: vi.fn().mockResolvedValue([]) },
    ballonRankingSnapshot: {
      upsert: vi.fn().mockResolvedValue({}),
      findUnique: vi.fn().mockResolvedValue(null),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    ballonFinalRanking: { findMany: vi.fn().mockResolvedValue([]) },
    fantasySquad: { findMany: vi.fn().mockResolvedValue([]) },
  };
  const service = new BallonService(prisma as any);
  const read = async () => (await service.getRankings('viewer', 'season', 'all')).data;
  return { season, matches, prisma, read };
}
describe('Ballon live ranking calculation', () => {
  it('recalculates confirmed results, caps the latest N per player, and applies corrections and reversals', async () => {
    const { matches, read } = setup();
    let data = await read();
    const home = () => data.rows.find((row: any) => row.userId === 'home-player') as any;
    expect(home()).toMatchObject({ matches: 2, wins: 1, goalsFor: 9, goalsAgainst: 1 });
    matches.push(fixture(3, 0, 2));
    data = await read();
    expect(home()).toMatchObject({ matches: 2, wins: 0, losses: 2, goalsFor: 0, goalsAgainst: 3 });
    expect(data.rows[0].userId).toBe('away-player');
    matches[2].confirmedResult.homeScore = 4;
    matches[2].confirmedResult.awayScore = 0;
    data = await read();
    expect(home()).toMatchObject({ matches: 2, wins: 1, goalsFor: 4, goalsAgainst: 1 });
    matches[2].confirmedResult.status = 'REJECTED';
    data = await read();
    expect(home()).toMatchObject({ matches: 2, wins: 1, goalsFor: 9, goalsAgainst: 1 });
  });
  it('excludes stale pointers, unconfirmed/out-of-window results and duplicate fixtures', async () => {
    const { matches, prisma, read } = setup();
    matches.push(structuredClone(matches[0]));
    const stale = fixture(3, 8, 0); stale.confirmedResultSubmissionId = 'stale'; matches.push(stale);
    const old = fixture(4, 8, 0); old.confirmedResult.reviewedAt = new Date('2026-09-30'); matches.push(old);
    const future = fixture(5, 8, 0); future.confirmedResult.reviewedAt = new Date('2026-11-02'); matches.push(future);
    const pending = fixture(6, 8, 0); pending.confirmedResult.status = 'PENDING'; matches.push(pending);
    const data = await read();
    expect((data.rows.find((row: any) => row.userId === 'home-player') as any)).toMatchObject({ matches: 2, goalsFor: 9 });
    expect(prisma.tournament.findMany.mock.calls[0][0].where.leagueId).toEqual({ in: ['league'] });
    expect(prisma.tournament.findMany.mock.calls[0][0].where.OR).toBeUndefined();
  });
  it('keeps insufficient-match players visible and honors custom caps and locked season snapshots', async () => {
    const { season, matches, prisma, read } = setup();
    season.minimumMatches = 3; season.maximumMatches = 3;
    expect((await read()).rows.every((row: any) => !row.eligible)).toBe(true);
    matches.push(fixture(3, 3, 1));
    expect((await read()).rows.every((row: any) => row.eligible && row.matches === 3)).toBe(true);
    season.status = 'LOCKED';
    prisma.match.findMany.mockClear();
    expect((await read()).locked).toBe(true);
    expect(prisma.match.findMany).not.toHaveBeenCalled();
  });
  it('keeps one-match players unranked in a tournament view and never writes a season snapshot', async () => {
    const { season, matches, prisma } = setup();
    season.maximumMatches = 5;
    const readTournament = async () =>
      (await new BallonService(prisma as any).getRankings('viewer', 'season', 'all', 'cup')).data;
    const originalCount = prisma.ballonRankingSnapshot.upsert.mock.calls.length;
    let response = await readTournament();
    expect(response.tournamentView).toBe(true);
    expect(response.tournaments).toEqual([{ id: 'cup', name: undefined, mode: 'SOLO' }]);
    expect(response.rows.every((row: any) => !row.eligible && row.position === 0)).toBe(true);
    expect(response.rows[0].eligibilityReasons).toContain('2/3 matches');
    expect(prisma.ballonRankingSnapshot.upsert.mock.calls.length).toBe(originalCount);
    matches.push(fixture(3, 3, 0));
    response = await readTournament();
    expect(response.rows.every((row: any) => row.eligible && row.position > 0)).toBe(true);
    expect(prisma.ballonRankingSnapshot.upsert.mock.calls.length).toBe(originalCount);
  });

  it('rejects out-of-season tournament filters instead of leaking cross-league results', async () => {
    const { prisma } = setup();
    const service = new BallonService(prisma as any);
    await expect(service.getRankings('viewer', 'season', 'all', 'outside-cup'))
      .rejects.toMatchObject({ status: 404 });
    expect(prisma.match.findMany).not.toHaveBeenCalled();
  });

  it('does not let a one-match scoring outlier change the qualified leaders ratings', async () => {
    const { season, matches, read } = setup();
    season.minimumMatches = 3;
    season.maximumMatches = 5;
    matches.push(fixture(3, 2, 2));
    const before = await read();
    const byId = (rows: any[]) => new Map(rows.map((row) => [row.userId, row.rating]));
    const firstRatings = byId(before.rows);
    const newcomerMatch = fixture(4, 99, 0);
    newcomerMatch.fixture.homeRegistration.members[0].userId = 'newcomer';
    newcomerMatch.fixture.awayRegistration.members[0].userId = 'other-newcomer';
    matches.push(newcomerMatch);
    const after = await read();
    const nextRatings = byId(after.rows);
    expect(nextRatings.get('home-player')).toEqual(firstRatings.get('home-player'));
    expect(nextRatings.get('away-player')).toEqual(firstRatings.get('away-player'));
    expect(after.rows.filter((row: any) => !row.eligible)).toHaveLength(2);
    expect(after.rows.filter((row: any) => !row.eligible).every((row: any) => row.position === 0)).toBe(true);
  });

  it('credits verified Duo player goals and individual match outcomes separately from team ties', async () => {
    const { season, matches, prisma, read } = setup();
    season.minimumMatches = 3;
    season.maximumMatches = 5;
    prisma.tournament.findMany.mockResolvedValue([{
      id: 'cup',
      mode: 'DUO',
      duoAggregateEnabled: true,
      duoGamesPerFixture: 2,
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
    }]);
    const member = (id: string) => ({ userId: id, user: { id, fullName: id, player: null } });
    const duoFixture = (sequence: number, homeA: number, awayX: number, homeB: number, awayY: number) => {
      const match = fixture(sequence, homeA + homeB, awayX + awayY);
      match.fixture.homeRegistration.members.push(member('home-B'));
      match.fixture.awayRegistration.members.push(member('away-Y'));
      Object.assign(match.confirmedResult, {
        duoGames: [
          { homePlayerId: 'home-player', awayPlayerId: 'away-player', homeGoals: homeA, awayGoals: awayX },
          { homePlayerId: 'home-B', awayPlayerId: 'away-Y', homeGoals: homeB, awayGoals: awayY },
        ],
      });
      return match;
    };
    matches.splice(0, matches.length,
      duoFixture(1, 1, 0, 4, 2),
      duoFixture(2, 2, 1, 0, 3),
      duoFixture(3, 3, 0, 1, 1),
    );
    const response = await read();
    const byId = (id: string) => response.rows.find((row: any) => row.userId === id);
    expect(byId('home-player')).toMatchObject({
      eligible: true, matches: 3, wins: 3, draws: 0, losses: 0,
      goalsFor: 6, goalsAgainst: 1, cleanSheets: 2,
    });
    expect(byId('home-B')).toMatchObject({
      eligible: true, matches: 3, wins: 1, draws: 1, losses: 1,
      goalsFor: 5, goalsAgainst: 6, cleanSheets: 0,
    });
    expect(byId('away-player')).toMatchObject({
      matches: 3, wins: 0, draws: 0, losses: 3, goalsFor: 1, goalsAgainst: 6,
    });
    expect(byId('away-Y')).toMatchObject({
      matches: 3, wins: 1, draws: 1, losses: 1, goalsFor: 6, goalsAgainst: 5,
    });
  });

  it('counts four cross-play games as one Duo fixture with player-specific totals and outcomes', async () => {
    const { matches, prisma, read } = setup();
    prisma.tournament.findMany.mockResolvedValue([{
      id: 'cup',
      mode: 'DUO',
      duoAggregateEnabled: true,
      duoGamesPerFixture: 4,
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
    }]);
    const member = (id: string) => ({ userId: id, user: { id, fullName: id, player: null } });
    const match = fixture(1, 6, 2);
    match.fixture.homeRegistration.members.push(member('home-B'));
    match.fixture.awayRegistration.members.push(member('away-Y'));
    Object.assign(match.confirmedResult, {
      duoGames: [
        { homePlayerId: 'home-player', awayPlayerId: 'away-player', homeGoals: 1, awayGoals: 0 },
        { homePlayerId: 'home-player', awayPlayerId: 'away-Y', homeGoals: 2, awayGoals: 1 },
        { homePlayerId: 'home-B', awayPlayerId: 'away-player', homeGoals: 3, awayGoals: 0 },
        { homePlayerId: 'home-B', awayPlayerId: 'away-Y', homeGoals: 0, awayGoals: 1 },
      ],
    });
    matches.splice(0, matches.length, match);
    const response = await read();
    const byId = (id: string) => response.rows.find((row: any) => row.userId === id);
    expect(byId('home-player')).toMatchObject({ matches: 1, goalsFor: 3, goalsAgainst: 1, wins: 1 });
    expect(byId('home-B')).toMatchObject({ matches: 1, goalsFor: 3, goalsAgainst: 1, wins: 1 });
    expect(byId('away-Y')).toMatchObject({ matches: 1, goalsFor: 2, goalsAgainst: 2, draws: 1, losses: 0 });
  });

  it('does not award invented personal goals from inconsistent stored Duo aggregates', async () => {
    const { matches, prisma, read } = setup();
    prisma.tournament.findMany.mockResolvedValue([{
      id: 'cup',
      mode: 'DUO',
      duoAggregateEnabled: true,
      duoGamesPerFixture: 2,
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
    }]);
    const member = (id: string) => ({ userId: id, user: { id, fullName: id, player: null } });
    const match = fixture(1, 20, 0);
    match.fixture.homeRegistration.members.push(member('home-B'));
    match.fixture.awayRegistration.members.push(member('away-Y'));
    Object.assign(match.confirmedResult, {
      duoGames: [
        { homePlayerId: 'home-player', awayPlayerId: 'away-player', homeGoals: 1, awayGoals: 0 },
        { homePlayerId: 'home-B', awayPlayerId: 'away-Y', homeGoals: 1, awayGoals: 0 },
      ],
    });
    matches.splice(0, matches.length, match);
    expect((await read()).rows).toHaveLength(0);
  });
  it('creates one current-day snapshot when none exists and preserves all historical days', async () => {
    const { season, matches, prisma, read } = setup();
    season.maximumMatches = 3; // All three confirmed games must count to qualify.
    matches.push(fixture(3, 2, 0));
    await read();
    expect(prisma.ballonRankingSnapshot.upsert).toHaveBeenCalledTimes(1);
    const inserted = prisma.ballonRankingSnapshot.upsert.mock.calls[0][0];
    expect(inserted.create.rows).toHaveLength(2);
    expect(inserted.create.day.toISOString().endsWith('T00:00:00.000Z')).toBe(true);
    expect(inserted.update).toEqual({});
    expect(prisma.ballonRankingSnapshot.updateMany).not.toHaveBeenCalled();
  });

  it('refreshes stale live snapshots without writing on frequent ranking polls', async () => {
    const { season, matches, prisma, read } = setup();
    season.maximumMatches = 3; // All three confirmed games must count to qualify.
    matches.push(fixture(3, 2, 0));
    prisma.ballonRankingSnapshot.findUnique.mockResolvedValue({
      capturedAt: new Date(Date.now() - 120_000),
    });
    await read();
    expect(prisma.ballonRankingSnapshot.upsert).not.toHaveBeenCalled();
    expect(prisma.ballonRankingSnapshot.updateMany).toHaveBeenCalledTimes(1);
    const refreshed = prisma.ballonRankingSnapshot.updateMany.mock.calls[0][0];
    expect(refreshed.data.rows).toHaveLength(2);
    expect(refreshed.where.seasonId).toBe('season');
    expect(refreshed.where.day.toISOString().endsWith('T00:00:00.000Z')).toBe(true);
    expect(refreshed.where.capturedAt.lte).toBeInstanceOf(Date);
    prisma.ballonRankingSnapshot.updateMany.mockClear();
    prisma.ballonRankingSnapshot.findUnique.mockResolvedValue({
      capturedAt: new Date(),
    });
    await read();
    expect(prisma.ballonRankingSnapshot.updateMany).not.toHaveBeenCalled();
  });

  it('never updates the daily snapshot after a season is locked', async () => {
    const { season, matches, prisma, read } = setup();
    matches.push(fixture(3, 2, 0));
    season.status = 'LOCKED';
    await read();
    expect(prisma.ballonRankingSnapshot.findUnique).not.toHaveBeenCalled();
    expect(prisma.ballonRankingSnapshot.upsert).not.toHaveBeenCalled();
    expect(prisma.ballonRankingSnapshot.updateMany).not.toHaveBeenCalled();
  });

  it('syncs in-window Fantasy points at 30% weight and keeps 70% on-pitch metrics', async () => {
    const { season, matches, prisma, read } = setup();
    season.minimumMatches = 3;
    season.maximumMatches = 5;
    matches.push(fixture(3, 9, 0));

    prisma.fantasySquad.findMany.mockResolvedValue([
      {
        points: 12000, // 120.00 Fantasy pts
        entry: { managerUserId: 'away-player' },
        round: {
          lockedAt: new Date('2026-10-10T12:00:00Z'),
          lastScoredAt: new Date('2026-10-10T14:00:00Z'),
          deadlineAt: new Date('2026-10-10T11:00:00Z'),
        },
      },
      {
        points: 6000, // 60.00 Fantasy pts
        entry: { managerUserId: 'home-player' },
        round: {
          lockedAt: new Date('2026-10-12T12:00:00Z'),
          lastScoredAt: new Date('2026-10-12T14:00:00Z'),
          deadlineAt: new Date('2026-10-12T11:00:00Z'),
        },
      },
      {
        points: 99900, // Out of season window: must be ignored
        entry: { managerUserId: 'home-player' },
        round: {
          lockedAt: new Date('2026-11-15T12:00:00Z'),
          lastScoredAt: null,
          deadlineAt: new Date('2026-11-15T11:00:00Z'),
        },
      },
    ]);

    const response = await read();
    expect(response.season.scoringConfig).toEqual({
      matchPerformance: 21,
      attack: 14,
      defence: 10.5,
      goalDifference: 10.5,
      bigMatches: 10.5,
      consistency: 3.5,
      fantasy: 30,
    });

    const home = response.rows.find((row: any) => row.userId === 'home-player');
    const away = response.rows.find((row: any) => row.userId === 'away-player');

    expect(away.fantasyPoints).toBe(120);
    expect(home.fantasyPoints).toBe(60);
    expect(away.ratingBreakdown.fantasy).toBe(30);
    expect(home.ratingBreakdown.fantasy).toBe(15);
    expect(home.ratingBreakdown.matchPerformance + home.ratingBreakdown.attack + home.ratingBreakdown.defence + home.ratingBreakdown.goalDifference + home.ratingBreakdown.bigMatches + home.ratingBreakdown.consistency).toBeLessThanOrEqual(70);
  });

  it('does not double-count Fantasy rounds locked before season start even if re-scored inside the Ballon window', async () => {
    const { season, matches, prisma, read } = setup();
    season.minimumMatches = 3;
    season.maximumMatches = 5;
    matches.push(fixture(3, 9, 0));

    prisma.fantasySquad.findMany.mockResolvedValue([
      {
        points: 8000, // 80.00 Fantasy pts
        entry: { managerUserId: 'away-player' },
        round: {
          lockedAt: new Date('2026-09-25T12:00:00Z'), // locked in prior season (before 2026-10-01)
          lastScoredAt: new Date('2026-10-10T12:00:00Z'), // re-scored inside [2026-10-01, 2026-10-31]
          deadlineAt: new Date('2026-09-25T11:00:00Z'),
        },
      },
    ]);

    const response = await read();
    const away = response.rows.find((row: any) => row.userId === 'away-player') as any;
    expect(away.fantasyPoints).toBe(0);
    expect(away.ratingBreakdown.fantasy).toBe(0);
  });

  it('credits replaced players from frozen statEvents and preserves legacy non-aggregate duo matches', async () => {
    const { season, matches, prisma, read } = setup();
    season.minimumMatches = 1;
    season.maximumMatches = 5;
    prisma.tournament.findMany.mockResolvedValue([{
      id: 'cup',
      mode: 'DUO',
      duoAggregateEnabled: true,
      duoGamesPerFixture: 2,
      competitionFormat: 'CUSTOM_MANUAL',
      legType: 'SINGLE_LEG',
    }]);
    prisma.user.findMany.mockResolvedValue([
      { id: 'replaced-home', fullName: 'Replaced Home', player: null },
    ]);
    const legacy = fixture(1, 3, 1);
    Object.assign(legacy.confirmedResult, {
      duoGames: null,
      statEvents: [{
        payload: {
          home: { userIds: ['replaced-home', 'home-player'] },
          away: { userIds: ['away-player'] },
        },
      }],
    });
    matches.splice(0, matches.length, legacy);

    const response = await read();
    const replaced = response.rows.find((row: any) => row.userId === 'replaced-home');
    expect(replaced).toMatchObject({ matches: 1, wins: 1, goalsFor: 3, goalsAgainst: 1, fullName: 'Replaced Home' });
  });

});
