import { ConflictException, NotFoundException } from '@nestjs/common';
import {
  deduplicateFixtureRecords,
  isCanonicalCompletedFixture,
} from '../tournaments/fixture-deduplication.js';
import { duoPlayerDelta, duoSideGoals, parseDuoGames } from './duo-aggregate.js';
import { calculateResultDelta, type Outcome, type SideDelta } from './result-outcome.js';
import { resultPlayerIds } from './result-roster.js';
import {
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
  summarizeStandingAdjustments,
} from './standing-adjustments.js';
import { canonicalizeRoundRobinStandingsFixtures } from './standings-integrity.js';

interface StandingDraft {
  tournamentId: string;
  registrationId: string;
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: string;
}

interface PlayerStatisticDraft {
  tournamentId: string;
  userId: string;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  form: string;
}

function nextForm(current: string, outcome: Outcome): string {
  return `${current}${outcome}`.slice(-5);
}

function accumulateStanding(
  standings: Map<string, StandingDraft>,
  tournamentId: string,
  registrationId: string,
  delta: SideDelta,
): void {
  const existing = standings.get(registrationId);
  if (existing) {
    existing.played += 1;
    existing.wins += delta.wins;
    existing.draws += delta.draws;
    existing.losses += delta.losses;
    existing.goalsFor += delta.goalsFor;
    existing.goalsAgainst += delta.goalsAgainst;
    existing.goalDifference += delta.goalDifference;
    existing.points += delta.points;
    existing.form = nextForm(existing.form, delta.outcome);
    return;
  }
  standings.set(registrationId, {
    tournamentId,
    registrationId,
    played: 1,
    wins: delta.wins,
    draws: delta.draws,
    losses: delta.losses,
    goalsFor: delta.goalsFor,
    goalsAgainst: delta.goalsAgainst,
    goalDifference: delta.goalDifference,
    points: delta.points,
    form: delta.outcome,
  });
}

function accumulatePlayerStatistic(
  playerStats: Map<string, PlayerStatisticDraft>,
  tournamentId: string,
  userId: string,
  delta: SideDelta,
): void {
  const existing = playerStats.get(userId);
  if (existing) {
    existing.matches += 1;
    existing.wins += delta.wins;
    existing.draws += delta.draws;
    existing.losses += delta.losses;
    existing.goalsFor += delta.goalsFor;
    existing.goalsAgainst += delta.goalsAgainst;
    existing.goalDifference += delta.goalDifference;
    existing.form = nextForm(existing.form, delta.outcome);
    return;
  }
  playerStats.set(userId, {
    tournamentId,
    userId,
    matches: 1,
    wins: delta.wins,
    draws: delta.draws,
    losses: delta.losses,
    goalsFor: delta.goalsFor,
    goalsAgainst: delta.goalsAgainst,
    goalDifference: delta.goalDifference,
    form: delta.outcome,
  });
}

/**
 * Rebuilds canonical `tournament_standings` and `player_tournament_statistics`
 * in memory and persists them in two batch `createMany` writes inside the
 * caller's transaction. Keeps query count O(1) regardless of match/player count
 * so large team leagues never hit Prisma's interactive transaction timeout.
 */
export async function rebuildTournamentStatisticsInTransaction(
  tx: any,
  tournamentId: string,
): Promise<number> {
  const tournament = await tx.tournament.findUnique({
    where: { id: tournamentId },
    select: {
      format: true,
      duoAggregateEnabled: true,
      competitionFormat: true,
      legType: true,
      _count: {
        select: { groups: true },
      },
    },
  });

  if (!tournament) {
    throw new NotFoundException({
      success: false,
      data: null,
      error: {
        code: 'TOURNAMENT_NOT_FOUND',
        message: 'Tournament could not be found.',
      },
    });
  }

  const registrations = await tx.tournamentRegistration.findMany({
    where: {
      tournamentId,
      status: 'APPROVED',
    },
    select: {
      id: true,
      groupId: true,
    },
  });

  const activeMatches = await tx.match.findMany({
    where: {
      tournamentId,
      confirmedResultSubmissionId: { not: null },
    },
    orderBy: { updatedAt: 'asc' },
    include: {
      confirmedResult: {
        include: { statEvents: { where: { type: 'APPLY' }, select: { payload: true } } },
      },
      fixture: {
        include: {
          homeRegistration: { include: { members: true } },
          awayRegistration: { include: { members: true } },
        },
      },
    },
  });

  const canonicalMatches = deduplicateFixtureRecords(
    activeMatches
      .map((match: any) => ({
        ...match.fixture,
        match: {
          status: match.status,
          confirmedResultSubmissionId: match.confirmedResultSubmissionId,
          confirmedResult: match.confirmedResult
            ? {
                id: match.confirmedResult.id,
                status: match.confirmedResult.status,
              }
            : null,
        },
        sourceMatch: match,
      }))
      .filter(isCanonicalCompletedFixture),
    tournament.competitionFormat,
    tournament.legType,
  ).map((fixture: any) => fixture.sourceMatch);

  const standingFixtureIds = new Set(
    canonicalizeRoundRobinStandingsFixtures(
      canonicalMatches.map((match: any) => match.fixture),
      registrations,
      {
        competitionFormat: tournament.competitionFormat,
        legType: tournament.legType,
        tournamentFormat: tournament.format,
        hasGroups: tournament._count.groups > 0,
      },
    ).map((fixture) => fixture.id),
  );

  const adjustmentRows = tx.tournamentStandingAdjustment?.findMany
    ? await tx.tournamentStandingAdjustment.findMany({
        where: { tournamentId, revokedAt: null },
        select: {
          registrationId: true,
          matchId: true,
          pointsDelta: true,
          goalsForDelta: true,
          goalsAgainstDelta: true,
        },
      })
    : [];
  const adjustmentsByMatch = groupAdjustmentsByMatch(adjustmentRows);
  const appliedMatchScoreIds = new Set<string>();

  const orderedCanonicalMatches = [...canonicalMatches].sort(
    (a: any, b: any) =>
      (a.fixture?.sequence ?? 0) - (b.fixture?.sequence ?? 0) ||
      String(a.fixture?.id ?? a.id).localeCompare(String(b.fixture?.id ?? b.id)),
  );

  const standings = new Map<string, StandingDraft>();
  const playerStats = new Map<string, PlayerStatisticDraft>();

  for (const match of orderedCanonicalMatches) {
    const result = match.confirmedResult;
    const home = match.fixture.homeRegistration;
    const away = match.fixture.awayRegistration;
    if (!result || !home || !away) continue;

    const homeDelta = calculateResultDelta(result.homeScore, result.awayScore);
    const awayDelta = calculateResultDelta(result.awayScore, result.homeScore);

    if (standingFixtureIds.has(match.fixture.id)) {
      const official = resolveOfficialMatchScore(
        result.homeScore,
        result.awayScore,
        home.id,
        away.id,
        adjustmentsByMatch.get(match.id),
      );
      appliedMatchScoreIds.add(match.id);
      accumulateStanding(
        standings,
        tournamentId,
        home.id,
        calculateResultDelta(official.homeScore, official.awayScore),
      );
      accumulateStanding(
        standings,
        tournamentId,
        away.id,
        calculateResultDelta(official.awayScore, official.homeScore),
      );
    }

    if (tournament.duoAggregateEnabled) {
      const games = parseDuoGames(result.duoGames);
      if (!games) {
        throw new ConflictException('A confirmed Duo result has no valid individual-game breakdown.');
      }
      for (const [playerId, goals] of duoSideGoals(games, true)) {
        accumulatePlayerStatistic(
          playerStats,
          tournamentId,
          playerId,
          duoPlayerDelta(homeDelta, goals.scored, goals.conceded),
        );
      }
      for (const [playerId, goals] of duoSideGoals(games, false)) {
        accumulatePlayerStatistic(
          playerStats,
          tournamentId,
          playerId,
          duoPlayerDelta(awayDelta, goals.scored, goals.conceded),
        );
      }
      continue;
    }

    for (const playerId of resultPlayerIds(result, 'home', home.members)) {
      accumulatePlayerStatistic(playerStats, tournamentId, playerId, homeDelta);
    }
    for (const playerId of resultPlayerIds(result, 'away', away.members)) {
      accumulatePlayerStatistic(playerStats, tournamentId, playerId, awayDelta);
    }
  }

  for (const [registrationId, adj] of summarizeStandingAdjustments(adjustmentRows, appliedMatchScoreIds)) {
    const existing = standings.get(registrationId);
    if (existing) {
      const nextGF = existing.goalsFor + adj.goalsForDelta;
      const nextGA = existing.goalsAgainst + adj.goalsAgainstDelta;
      existing.points += adj.pointsDelta;
      existing.goalsFor = nextGF;
      existing.goalsAgainst = nextGA;
      existing.goalDifference = nextGF - nextGA;
    } else {
      standings.set(registrationId, {
        tournamentId,
        registrationId,
        played: 0,
        wins: 0,
        draws: 0,
        losses: 0,
        goalsFor: adj.goalsForDelta,
        goalsAgainst: adj.goalsAgainstDelta,
        goalDifference: adj.goalsForDelta - adj.goalsAgainstDelta,
        points: adj.pointsDelta,
        form: '',
      });
    }
  }

  await tx.tournamentStanding.deleteMany({ where: { tournamentId } });
  await tx.playerTournamentStatistic.deleteMany({ where: { tournamentId } });

  const standingRows = Array.from(standings.values());
  if (standingRows.length > 0) {
    await tx.tournamentStanding.createMany({ data: standingRows });
  }
  const playerStatRows = Array.from(playerStats.values());
  if (playerStatRows.length > 0) {
    await tx.playerTournamentStatistic.createMany({ data: playerStatRows });
  }

  return canonicalMatches.length;
}
