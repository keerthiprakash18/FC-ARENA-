import { describe, expect, it, vi } from 'vitest';
import { AiService } from './ai.service.js';

const context = {
  player: { name: 'Player', playerCode: 'FCA-1', verified: true },
  leagues: [{ id: 'league-1', name: 'Arena League', membershipType: 'PRIMARY' }],
  tournaments: [],
  recentStatistics: [],
  upcomingFixtures: [{
    id: 'fix-1', fixtureCode: 'FCA-F-1', tournamentId: 't-1',
    tournament: 'UCL', roundName: 'Group A', matchday: 1,
    scheduledAt: '2026-11-12T00:00:00.000Z', status: 'SCHEDULED',
    home: 'India', away: 'Japan', matchId: null, matchStatus: null,
  }],
};
const answer = (message: string) =>
  (new AiService({} as never) as unknown as {
    localAnswer: (text: string, data: typeof context) => string;
  }).localAnswer(message, context);

describe('FC ARENA local fallback', () => {
  it('uses authenticated next fixture context, explicitly in IST', () => {
    const reply = answer('When is my next match?');
    expect(reply).toContain('Your next recorded fixture');
    expect(reply).toContain('India vs Japan');
    expect(reply).toContain('(IST)');
  });
  it('describes the player’s recorded league membership', () => {
    expect(answer('What is my league?')).toContain('Arena League (PRIMARY)');
  });

  it('orders upcoming fixtures by schedule, resolves SOLO names, and excludes CANCELLED stats', async () => {
    const fixtures = vi.fn().mockResolvedValue([
      {
        id: 'fx-1',
        fixtureCode: 'F1',
        roundName: 'Matchday 1',
        matchday: 1,
        scheduledAt: null,
        status: 'SCHEDULED',
        tournament: { id: 't1', name: 'Solo Cup' },
        homeRegistration: { entryName: null, members: [{ user: { fullName: 'Alice', player: { identity: { inGameName: 'AliceFC' } } } }] },
        awayRegistration: { entryName: null, members: [{ user: { fullName: 'Bob', player: null } }] },
        match: null,
      },
    ]);
    const stats = vi.fn().mockResolvedValue([]);
    const service = new AiService({
      user: { findUnique: vi.fn().mockResolvedValue(null) },
      leagueMember: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { findMany: vi.fn().mockResolvedValue([]) },
      playerTournamentStatistic: { findMany: stats },
      fixture: { findMany: fixtures },
    } as never);

    const built = await (service as unknown as {
      buildContext: (userId: string) => Promise<{ upcomingFixtures: Array<{ home: string; away: string }> }>;
    }).buildContext('user-1');
    expect(fixtures).toHaveBeenCalledWith(expect.objectContaining({
      orderBy: [
        { scheduledAt: { sort: 'asc', nulls: 'last' } },
        { sequence: 'asc' },
        { id: 'asc' },
      ],
      take: 5,
    }));
    expect(stats).toHaveBeenCalledWith(expect.objectContaining({
      where: { userId: 'user-1', tournament: { status: { not: 'CANCELLED' } } },
    }));
    expect(built.upcomingFixtures[0]).toMatchObject({ home: 'AliceFC', away: 'Bob' });
  });
});
