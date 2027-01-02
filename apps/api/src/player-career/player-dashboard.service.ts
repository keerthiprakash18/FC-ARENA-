import { Injectable, Optional } from '@nestjs/common';
import type { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { LeaguesService } from '../leagues/leagues.service.js';
import { PlayerCareerService } from './player-career.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';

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
      match: { select: { id: true, status: true } },
      tournament: {
        select: { id: true, name: true, leagueId: true, league: { select: { name: true } } },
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
    // One bounded aggregation for the displayed tournaments, including applications
    // awaiting approval. Home and Cup must describe the same registrations.
    const totals = tournaments.length ? await this.prisma.tournamentRegistration.groupBy({
      by: ['tournamentId', 'status'],
      where: { tournamentId: { in: tournaments.map(tournament => tournament.id) }, status: { in: ['PENDING', 'APPROVED'] } },
      _count: true,
    }) : [];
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
        fixtures: [...new Map([...live, ...future, ...unscheduled, ...overdue].map(fixture => [fixture.id, fixture])).values()].map(
          ({ homeRegistration, awayRegistration, tournament, ...fixture }) => ({
            ...fixture,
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
