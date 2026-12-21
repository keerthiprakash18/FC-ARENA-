import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { officialDuoIndividualAwards } from '../achievements/duo-official-awards.js';
import { rankVerifiedScores } from '../achievements/verified-score-races.js';
import { fixtureAssetPoints, type ScoringFixture } from '../fantasy/fantasy.engine.js';
import {
  aggregateGameCount,
  duoPlayerDelta,
  duoSideGoals,
  parseDuoGames,
  validateDuoAggregate,
} from './duo-aggregate.js';
import {
  assertSavedDuoGamesMatch,
  duoFixturePlan,
  duoReplacementAliases,
  readDuoProgress,
  saveDuoGameProgress,
  type DuoAliases,
} from './duo-progress.js';

const team3Tournament = {
  mode: 'TEAM',
  duoAggregateEnabled: true,
  duoGamesPerFixture: 3,
  teamSize: 3,
};

const team4Tournament = {
  mode: 'TEAM',
  duoAggregateEnabled: true,
  duoGamesPerFixture: 4,
  teamSize: 4,
};

const legacyTeamTournament = {
  mode: 'TEAM',
  duoAggregateEnabled: false,
  duoGamesPerFixture: 2,
  teamSize: 3,
};

const home3 = [
  { userId: 'h1', displayName: 'Home One' },
  { userId: 'h2', displayName: 'Home Two' },
  { userId: 'h3', displayName: 'Home Three' },
];

const away3 = [
  { userId: 'a1', displayName: 'Away One' },
  { userId: 'a2', displayName: 'Away Two' },
  { userId: 'a3', displayName: 'Away Three' },
];

const emptyAliases: DuoAliases = { home: new Map(), away: new Map() };

describe('TEAM aggregate parity with DUO individual game logic', () => {
  it('computes aggregateGameCount for 3v3 and 4v4 TEAM and DUO fixtures', () => {
    expect(aggregateGameCount(team3Tournament)).toBe(3);
    expect(aggregateGameCount(team4Tournament)).toBe(4);
    expect(aggregateGameCount({ mode: 'DUO', duoAggregateEnabled: true, duoGamesPerFixture: 4 })).toBe(4);
    expect(aggregateGameCount({ mode: 'DUO', duoAggregateEnabled: true, duoGamesPerFixture: 2 })).toBe(2);
  });

  it('saves 3v3 TEAM individual paired 1v1 games progressively with flexible unplayed opponent selection', () => {
    let progress = readDuoProgress(null);

    // Game 1: h1 chooses a3 instead of default a1
    progress = saveDuoGameProgress(
      team3Tournament,
      home3,
      away3,
      progress,
      { homePlayerId: 'h1', awayPlayerId: 'a3', homeGoals: 3, awayGoals: 1, expectedVersion: 0 },
      emptyAliases,
    );
    expect(progress.revision).toBe(1);
    expect(progress.games).toHaveLength(1);

    // Game 2: duplicate away opponent a3 must be rejected while h2/a1 succeeds
    expect(() =>
      saveDuoGameProgress(
        team3Tournament,
        home3,
        away3,
        progress,
        { homePlayerId: 'h2', awayPlayerId: 'a3', homeGoals: 2, awayGoals: 0, expectedVersion: 0 },
        emptyAliases,
      ),
    ).toThrow(BadRequestException);

    progress = saveDuoGameProgress(
      team3Tournament,
      home3,
      away3,
      progress,
      { homePlayerId: 'h2', awayPlayerId: 'a1', homeGoals: 2, awayGoals: 2, expectedVersion: 0 },
      emptyAliases,
    );
    progress = saveDuoGameProgress(
      team3Tournament,
      home3,
      away3,
      progress,
      { homePlayerId: 'h3', awayPlayerId: 'a2', homeGoals: 4, awayGoals: 0, expectedVersion: 0 },
      emptyAliases,
    );

    expect(progress.revision).toBe(3);
    expect(progress.games).toHaveLength(3);
    expect(duoSideGoals(progress.games, true).get('h1')).toEqual({ scored: 3, conceded: 1 });
    expect(duoSideGoals(progress.games, false).get('a3')).toEqual({ scored: 1, conceded: 3 });

    const validated = validateDuoAggregate(team3Tournament, home3, away3, {
      homeScore: 9,
      awayScore: 3,
      duoGames: progress.games,
    });
    expect(validated).toHaveLength(3);
    assertSavedDuoGamesMatch(progress, validated!);

    // Remaining planner preserves paired order for saved 3v3 games
    const plan = duoFixturePlan(progress, home3, away3, 3, emptyAliases);
    expect(plan.pairings).toHaveLength(3);
    expect(plan.pairings.map(slot => [slot.homePlayerId, slot.awayPlayerId])).toEqual([
      ['h1', 'a3'],
      ['h2', 'a1'],
      ['h3', 'a2'],
    ]);
  });

  it('tracks substituted replacement players cleanly via aliases across saved TEAM games', () => {
    const initialProgress = saveDuoGameProgress(
      team3Tournament,
      home3,
      away3,
      readDuoProgress(null),
      { homePlayerId: 'h1', awayPlayerId: 'a2', homeGoals: 2, awayGoals: 1, expectedVersion: 0 },
      emptyAliases,
    );

    const updatedHome3 = [
      { userId: 'h1-sub', displayName: 'Home Sub' },
      { userId: 'h2', displayName: 'Home Two' },
      { userId: 'h3', displayName: 'Home Three' },
    ];
    const homeAliases = duoReplacementAliases(
      updatedHome3,
      [{ beforeData: { userId: 'h1' }, afterData: { userId: 'h1-sub' } }],
      initialProgress.games.map(g => g.homePlayerId),
    );
    const aliases: DuoAliases = { home: homeAliases, away: new Map() };

    const plan = duoFixturePlan(initialProgress, updatedHome3, away3, 3, aliases);
    // Saved row keeps historical h1 -> a2, while h2 and h3 only get unplayed away slots (a1, a3)
    expect(plan.pairings[0]).toMatchObject({ homePlayerId: 'h1', awayPlayerId: 'a2' });
    expect(plan.pairings[1]?.awayPlayerId).not.toBe('a2');
    expect(plan.pairings[2]?.awayPlayerId).not.toBe('a2');
    expect(new Set(plan.pairings.map(slot => slot.awayPlayerId)).size).toBe(3);
  });

  it('rejects partial/duplicate TEAM submissions, allows >99 team totals up to 396 for TEAM, and leaves legacy TEAM disabled', () => {
    const valid4Games = parseDuoGames([
      { homePlayerId: 'h1', awayPlayerId: 'a1', homeGoals: 40, awayGoals: 1 },
      { homePlayerId: 'h2', awayPlayerId: 'a2', homeGoals: 40, awayGoals: 2 },
      { homePlayerId: 'h3', awayPlayerId: 'a3', homeGoals: 40, awayGoals: 0 },
      { homePlayerId: 'h4', awayPlayerId: 'a4', homeGoals: 10, awayGoals: 0 },
    ])!;
    const home4 = [...home3, { userId: 'h4', displayName: 'Home Four' }];
    const away4 = [...away3, { userId: 'a4', displayName: 'Away Four' }];
    expect(
      validateDuoAggregate(team4Tournament, home4, away4, {
        homeScore: 130,
        awayScore: 3,
        duoGames: valid4Games,
      }),
    ).toHaveLength(4);
    expect([...duoSideGoals(valid4Games, true).values()].reduce((sum, x) => sum + x.scored, 0)).toBe(130);

    // Partial submission rejected
    expect(() =>
      validateDuoAggregate(team3Tournament, home3, away3, {
        homeScore: 80,
        awayScore: 3,
        duoGames: valid4Games.slice(0, 2),
      }),
    ).toThrow(BadRequestException);

    // Duplicate player on same side rejected
    expect(() =>
      validateDuoAggregate(team3Tournament, home3, away3, {
        homeScore: 3,
        awayScore: 0,
        duoGames: [
          { homePlayerId: 'h1', awayPlayerId: 'a1', homeGoals: 1, awayGoals: 0 },
          { homePlayerId: 'h1', awayPlayerId: 'a2', homeGoals: 1, awayGoals: 0 },
          { homePlayerId: 'h3', awayPlayerId: 'a3', homeGoals: 1, awayGoals: 0 },
        ],
      }),
    ).toThrow(BadRequestException);

    // Legacy TEAM keeps duoAggregateEnabled: false -> returns undefined (no duoGames required)
    expect(
      validateDuoAggregate(legacyTeamTournament, home3, away3, {
        homeScore: 3,
        awayScore: 1,
      }),
    ).toBeUndefined();
    expect(() =>
      validateDuoAggregate(legacyTeamTournament, home3, away3, {
        homeScore: 120,
        awayScore: 3,
        duoGames: valid4Games.slice(0, 3),
      }),
    ).toThrow(BadRequestException);

    // Non-TEAM combined > 99 still throws while TEAM succeeds
    expect(() =>
      saveDuoGameProgress(
        { mode: 'DUO', duoAggregateEnabled: true, duoGamesPerFixture: 2 },
        home3.slice(0, 2),
        away3.slice(0, 2),
        readDuoProgress({
          revision: 1,
          games: [{ homePlayerId: 'h1', awayPlayerId: 'a1', homeGoals: 50, awayGoals: 0, version: 1 }],
        }),
        { homePlayerId: 'h2', awayPlayerId: 'a2', homeGoals: 50, awayGoals: 0, expectedVersion: 0 },
        emptyAliases,
      ),
    ).toThrow(/combined score/);
  });

  it('credits individual Golden Boot, Golden Glove, Player of Tournament, and Fantasy points from aggregate TEAM games', () => {
    const fixtureGames1 = [
      { homePlayerId: 'h1', awayPlayerId: 'a1', homeGoals: 4, awayGoals: 0 },
      { homePlayerId: 'h2', awayPlayerId: 'a2', homeGoals: 1, awayGoals: 2 },
      { homePlayerId: 'h3', awayPlayerId: 'a3', homeGoals: 2, awayGoals: 0 },
    ];
    const fixtureGames2 = [
      { homePlayerId: 'h1', awayPlayerId: 'a4', homeGoals: 3, awayGoals: 0 },
      { homePlayerId: 'h2', awayPlayerId: 'a5', homeGoals: 0, awayGoals: 1 },
      { homePlayerId: 'h3', awayPlayerId: 'a6', homeGoals: 1, awayGoals: 0 },
    ];
    const fixtureGames3 = [
      { homePlayerId: 'h1', awayPlayerId: 'a7', homeGoals: 2, awayGoals: 0 },
      { homePlayerId: 'h2', awayPlayerId: 'a8', homeGoals: 1, awayGoals: 1 },
      { homePlayerId: 'h3', awayPlayerId: 'a9', homeGoals: 0, awayGoals: 1 },
    ];

    const makeCompletedFixture = (id: string, seq: number, awayReg: string, games: typeof fixtureGames1) => ({
      id,
      sequence: seq,
      homeRegistrationId: 'reg-home',
      awayRegistrationId: awayReg,
      status: 'COMPLETED',
      match: {
        status: 'COMPLETED',
        confirmedResultSubmissionId: `res-${seq}`,
        confirmedResult: {
          id: `res-${seq}`,
          status: 'CONFIRMED',
          homeScore: games.reduce((sum, g) => sum + g.homeGoals, 0),
          awayScore: games.reduce((sum, g) => sum + g.awayGoals, 0),
          duoGames: games,
        },
      },
    });

    const races = rankVerifiedScores(
      [
        makeCompletedFixture('fix-1', 1, 'reg-away-1', fixtureGames1),
        makeCompletedFixture('fix-2', 2, 'reg-away-2', fixtureGames2),
        makeCompletedFixture('fix-3', 3, 'reg-away-3', fixtureGames3),
      ],
      { competitionFormat: 'LEAGUE_ROUND_ROBIN', legType: 'SINGLE_LEG', duoAggregateEnabled: true },
    );

    expect(races.goldenBoot[0]).toMatchObject({ userId: 'h1', goalsFor: 9, cleanSheets: 3 });
    expect(races.goldenGlove[0]).toMatchObject({ userId: 'h1', cleanSheets: 3 });

    const honours = officialDuoIndividualAwards(
      races.metrics,
      new Set(['h1', 'h2', 'h3', 'a1', 'a2', 'a3', 'a4', 'a5', 'a6', 'a7', 'a8', 'a9']),
    );
    expect(honours.goldenBoot.map(row => row.userId)).toEqual(['h1']);
    expect(honours.goldenGlove.map(row => row.userId)).toEqual(['h1']);
    expect(honours.playerOfTournament?.userId).toBe('h1');

    // Individual player career delta uses the player's own game W/D/L outcome, never the team tie loss
    const winDelta = duoPlayerDelta(
      { wins: 0, draws: 0, losses: 1, goalsFor: 5, goalsAgainst: 6, goalDifference: -1, points: 0, outcome: 'L' },
      4,
      0,
    );
    expect(winDelta).toMatchObject({ wins: 1, draws: 0, losses: 0, goalsFor: 4, goalsAgainst: 0, goalDifference: 4, points: 3, outcome: 'W' });

    const lossDelta = duoPlayerDelta(
      { wins: 1, draws: 0, losses: 0, goalsFor: 7, goalsAgainst: 2, goalDifference: 5, points: 3, outcome: 'W' },
      1,
      2,
    );
    expect(lossDelta).toMatchObject({ wins: 0, draws: 0, losses: 1, goalsFor: 1, goalsAgainst: 2, goalDifference: -1, points: 0, outcome: 'L' });

    // Fantasy normalized fixtureAssetPoints averages the 3 individual games in aggregate TEAM mode
    const scoringFixture: ScoringFixture = {
      id: 'fix-1',
      sequence: 1,
      status: 'COMPLETED',
      homeRegistrationId: 'reg-home',
      awayRegistrationId: 'reg-away-1',
      match: {
        id: 'match-1',
        status: 'COMPLETED',
        confirmedResultSubmissionId: 'res-1',
        disputes: [],
        confirmedResult: {
          id: 'res-1',
          status: 'CONFIRMED',
          homeScore: 7,
          awayScore: 2,
          duoGames: fixtureGames1,
          statEvents: [
            {
              type: 'APPLY',
              payload: {
                home: { registrationId: 'reg-home', userIds: ['h1', 'h2', 'h3'] },
                away: { registrationId: 'reg-away-1', userIds: ['a1', 'a2', 'a3'] },
              },
            },
          ],
        },
      },
    };
    const teamAsset = { id: 'reg-home', registrationId: 'reg-home', name: 'FC Home', memberIds: ['h1', 'h2', 'h3'] };
    const fantasy = fixtureAssetPoints(scoringFixture, teamAsset, 'TEAM');
    expect(fantasy).not.toBeNull();
    expect(fantasy!.explanation).toContain('3 verified Team games averaged');
    expect(fantasy!.points).toBeGreaterThan(0);

    // Mismatch between sum(duoGames) and aggregate homeScore must be rejected
    scoringFixture.match!.confirmedResult!.homeScore = 99;
    expect(fixtureAssetPoints(scoringFixture, teamAsset, 'TEAM')).toBeNull();
  });
});
