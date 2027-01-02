import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { LeaguesService } from '../leagues/leagues.service.js';
import { PlayerCareerService } from './player-career.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import { aggregateGameCount } from '../results/duo-aggregate.js';

function safeDuoProgressStats(
  duoGameProgress: unknown,
  tournament?: {
    mode?: string | null;
    duoAggregateEnabled?: boolean | null;
    duoGamesPerFixture?: number | null;
    teamSize?: number | null;
  } | null,
): { completedGames: number | null; expectedGames: number | null } {
  const mode = tournament?.mode;
  const duoAggregateEnabled = Boolean(tournament?.duoAggregateEnabled);
  let expectedGames: number | null = null;
  if (duoAggregateEnabled && (mode === 'DUO' || mode === 'TEAM')) {
    expectedGames = aggregateGameCount({
      mode,
      duoAggregateEnabled,
      duoGamesPerFixture: tournament?.duoGamesPerFixture ?? undefined,
      teamSize: tournament?.teamSize ?? undefined,
    });
  } else if (mode === 'SOLO') {
    expectedGames = 1;
  }
  if (duoGameProgress === null || duoGameProgress === undefined) {
    return {
      completedGames: duoAggregateEnabled && (mode === 'DUO' || mode === 'TEAM') ? 0 : null,
      expectedGames,
    };
  }
  if (typeof duoGameProgress !== 'object' || Array.isArray(duoGameProgress)) {
    return { completedGames: null, expectedGames };
  }
  const progress = duoGameProgress as { games?: unknown; expectedGames?: unknown };
  const completedGames = Array.isArray(progress.games) ? progress.games.length : null;
  if (
    expectedGames === null &&
    typeof progress.expectedGames === 'number' &&
    Number.isInteger(progress.expectedGames) &&
    progress.expectedGames > 0
  ) {
    expectedGames = progress.expectedGames;
  }
  return { completedGames, expectedGames };
}

@Injectable()
export class PlayerDashboardService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leagues: LeaguesService,
    private readonly career: PlayerCareerService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  async getSummary(userId: string) {
    if (this.cache) {
      return this.cache.getOrSetJson(`dashboard:v1:${userId}`, 15, () => this.computeSummary(userId));
    }
    return this.computeSummary(userId);
  }

  private async computeSummary(userId: string) {
    const [career, memberships] = await Promise.all([
      this.career.getMyCareer(userId, true),
      this.leagues.getMyLeagues(userId),
    ]);
    const leagueIds = memberships.data.leagues.map(
      (member) => member.league.id,
    );
    const now = new Date();
    const entrySelect = {
      id: true,
      entryName: true,
      entryLogoUrl: true,
      members: {
        select: {
          user: {
            select: {
              id: true,
              fullName: true,
              player: {
                select: { identity: { select: { inGameName: true } } },
              },
            },
          },
        },
      },
    } as const;
    const select = {
      id: true,
      sequence: true,
      matchday: true,
      roundName: true,
      status: true,
      scheduledAt: true,
      homeRegistration: { select: entrySelect },
      awayRegistration: { select: entrySelect },
      match: { select: { id: true, status: true, duoGameProgress: true } },
      tournament: {
        select: {
          id: true,
          name: true,
          leagueId: true,
          mode: true,
          duoAggregateEnabled: true,
          duoGamesPerFixture: true,
          teamSize: true,
          league: { select: { name: true } },
        },
      },
    } as const;
    // Scope by current membership AND account identity; never download other players' schedules.
    const where: Prisma.FixtureWhereInput = {
      tournament: {
        leagueId: { in: leagueIds },
        status: { notIn: ['COMPLETED', 'CANCELLED', 'DRAFT'] },
      },
      status: { notIn: ['COMPLETED', 'CANCELLED'] },
      AND: [
        {
          OR: [
            { match: null },
            { match: { status: { notIn: ['COMPLETED', 'CANCELLED'] } } },
          ],
        },
      ],
      OR: [
        { homeRegistration: { members: { some: { userId } } } },
        { awayRegistration: { members: { some: { userId } } } },
      ],
    };
    // Fixed query count and bounded payload even as league tournament history grows.
    const [tournaments, future, unscheduled, overdue, live] = await Promise.all([
      this.prisma.tournament.findMany({
        where: {
          leagueId: { in: leagueIds },
          status: { notIn: ['COMPLETED', 'CANCELLED', 'DRAFT'] },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        take: 20,
        select: {
          id: true,
          name: true,
          code: true,
          logoUrl: true,
          status: true,
          format: true,
          competitionFormat: true,
          maxEntries: true,
          startAt: true,
          leagueId: true,
          league: { select: { name: true } },
        },
      }),
      this.prisma.fixture.findMany({
        where: { ...where, scheduledAt: { gte: now } },
        select,
        take: 10,
        orderBy: [{ scheduledAt: 'asc' }, { sequence: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.fixture.findMany({
        where: { ...where, scheduledAt: null },
        select,
        take: 10,
        orderBy: [{ sequence: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.fixture.findMany({
        where: { ...where, scheduledAt: { lt: now } },
        select,
        take: 10,
        orderBy: [{ scheduledAt: 'desc' }, { sequence: 'desc' }, { id: 'asc' }],
      }),
      this.prisma.fixture.findMany({
        where: {
          ...where,
          AND: [
            ...(where.AND as Prisma.FixtureWhereInput[]),
            { OR: [{ status: 'LIVE' }, { match: { status: 'LIVE' } }] },
          ],
        },
        select,
        take: 10,
        orderBy: [{ scheduledAt: 'asc' }, { sequence: 'asc' }, { id: 'asc' }],
      }),
    ]);
    const allFixtures = [...new Map([...live, ...future, ...unscheduled, ...overdue].map(fixture => [fixture.id, fixture])).values()];
    const matchIds = allFixtures.flatMap(fixture => fixture.match?.id ? [fixture.match.id] : []);
    // One bounded aggregation for the displayed tournaments, including applications
    // awaiting approval. Home and Cup must describe the same registrations.
    const [totals, pendingRows] = await Promise.all([
      tournaments.length ? this.prisma.tournamentRegistration.groupBy({
        by: ['tournamentId', 'status'],
        where: { tournamentId: { in: tournaments.map(tournament => tournament.id) }, status: { in: ['PENDING', 'APPROVED'] } },
        _count: true,
      }) : Promise.resolve([]),
      matchIds.length && this.prisma.resultSubmission?.groupBy ? this.prisma.resultSubmission.groupBy({
        by: ['matchId'],
        where: { matchId: { in: matchIds }, status: 'PENDING_VERIFICATION' },
        _count: true,
      }) : Promise.resolve([]),
    ]);
    const pendingMatchIds = new Set(pendingRows.map(row => row.matchId));
    const counts = new Map<string, { approvedEntries: number; pendingEntries: number; registeredEntries: number }>();
    for (const total of totals) {
      const row = counts.get(total.tournamentId) ?? { approvedEntries: 0, pendingEntries: 0, registeredEntries: 0 };
      if (total.status === 'APPROVED') row.approvedEntries += total._count;
      if (total.status === 'PENDING') row.pendingEntries += total._count;
      row.registeredEntries += total._count;
      counts.set(total.tournamentId, row);
    }
    const mapEntry = (entry: (typeof future)[number]['homeRegistration']) =>
      entry && {
        id: entry.id,
        entryName: entry.entryName,
        entryLogoUrl: entry.entryLogoUrl,
        members: entry.members.map(({ user }) => ({
          id: user.id,
          fullName: user.fullName,
          inGameName: user.player?.identity?.inGameName ?? null,
        })),
      };
    return {
      success: true,
      error: null,
      data: {
        career: {
          profile: career.data.profile,
          lifetimeStatistics: career.data.lifetimeStatistics,
          tournamentHistory: career.data.tournamentHistory.map((entry) => ({
            tournament: { id: entry.tournament.id },
            registration: {
              id: entry.registration.id,
              entryName: entry.registration.entryName,
            },
          })),
          matchHistory: career.data.matchHistory,
        },
        memberships: memberships.data.leagues,
        tournaments: tournaments.map(({ league, ...tournament }) => ({
          ...tournament,
          leagueName: league.name,
          ...(counts.get(tournament.id) ?? { approvedEntries: 0, pendingEntries: 0, registeredEntries: 0 }),
        })),
        fixtures: allFixtures.map(
          ({ homeRegistration, awayRegistration, tournament, match, ...fixture }) => ({
            ...fixture,
            match: match ? {
              id: match.id,
              status: match.status,
              ...safeDuoProgressStats(match.duoGameProgress, tournament),
              pendingVerification: pendingMatchIds.has(match.id),
            } : null,
            home: mapEntry(homeRegistration),
            away: mapEntry(awayRegistration),
            tournamentId: tournament.id,
            leagueId: tournament.leagueId,
            tournamentName: tournament.name,
            leagueName: tournament.league.name,
          }),
        ),
      },
    };
  }
}
