import { BadRequestException, ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { deduplicateVisibleFixtureRecords } from '../tournaments/fixture-deduplication.js';
import { groupAdjustmentsByMatch, resolveOfficialMatchScore } from '../results/standing-adjustments.js';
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

const entrySelect = {
  id: true, entryName: true, entryLogoUrl: true,
  members: { orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { user: { select: {
    id: true, fullName: true, player: { select: { playerCode: true, identity: { select: { inGameName: true } } } },
  } } } },
} satisfies Prisma.TournamentRegistrationSelect;

export interface FeedEntry {
  id: string; entryName: string | null; entryLogoUrl: string | null;
  members: { id: string; fullName: string; playerCode: string | null; inGameName: string | null }[];
}

@Injectable()
export class LeagueFixtureFeedService {
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authorization?: AuthorizationService,
  ) {}

  async getFeed(userId: string, leagueId: string, knownVersion?: string) {
    if (knownVersion !== undefined && (typeof knownVersion !== 'string' || !/^[a-f0-9]{24}$/.test(knownVersion))) {
      throw new BadRequestException({ success: false, data: null, error: { code: 'INVALID_FEED_VERSION', message: 'Invalid schedule version.' } });
    }
    // Membership is checked on every read, including unchanged responses.
    const member = await this.prisma.leagueMember.findUnique({
      where: { leagueId_userId: { leagueId, userId } }, select: { league: { select: { name: true } } },
    });
    if (!member) throw new ForbiddenException({ success: false, data: null, error: {
      code: 'LEAGUE_MEMBERSHIP_REQUIRED', message: 'You must be a member of this League.',
    } });
    const visibilityWhere: Prisma.TournamentWhereInput = this.authorization
      ? await this.authorization.visibleTournamentWhere(userId, [leagueId])
      : typeof this.prisma.user?.findUnique === 'function'
        ? await new AuthorizationService(this.prisma).visibleTournamentWhere(userId, [leagueId])
        : { visibility: { not: 'PRIVATE' } };
    const tournamentWhere: Prisma.TournamentWhereInput = { AND: [{ leagueId }, visibilityWhere] };
    const [tournaments, records, adjustmentRows, pendingRows] = await Promise.all([
      this.prisma.tournament.findMany({ where: tournamentWhere, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        select: { id: true, name: true, status: true, competitionFormat: true, legType: true,
          mode: true, duoAggregateEnabled: true, duoGamesPerFixture: true, teamSize: true } }),
      this.prisma.fixture.findMany({ where: { tournament: tournamentWhere }, orderBy: [{ tournamentId: 'asc' }, { sequence: 'asc' }, { id: 'asc' }],
        select: {
          id: true, tournamentId: true, fixtureCode: true, sequence: true, roundNumber: true, roundName: true,
          matchday: true, phase: true, status: true, scheduledAt: true, venue: true, groupId: true,
          homeRegistrationId: true, awayRegistrationId: true,
          group: { select: { id: true, name: true, position: true } },
          homeRegistration: { select: entrySelect }, awayRegistration: { select: entrySelect },
          match: { select: { id: true, matchCode: true, status: true, duoGameProgress: true, confirmedResultSubmissionId: true,
            confirmedResult: { select: { id: true, status: true, homeScore: true, awayScore: true } } } },
        } }),
      this.prisma.tournamentStandingAdjustment?.findMany
        ? this.prisma.tournamentStandingAdjustment.findMany({
            where: { tournament: tournamentWhere, revokedAt: null },
            select: { registrationId: true, matchId: true, pointsDelta: true, goalsForDelta: true, goalsAgainstDelta: true },
          })
        : Promise.resolve([]),
      this.prisma.resultSubmission?.groupBy
        ? this.prisma.resultSubmission.groupBy({
            by: ['matchId'],
            where: {
              match: { tournament: tournamentWhere, status: { notIn: ['COMPLETED', 'CANCELLED'] } },
              status: 'PENDING_VERIFICATION',
            },
            _count: true,
          })
        : Promise.resolve([]),
    ]);
    const pendingMatchIds = new Set(pendingRows.map(row => row.matchId));
    const adjustmentsByMatch = groupAdjustmentsByMatch(adjustmentRows);
    const byTournament = new Map<string, typeof records>();
    for (const record of records) {
      const list = byTournament.get(record.tournamentId) ?? [];
      list.push(record); byTournament.set(record.tournamentId, list);
    }
    const entries: Record<string, FeedEntry> = {}, groups: Record<string, { id: string; name: string; position: number }> = {};
    const remember = (entry: (typeof records)[number]['homeRegistration']) => {
      if (!entry || entries[entry.id]) return;
      entries[entry.id] = { id: entry.id, entryName: entry.entryName, entryLogoUrl: entry.entryLogoUrl,
        members: entry.members.map(({ user }) => ({ id: user.id, fullName: user.fullName,
          playerCode: user.player?.playerCode ?? null, inGameName: user.player?.identity?.inGameName ?? null })) };
    };
    const fixtures = tournaments.flatMap(tournament => deduplicateVisibleFixtureRecords(
      byTournament.get(tournament.id) ?? [], tournament.competitionFormat, tournament.legType,
    ).map(record => {
      remember(record.homeRegistration); remember(record.awayRegistration);
      if (record.group) groups[record.group.id] = record.group;
      const { homeRegistration: _home, awayRegistration: _away, group: _group, match, ...fixture } = record;
      const isTerminal =
        match !== null &&
        (match.status === 'COMPLETED' ||
          match.status === 'CANCELLED' ||
          record.status === 'COMPLETED' ||
          record.status === 'CANCELLED');
      const progress = match && !isTerminal
        ? safeDuoProgressStats(match.duoGameProgress, tournament)
        : { completedGames: null, expectedGames: null };
      return { ...fixture, match: match ? { id: match.id, matchCode: match.matchCode, status: match.status,
        completedGames: progress.completedGames,
        expectedGames: progress.expectedGames,
        pendingVerification: !isTerminal && pendingMatchIds.has(match.id),
        confirmedResult: match.confirmedResult ? { homeScore: match.confirmedResult.homeScore, awayScore: match.confirmedResult.awayScore, status: match.confirmedResult.status } : null,
        officialScore: match.confirmedResult
          ? resolveOfficialMatchScore(
              match.confirmedResult.homeScore,
              match.confirmedResult.awayScore,
              record.homeRegistrationId,
              record.awayRegistrationId,
              adjustmentsByMatch.get(match.id),
            )
          : null } : null };
    }));
    // Send each roster once rather than repeating it for every home/away fixture.
    // This read never creates matches or modifies competition records.
    const publicTournaments = tournaments.map(({ id, name, status, competitionFormat, legType }) => ({
      id, name, status, competitionFormat, legType,
    }));
    const snapshot = { leagueId, leagueName: member.league.name, tournaments: publicTournaments, entries, groups, fixtures };
    const version = createHash('sha256').update(JSON.stringify(snapshot)).digest('hex').slice(0, 24);
    return { success: true, data: version === knownVersion ? { unchanged: true as const, version }
      : { unchanged: false as const, version, ...snapshot }, error: null };
  }
}
