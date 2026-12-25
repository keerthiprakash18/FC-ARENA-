import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import type { GrowthEventDto } from './dto/growth-event.dto.js';

interface H2hSummaryRow {
  matchId: string;
  tournamentName: string;
  tournamentCode: string;
  roundName: string;
  confirmedAt: Date;
  homeScore: number;
  awayScore: number;
  aIsHome: boolean;
}

interface PlayerMatchRow {
  matchId: string;
  tournamentName: string;
  tournamentCode: string;
  roundName: string;
  confirmedAt: Date;
  homeScore: number;
  awayScore: number;
  playerIsHome: boolean;
  opponentName: string | null;
  opponentPlayerCode: string | null;
}

const PUBLIC_LIST_STATUSES = ['ACTIVE', 'REGISTRATION_OPEN', 'COMPLETED'] as const;

@Injectable()
export class PublicGrowthService {
  constructor(private readonly prisma: PrismaService) {}

  async listTournaments(params: { limit?: number; status?: string; q?: string }) {
    const rawLimit = Number(params.limit ?? 12);
    const take = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 50) : 12;
    const requestedStatus = params.status?.trim().toUpperCase();
    const statusFilter =
      requestedStatus &&
      (PUBLIC_LIST_STATUSES as readonly string[]).includes(requestedStatus)
        ? requestedStatus
        : undefined;
    const q = params.q?.trim();

    const where: Prisma.TournamentWhereInput = {
      visibility: 'PUBLIC',
      status: statusFilter
        ? (statusFilter as (typeof PUBLIC_LIST_STATUSES)[number])
        : { in: [...PUBLIC_LIST_STATUSES] },
      ...(q
        ? {
            OR: [
              { name: { contains: q, mode: 'insensitive' } },
              { code: { contains: q, mode: 'insensitive' } },
              { league: { name: { contains: q, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.tournament.findMany({
      where,
      take,
      orderBy: [{ status: 'asc' }, { updatedAt: 'desc' }],
      select: {
        code: true,
        name: true,
        logoUrl: true,
        status: true,
        mode: true,
        format: true,
        maxEntries: true,
        startAt: true,
        endAt: true,
        updatedAt: true,
        league: {
          select: {
            name: true,
            code: true,
            logoUrl: true,
            region: true,
          },
        },
        _count: {
          select: {
            registrations: {
              where: { status: 'APPROVED' },
            },
          },
        },
      },
    });

    return {
      success: true,
      data: {
        tournaments: rows.map((row) => ({
          code: row.code,
          name: row.name,
          logoUrl: row.logoUrl,
          status: row.status,
          mode: row.mode,
          format: row.format,
          maxEntries: row.maxEntries,
          approvedEntries: row._count.registrations,
          startAt: row.startAt?.toISOString() ?? null,
          endAt: row.endAt?.toISOString() ?? null,
          updatedAt: row.updatedAt.toISOString(),
          league: row.league,
        })),
      },
      error: null,
    };
  }

  private async findPublicPlayer(code: string) {
    const cleaned = code.trim().toUpperCase();
    const player = await this.prisma.player.findFirst({
      where: {
        playerCode: cleaned,
        user: { status: 'ACTIVE' },
      },
      select: {
        userId: true,
        playerCode: true,
        profileImageUrl: true,
        createdAt: true,
        user: {
          select: {
            fullName: true,
          },
        },
        identity: {
          select: {
            inGameName: true,
            isVerified: true,
          },
        },
      },
    });

    if (!player) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'PUBLIC_PLAYER_NOT_FOUND',
          message: 'Public player profile could not be found.',
        },
      });
    }

    return player;
  }

  async getPlayerProfile(code: string) {
    const player = await this.findPublicPlayer(code);
    const userId = player.userId;

    const [statsRows, achievements, tournamentCount, recentMatches] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          matches: number;
          wins: number;
          draws: number;
          losses: number;
          goalsFor: number;
          goalsAgainst: number;
        }>
      >(Prisma.sql`
        WITH confirmed AS (
          SELECT
            m.id,
            result."homeScore",
            result."awayScore",
            (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text) AS is_home
          FROM match_result_stat_events current_event
          JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
            AND m.id = current_event."matchId"
          JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
          JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
          JOIN tournaments t ON t.id = m."tournamentId"
          WHERE current_event.type = 'APPLY'
            AND m.status = 'COMPLETED'
            AND result.status = 'CONFIRMED'
            AND t.visibility = 'PUBLIC'
            AND (
              (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              OR (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userId}::text)
            )
        )
        SELECT
          COUNT(*)::int AS matches,
          COUNT(*) FILTER (WHERE (is_home AND "homeScore" > "awayScore") OR (NOT is_home AND "awayScore" > "homeScore"))::int AS wins,
          COUNT(*) FILTER (WHERE "homeScore" = "awayScore")::int AS draws,
          COUNT(*) FILTER (WHERE (is_home AND "homeScore" < "awayScore") OR (NOT is_home AND "awayScore" < "homeScore"))::int AS losses,
          COALESCE(SUM(CASE WHEN is_home THEN "homeScore" ELSE "awayScore" END), 0)::int AS "goalsFor",
          COALESCE(SUM(CASE WHEN is_home THEN "awayScore" ELSE "homeScore" END), 0)::int AS "goalsAgainst"
        FROM confirmed
      `),
      this.prisma.achievement.findMany({
        where: {
          userId,
          tournament: { visibility: 'PUBLIC' },
        },
        orderBy: { awardedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          title: true,
          type: true,
          awardedAt: true,
        },
      }),
      this.prisma.tournamentRegistrationMember.count({
        where: {
          userId,
          registration: { status: 'APPROVED' },
          tournament: { visibility: 'PUBLIC', status: { not: 'CANCELLED' } },
        },
      }),
      this.prisma.$queryRaw<PlayerMatchRow[]>(Prisma.sql`
        SELECT
          m.id AS "matchId",
          t.name AS "tournamentName",
          t.code AS "tournamentCode",
          fixture."roundName" AS "roundName",
          COALESCE(result."reviewedAt", result."updatedAt") AS "confirmedAt",
          result."homeScore" AS "homeScore",
          result."awayScore" AS "awayScore",
          ((current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)) AS "playerIsHome",
          CASE
            WHEN (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              THEN COALESCE(away_id."inGameName", away_user."fullName")
            ELSE COALESCE(home_id."inGameName", home_user."fullName")
          END AS "opponentName",
          CASE
            WHEN (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              THEN away_player."playerCode"
            ELSE home_player."playerCode"
          END AS "opponentPlayerCode"
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        JOIN tournaments t ON t.id = m."tournamentId"
        LEFT JOIN players home_player ON home_player."userId"::text = (current_event.payload #>> '{home,userIds,0}')
        LEFT JOIN player_identities home_id ON home_id."playerId" = home_player.id
        LEFT JOIN users home_user ON home_user.id = home_player."userId"
        LEFT JOIN players away_player ON away_player."userId"::text = (current_event.payload #>> '{away,userIds,0}')
        LEFT JOIN player_identities away_id ON away_id."playerId" = away_player.id
        LEFT JOIN users away_user ON away_user.id = away_player."userId"
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND t.visibility = 'PUBLIC'
          AND (
            (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
            OR (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userId}::text)
          )
        ORDER BY COALESCE(result."reviewedAt", result."updatedAt") DESC
        LIMIT 8
      `),
    ]);

    const rawStats = statsRows[0] ?? {
      matches: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
    };

    const form = recentMatches.slice(0, 5).map((match) => {
      const gf = match.playerIsHome ? match.homeScore : match.awayScore;
      const ga = match.playerIsHome ? match.awayScore : match.homeScore;
      return gf > ga ? 'W' : gf < ga ? 'L' : 'D';
    });

    const winRate =
      rawStats.matches > 0 ? Math.round((rawStats.wins / rawStats.matches) * 100) : 0;

    return {
      success: true,
      data: {
        player: {
          playerCode: player.playerCode,
          displayName: player.identity?.inGameName || player.user.fullName,
          profileImageUrl: player.profileImageUrl,
          isVerified: player.identity?.isVerified ?? false,
          joinedAt: player.createdAt.toISOString(),
        },
        stats: {
          ...rawStats,
          goalDifference: rawStats.goalsFor - rawStats.goalsAgainst,
          winRate,
          tournaments: tournamentCount,
          achievements: achievements.length,
          form,
        },
        achievements: achievements.map((item) => ({
          id: item.id,
          title: item.title,
          type: item.type,
          awardedAt: item.awardedAt.toISOString(),
        })),
        recentMatches: recentMatches.map((match) => {
          const playerScore = match.playerIsHome ? match.homeScore : match.awayScore;
          const opponentScore = match.playerIsHome ? match.awayScore : match.homeScore;
          const outcome = playerScore > opponentScore ? 'W' : playerScore < opponentScore ? 'L' : 'D';
          return {
            matchId: match.matchId,
            tournamentName: match.tournamentName,
            tournamentCode: match.tournamentCode,
            roundName: match.roundName,
            confirmedAt: new Date(match.confirmedAt).toISOString(),
            playerScore,
            opponentScore,
            outcome,
            opponentName: match.opponentName || match.opponentPlayerCode || 'Opponent',
            opponentPlayerCode: match.opponentPlayerCode,
          };
        }),
      },
      error: null,
    };
  }

  async getHeadToHead(playerACode: string, playerBCode: string) {
    const [playerA, playerB] = await Promise.all([
      this.findPublicPlayer(playerACode),
      this.findPublicPlayer(playerBCode),
    ]);

    const userA = playerA.userId;
    const userB = playerB.userId;

    const meetings =
      userA === userB
        ? []
        : await this.prisma.$queryRaw<H2hSummaryRow[]>(Prisma.sql`
            SELECT
              m.id AS "matchId",
              t.name AS "tournamentName",
              t.code AS "tournamentCode",
              fixture."roundName" AS "roundName",
              COALESCE(result."reviewedAt", result."updatedAt") AS "confirmedAt",
              result."homeScore" AS "homeScore",
              result."awayScore" AS "awayScore",
              ((current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userA}::text)) AS "aIsHome"
            FROM match_result_stat_events current_event
            JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
              AND m.id = current_event."matchId"
            JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
            JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
            JOIN tournaments t ON t.id = m."tournamentId"
            WHERE current_event.type = 'APPLY'
              AND m.status = 'COMPLETED'
              AND result.status = 'CONFIRMED'
              AND t.visibility = 'PUBLIC'
              AND (
                (
                  (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userA}::text)
                  AND (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userB}::text)
                )
                OR (
                  (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userB}::text)
                  AND (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userA}::text)
                )
              )
            ORDER BY COALESCE(result."reviewedAt", result."updatedAt") DESC
            LIMIT 50
          `);

    let playerAWins = 0;
    let playerBWins = 0;
    let draws = 0;
    let playerAGoals = 0;
    let playerBGoals = 0;

    const normalizedMeetings = meetings.map((row) => {
      const scoreA = row.aIsHome ? row.homeScore : row.awayScore;
      const scoreB = row.aIsHome ? row.awayScore : row.homeScore;
      playerAGoals += scoreA;
      playerBGoals += scoreB;
      let winnerCode: string | null = null;
      if (scoreA > scoreB) {
        playerAWins += 1;
        winnerCode = playerA.playerCode;
      } else if (scoreB > scoreA) {
        playerBWins += 1;
        winnerCode = playerB.playerCode;
      } else {
        draws += 1;
      }
      return {
        matchId: row.matchId,
        tournamentName: row.tournamentName,
        tournamentCode: row.tournamentCode,
        roundName: row.roundName,
        confirmedAt: new Date(row.confirmedAt).toISOString(),
        scoreA,
        scoreB,
        winnerCode,
      };
    });

    return {
      success: true,
      data: {
        playerA: {
          playerCode: playerA.playerCode,
          displayName: playerA.identity?.inGameName || playerA.user.fullName,
          profileImageUrl: playerA.profileImageUrl,
          isVerified: playerA.identity?.isVerified ?? false,
        },
        playerB: {
          playerCode: playerB.playerCode,
          displayName: playerB.identity?.inGameName || playerB.user.fullName,
          profileImageUrl: playerB.profileImageUrl,
          isVerified: playerB.identity?.isVerified ?? false,
        },
        summary: {
          totalMatches: meetings.length,
          playerAWins,
          playerBWins,
          draws,
          playerAGoals,
          playerBGoals,
        },
        recentMeetings: normalizedMeetings.slice(0, 8),
      },
      error: null,
    };
  }

  async recordGrowthEvent(dto: GrowthEventDto) {
    const safePath = dto.path?.startsWith('/') ? dto.path.slice(0, 160) : null;
    await this.prisma.auditLog.create({
      data: {
        actorUserId: null,
        action: 'GROWTH_EVENT',
        targetType: 'GROWTH_CHANNEL',
        targetId: dto.event,
        metadata: {
          event: dto.event,
          source: dto.source ?? 'direct',
          medium: dto.medium ?? null,
          campaign: dto.campaign ?? null,
          refCode: dto.refCode?.toUpperCase() ?? null,
          path: safePath,
        },
      },
    });
    return {
      success: true,
      data: { recorded: true },
      error: null,
    };
  }
}
