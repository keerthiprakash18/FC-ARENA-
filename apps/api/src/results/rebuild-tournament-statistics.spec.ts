import { describe, expect, it, vi } from 'vitest';
import { rebuildTournamentStatisticsInTransaction } from './rebuild-tournament-statistics.js';

function makeTx(options: {
  tournament?: Record<string, unknown> | null;
  registrations?: Array<{ id: string; groupId: string | null }>;
  matches?: Array<Record<string, unknown>>;
  adjustments?: Array<Record<string, unknown>>;
}) {
  const standingCreateMany = vi.fn().mockResolvedValue({ count: 0 });
  const standingDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const playerCreateMany = vi.fn().mockResolvedValue({ count: 0 });
  const playerDeleteMany = vi.fn().mockResolvedValue({ count: 0 });
  const tx = {
    tournament: {
      findUnique: vi.fn().mockResolvedValue(
        options.tournament === undefined
          ? {
              format: 'ROUND_ROBIN',
              duoAggregateEnabled: false,
              competitionFormat: 'STANDARD',
              legType: 'SINGLE',
              _count: { groups: 0 },
            }
          : options.tournament,
      ),
    },
    tournamentRegistration: {
      findMany: vi.fn().mockResolvedValue(options.registrations ?? []),
    },
    match: {
      findMany: vi.fn().mockResolvedValue(options.matches ?? []),
    },
    tournamentStandingAdjustment: {
      findMany: vi.fn().mockResolvedValue(options.adjustments ?? []),
    },
    tournamentStanding: {
      deleteMany: standingDeleteMany,
      createMany: standingCreateMany,
    },
    playerTournamentStatistic: {
      deleteMany: playerDeleteMany,
      createMany: playerCreateMany,
    },
  };
  return { tx, standingDeleteMany, standingCreateMany, playerDeleteMany, playerCreateMany };
}

function makeMatch(
  index: number,
  homeId: string,
  awayId: string,
  homeScore: number,
  awayScore: number,
  homeMembers: string[],
  awayMembers: string[],
  idOverride?: string,
) {
  const matchId = idOverride ?? `m-${index}`;
  const subId = `s-${index}`;
  return {
    id: matchId,
    status: 'COMPLETED',
    confirmedResultSubmissionId: subId,
    updatedAt: new Date(1700000000000 + index * 1000),
    confirmedResult: {
      id: subId,
      status: 'CONFIRMED',
      homeScore,
      awayScore,
      duoGames: null,
      statEvents: [],
    },
    fixture: {
      id: `f-${index}`,
      groupId: null,
      phase: 'STAGE',
      sequence: index,
      roundNumber: 1,
      matchday: index,
      homeRegistrationId: homeId,
      awayRegistrationId: awayId,
      status: 'COMPLETED',
      homeRegistration: { id: homeId, members: homeMembers.map((userId) => ({ userId })) },
      awayRegistration: { id: awayId, members: awayMembers.map((userId) => ({ userId })) },
    },
  };
}

describe('rebuildTournamentStatisticsInTransaction', () => {
  it('computes identical team standings and personal player stats in O(1) batch writes for a large 77-match team league', async () => {
    const teamIds = Array.from({ length: 12 }, (_, i) => `team-${i}`);
    const registrations = teamIds.map((id) => ({ id, groupId: null }));
    const playersByTeam = new Map(
      teamIds.map((id, i) => [id, [`p-${i}-0`, `p-${i}-1`, `p-${i}-2`, `p-${i}-3`]]),
    );

    const matches = [];
    let seq = 1;
    // Generate home leg (66 matches) + first 11 away-leg matches = 77 total.
    for (let i = 0; i < teamIds.length && matches.length < 77; i++) {
      for (let j = i + 1; j < teamIds.length && matches.length < 77; j++) {
        matches.push(
          makeMatch(
            seq,
            teamIds[i],
            teamIds[j],
            (seq % 5) + 1,
            seq % 4,
            playersByTeam.get(teamIds[i])!,
            playersByTeam.get(teamIds[j])!,
          ),
        );
        seq += 1;
      }
    }
    for (let i = 0; i < teamIds.length && matches.length < 77; i++) {
      for (let j = i + 1; j < teamIds.length && matches.length < 77; j++) {
        matches.push({
          ...makeMatch(
            seq,
            teamIds[j],
            teamIds[i],
            (seq % 5) + 1,
            seq % 4,
            playersByTeam.get(teamIds[j])!,
            playersByTeam.get(teamIds[i])!,
          ),
          fixture: {
            ...makeMatch(
              seq,
              teamIds[j],
              teamIds[i],
              (seq % 5) + 1,
              seq % 4,
              playersByTeam.get(teamIds[j])!,
              playersByTeam.get(teamIds[i])!,
            ).fixture,
            roundNumber: 2,
          },
        });
        seq += 1;
      }
    }
    expect(matches).toHaveLength(77);

    const { tx, standingDeleteMany, standingCreateMany, playerDeleteMany, playerCreateMany } = makeTx({
      tournament: {
        format: 'ROUND_ROBIN',
        duoAggregateEnabled: false,
        competitionFormat: 'STANDARD',
        legType: 'HOME_AWAY',
        _count: { groups: 0 },
      },
      registrations,
      matches,
    });

    const count = await rebuildTournamentStatisticsInTransaction(tx, 't-ulc');
    expect(count).toBe(77);
    expect(standingDeleteMany).toHaveBeenCalledTimes(1);
    expect(playerDeleteMany).toHaveBeenCalledTimes(1);
    // Previously 77 * (2*2 + 8*2) = ~1,540 queries; now strictly 2 createMany calls.
    expect(standingCreateMany).toHaveBeenCalledTimes(1);
    expect(playerCreateMany).toHaveBeenCalledTimes(1);

    const standingRows = standingCreateMany.mock.calls[0][0].data;
    const playerRows = playerCreateMany.mock.calls[0][0].data;
    expect(standingRows).toHaveLength(12);
    expect(playerRows).toHaveLength(48);
    expect(standingRows.reduce((sum: number, r: { played: number }) => sum + r.played, 0)).toBe(154);
    for (const row of standingRows) {
      expect(row.form.length).toBeLessThanOrEqual(5);
      expect(row.goalDifference).toBe(row.goalsFor - row.goalsAgainst);
      expect(row.points).toBe(row.wins * 3 + row.draws);
    }
    for (const row of playerRows) {
      expect(row.form.length).toBeLessThanOrEqual(5);
      expect(row.goalDifference).toBe(row.goalsFor - row.goalsAgainst);
    }
  });

  it('applies match-linked goal penalties to team standings only without mutating personal player stats', async () => {
    const registrations = [
      { id: 'juv', groupId: null },
      { id: 'acm', groupId: null },
    ];
    const matches = [makeMatch(1, 'juv', 'acm', 5, 2, ['u-juv'], ['u-acm'], 'match-1067')];
    const adjustments = [
      // +4 GA against Juventus turns official score from 5-2 into 5-6 (ACM win!)
      {
        registrationId: 'juv',
        matchId: 'match-1067',
        pointsDelta: 0,
        goalsForDelta: 0,
        goalsAgainstDelta: 4,
      },
    ];
    const { tx, standingCreateMany, playerCreateMany } = makeTx({
      registrations,
      matches,
      adjustments,
    });

    await rebuildTournamentStatisticsInTransaction(tx, 't-1');
    const standings = new Map<string, any>(
      standingCreateMany.mock.calls[0][0].data.map((r: any) => [r.registrationId, r]),
    );
    const players = new Map<string, any>(
      playerCreateMany.mock.calls[0][0].data.map((r: any) => [r.userId, r]),
    );

    expect(standings.get('juv')).toMatchObject({ played: 1, wins: 0, losses: 1, goalsFor: 5, goalsAgainst: 6, points: 0, form: 'L' });
    expect(standings.get('acm')).toMatchObject({ played: 1, wins: 1, losses: 0, goalsFor: 6, goalsAgainst: 5, points: 3, form: 'W' });
    // Personal player stats stay based on the raw on-pitch 5-2 scoreline
    expect(players.get('u-juv')).toMatchObject({ matches: 1, wins: 1, losses: 0, goalsFor: 5, goalsAgainst: 2, form: 'W' });
    expect(players.get('u-acm')).toMatchObject({ matches: 1, wins: 0, losses: 1, goalsFor: 2, goalsAgainst: 5, form: 'L' });
  });

  it('creates a zero-played standing row for table-level adjustments on teams with no confirmed matches', async () => {
    const { tx, standingCreateMany, playerCreateMany } = makeTx({
      registrations: [{ id: 'team-x', groupId: null }],
      matches: [],
      adjustments: [
        { registrationId: 'team-x', matchId: null, pointsDelta: -3, goalsForDelta: 0, goalsAgainstDelta: 2 },
      ],
    });

    const count = await rebuildTournamentStatisticsInTransaction(tx, 't-1');
    expect(count).toBe(0);
    expect(standingCreateMany).toHaveBeenCalledWith({
      data: [
        {
          tournamentId: 't-1',
          registrationId: 'team-x',
          played: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          goalsFor: 0,
          goalsAgainst: 2,
          goalDifference: -2,
          points: -3,
          form: '',
        },
      ],
    });
    expect(playerCreateMany).not.toHaveBeenCalled();
  });

  it('skips createMany calls when a tournament has no confirmed matches or adjustments', async () => {
    const { tx, standingDeleteMany, standingCreateMany, playerDeleteMany, playerCreateMany } = makeTx({});
    const count = await rebuildTournamentStatisticsInTransaction(tx, 't-empty');
    expect(count).toBe(0);
    expect(standingDeleteMany).toHaveBeenCalledTimes(1);
    expect(playerDeleteMany).toHaveBeenCalledTimes(1);
    expect(standingCreateMany).not.toHaveBeenCalled();
    expect(playerCreateMany).not.toHaveBeenCalled();
  });
});
