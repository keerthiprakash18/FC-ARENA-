import { BadRequestException } from '@nestjs/common';
import { calculateResultDelta } from './result-outcome.js';
import type { Prisma } from '../generated/prisma/client.js';

/**
 * Individual FC Mobile games determine one Duo fixture.
 * All pairings and scores are persisted and independently verifiable.
 * Legacy Duo tournaments are not migrated to this new rule automatically.
 */
export interface DuoGameScore {
  homePlayerId: string;
  awayPlayerId: string;
  homeGoals: number;
  awayGoals: number;
}

interface DuoTournament {
  mode: string;
  duoAggregateEnabled: boolean;
  duoGamesPerFixture?: number;
  teamSize?: number;
}
interface DuoSide { userId: string }
interface DuoTotals { homeScore: number; awayScore: number; duoGames?: unknown }

const isGoal = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= 99;

export function aggregateGameCount(tournament: DuoTournament, fallbackSideSize?: number): number {
  if (tournament.mode === 'DUO') return tournament.duoGamesPerFixture === 4 ? 4 : 2;
  if (tournament.mode === 'TEAM') {
    const size = tournament.teamSize && tournament.teamSize >= 3 && tournament.teamSize <= 11
      ? tournament.teamSize
      : tournament.duoGamesPerFixture && tournament.duoGamesPerFixture >= 3 && tournament.duoGamesPerFixture <= 11
        ? tournament.duoGamesPerFixture
        : fallbackSideSize ?? 3;
    return Math.max(3, Math.min(11, size));
  }
  return 2;
}

export function parseDuoGames(value: unknown): DuoGameScore[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > 11) return undefined;
  const games: DuoGameScore[] = [];
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return undefined;
    const game = item as Record<string, unknown>;
    if (typeof game.homePlayerId !== 'string' || typeof game.awayPlayerId !== 'string'
      || !isGoal(game.homeGoals) || !isGoal(game.awayGoals)) return undefined;
    games.push({
      homePlayerId: game.homePlayerId,
      awayPlayerId: game.awayPlayerId,
      homeGoals: game.homeGoals,
      awayGoals: game.awayGoals,
    });
  }
  return games;
}

export function validateDuoAggregate(
  tournament: DuoTournament,
  homeMembers: readonly DuoSide[],
  awayMembers: readonly DuoSide[],
  scores: DuoTotals,
): DuoGameScore[] | undefined {
  if (!tournament.duoAggregateEnabled) {
    if (scores.duoGames !== undefined && scores.duoGames !== null) {
      throw new BadRequestException('Individual Duo game scores are not enabled for this tournament.');
    }
    return undefined;
  }
  if (!['DUO', 'TEAM'].includes(tournament.mode)) {
    throw new BadRequestException('Individual game aggregation requires a Duo or Team tournament.');
  }
  const sideSize = tournament.mode === 'DUO'
    ? 2
    : tournament.teamSize && tournament.teamSize >= 3 && tournament.teamSize <= 11
      ? tournament.teamSize
      : homeMembers.length;
  const modeLabel = tournament.mode === 'DUO' ? 'Duo' : 'Team';
  if (sideSize < 2 || sideSize > 11 || homeMembers.length !== sideSize || awayMembers.length !== sideSize) {
    throw new BadRequestException(`An aggregate ${modeLabel} result requires ${sideSize} players on each team.`);
  }
  const games = parseDuoGames(scores.duoGames);
  const gameCount = aggregateGameCount(tournament, sideSize);
  const crossPlay = tournament.mode === 'DUO' && gameCount === 4;
  if (!games || games.length !== gameCount) {
    throw new BadRequestException('Enter all ' + gameCount + ` ${modeLabel} game scores.`);
  }
  const home = new Set(homeMembers.map(member => member.userId));
  const away = new Set(awayMembers.map(member => member.userId));
  if (home.size !== sideSize || away.size !== sideSize ||
    games.some(game => !home.has(game.homePlayerId) || !away.has(game.awayPlayerId)) ||
    new Set(games.map(game => JSON.stringify([game.homePlayerId, game.awayPlayerId]))).size !== gameCount ||
    new Set(games.map(game => game.homePlayerId)).size !== sideSize ||
    new Set(games.map(game => game.awayPlayerId)).size !== sideSize) {
    throw new BadRequestException(crossPlay
      ? 'Each player must play both opposing players once.'
      : `Each ${modeLabel} player must appear exactly once on their own team side.`);
  }
  const homeTotal = games.reduce((sum, game) => sum + game.homeGoals, 0);
  const awayTotal = games.reduce((sum, game) => sum + game.awayGoals, 0);
  if (homeTotal !== scores.homeScore || awayTotal !== scores.awayScore) {
    throw new BadRequestException(`${modeLabel} team totals must exactly equal the sum of the individual games.`);
  }
  return games;
}

/** Prisma JSON columns accept plain JSON objects; never store a client-calculated winner. */
export function duoGamesJson(games?: DuoGameScore[]): Prisma.InputJsonValue | undefined {
  return games as Prisma.InputJsonValue | undefined;
}

/**
 * In a Duo or Team competition, team standings keep the TEAM tie outcome,
 * while each player's personal stats (W/D/L, points, form, goals, GD)
 * come strictly from their own individual game(s).
 */
export function duoPlayerDelta<
  T extends {
    wins: number;
    draws: number;
    losses: number;
    goalsFor: number;
    goalsAgainst: number;
    goalDifference: number;
    points: number;
    outcome: string;
  },
>(
  teamDelta: T,
  individualGoalsFor: number,
  individualGoalsAgainst: number,
): T {
  const personal = calculateResultDelta(individualGoalsFor, individualGoalsAgainst);
  return {
    ...teamDelta,
    wins: personal.wins,
    draws: personal.draws,
    losses: personal.losses,
    goalsFor: personal.goalsFor,
    goalsAgainst: personal.goalsAgainst,
    goalDifference: personal.goalDifference,
    points: personal.points,
    outcome: personal.outcome,
  };
}

export function duoSideGoals(games: readonly DuoGameScore[], home: boolean) {
  const totals = new Map<string, { scored: number; conceded: number }>();
  for (const game of games) {
    const playerId = home ? game.homePlayerId : game.awayPlayerId;
    const goals = totals.get(playerId) ?? { scored: 0, conceded: 0 };
    goals.scored += home ? game.homeGoals : game.awayGoals;
    goals.conceded += home ? game.awayGoals : game.homeGoals;
    totals.set(playerId, goals);
  }
  return totals;
}
