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
  playerScore: number;
  opponentScore: number;
  opponentName: string | null;
  opponentPlayerCode: string | null;
}

const PUBLIC_LIST_STATUSES = ['ACTIVE', 'REGISTRATION_OPEN', 'COMPLETED'] as const;

function stripMojibakeTitle(raw: string): string {
  const cleaned = raw
    .replace(
      /^(?:\s*(?:\u00f0\u0178[^\sA-Za-z0-9]{1,3}|\u00e2[^\sA-Za-z0-9]{1,3}|[\uFFFD]+|[\p{Extended_Pictographic}\uFE0F\u200D]+))+/gu,
      '',
    )
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned || raw.trim();
}

function publicAchievementTitle(
  rawTitle: string,
  type: string,
  tournamentVisibility?: string | null,
  tournamentName?: string | null,
): string {
  const clean = stripMojibakeTitle(rawTitle);
  if (tournamentVisibility === 'PUBLIC') return clean;
  if (tournamentName && clean.toLowerCase().includes(tournamentName.trim().toLowerCase())) {
    const labelByType: Record<string, string> = {
      TOURNAMENT_CHAMPION: 'League Champion',
      TOURNAMENT_RUNNER_UP: 'League Runner-Up',
      TOURNAMENT_PARTICIPATION: 'Tournament Participation',
      GOLDEN_BOOT: 'Golden Boot',
      GOLDEN_GLOVE: 'Golden Glove',
      BEST_PLAYER: 'Player of the Tournament',
      WINNING_STREAK: 'Winning Streak',
    };
    return labelByType[type] ?? 'FC ARENA League Honour';
  }
  return clean;
}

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
            CASE
              WHEN dg.game_count > 0 THEN dg.goals_for
              WHEN side.is_home THEN result."homeScore"
              ELSE result."awayScore"
            END AS goals_for,
            CASE
              WHEN dg.game_count > 0 THEN dg.goals_against
              WHEN side.is_home THEN result."awayScore"
              ELSE result."homeScore"
            END AS goals_against
          FROM match_result_stat_events current_event
          JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
            AND m.id = current_event."matchId"
          JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
          JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
          JOIN tournaments t ON t.id = m."tournamentId"
          CROSS JOIN LATERAL (
            SELECT (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text) AS is_home
          ) side
          LEFT JOIN LATERAL (
            SELECT
              COUNT(*)::int AS game_count,
              COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userId}::text THEN (g->>'homeGoals')::int ELSE (g->>'awayGoals')::int END), 0)::int AS goals_for,
              COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userId}::text THEN (g->>'awayGoals')::int ELSE (g->>'homeGoals')::int END), 0)::int AS goals_against
            FROM jsonb_array_elements(
              CASE
                WHEN t."duoAggregateEnabled" = true AND jsonb_typeof(result."duoGames") = 'array'
                  THEN result."duoGames"
                ELSE '[]'::jsonb
              END
            ) AS g
            WHERE (g->>'homePlayerId' = ${userId}::text OR g->>'awayPlayerId' = ${userId}::text)
              AND COALESCE(g->>'homeGoals', '') ~ '^[0-9]+$'
              AND COALESCE(g->>'awayGoals', '') ~ '^[0-9]+$'
          ) dg ON true
          WHERE current_event.type = 'APPLY'
            AND m.status = 'COMPLETED'
            AND result.status = 'CONFIRMED'
            AND t.visibility IN ('PUBLIC', 'LEAGUE')
            AND (
              (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              OR (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userId}::text)
            )
        )
        SELECT
          COUNT(*)::int AS matches,
          COUNT(*) FILTER (WHERE goals_for > goals_against)::int AS wins,
          COUNT(*) FILTER (WHERE goals_for = goals_against)::int AS draws,
          COUNT(*) FILTER (WHERE goals_for < goals_against)::int AS losses,
          COALESCE(SUM(goals_for), 0)::int AS "goalsFor",
          COALESCE(SUM(goals_against), 0)::int AS "goalsAgainst"
        FROM confirmed
      `),
      this.prisma.achievement.findMany({
        where: {
          userId,
          tournament: { visibility: { in: ['PUBLIC', 'LEAGUE'] } },
        },
        orderBy: { awardedAt: 'desc' },
        take: 10,
        select: {
          id: true,
          title: true,
          type: true,
          awardedAt: true,
          tournament: {
            select: {
              visibility: true,
              name: true,
            },
          },
        },
      }),
      this.prisma.tournamentRegistrationMember.count({
        where: {
          userId,
          registration: { status: 'APPROVED' },
          tournament: { visibility: { in: ['PUBLIC', 'LEAGUE'] }, status: { not: 'CANCELLED' } },
        },
      }),
      this.prisma.$queryRaw<PlayerMatchRow[]>(Prisma.sql`
        SELECT
          m.id AS "matchId",
          CASE WHEN t.visibility = 'PUBLIC' THEN t.name ELSE 'FC ARENA League' END AS "tournamentName",
          CASE WHEN t.visibility = 'PUBLIC' THEN t.code ELSE '' END AS "tournamentCode",
          fixture."roundName" AS "roundName",
          COALESCE(result."reviewedAt", result."updatedAt") AS "confirmedAt",
          CASE
            WHEN dg.game_count > 0 THEN dg.goals_for
            WHEN side.is_home THEN result."homeScore"
            ELSE result."awayScore"
          END AS "playerScore",
          CASE
            WHEN dg.game_count > 0 THEN dg.goals_against
            WHEN side.is_home THEN result."awayScore"
            ELSE result."homeScore"
          END AS "opponentScore",
          COALESCE(opp_id."inGameName", opp_user."fullName") AS "opponentName",
          opp_player."playerCode" AS "opponentPlayerCode"
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        JOIN tournaments t ON t.id = m."tournamentId"
        CROSS JOIN LATERAL (
          SELECT (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text) AS is_home
        ) side
        LEFT JOIN LATERAL (
          SELECT
            COUNT(*)::int AS game_count,
            COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userId}::text THEN (g->>'homeGoals')::int ELSE (g->>'awayGoals')::int END), 0)::int AS goals_for,
            COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userId}::text THEN (g->>'awayGoals')::int ELSE (g->>'homeGoals')::int END), 0)::int AS goals_against,
            (ARRAY_AGG(CASE WHEN g->>'homePlayerId' = ${userId}::text THEN g->>'awayPlayerId' ELSE g->>'homePlayerId' END))[1] AS opponent_user_id
          FROM jsonb_array_elements(
            CASE
              WHEN t."duoAggregateEnabled" = true AND jsonb_typeof(result."duoGames") = 'array'
                THEN result."duoGames"
              ELSE '[]'::jsonb
            END
          ) AS g
          WHERE (g->>'homePlayerId' = ${userId}::text OR g->>'awayPlayerId' = ${userId}::text)
            AND COALESCE(g->>'homeGoals', '') ~ '^[0-9]+$'
            AND COALESCE(g->>'awayGoals', '') ~ '^[0-9]+$'
        ) dg ON true
        LEFT JOIN players opp_player ON opp_player."userId"::text = CASE
          WHEN dg.game_count = 1 AND dg.opponent_user_id IS NOT NULL THEN dg.opponent_user_id
          WHEN dg.game_count > 1 THEN NULL
          WHEN side.is_home THEN current_event.payload #>> '{away,userIds,0}'
          ELSE current_event.payload #>> '{home,userIds,0}'
        END
        LEFT JOIN player_identities opp_id ON opp_id."playerId" = opp_player.id
        LEFT JOIN users opp_user ON opp_user.id = opp_player."userId"
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND t.visibility IN ('PUBLIC', 'LEAGUE')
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
      return match.playerScore > match.opponentScore
        ? 'W'
        : match.playerScore < match.opponentScore
          ? 'L'
          : 'D';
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
          title: publicAchievementTitle(
            item.title,
            item.type,
            item.tournament?.visibility,
            item.tournament?.name,
          ),
          type: item.type,
          awardedAt: item.awardedAt.toISOString(),
        })),
        recentMatches: recentMatches.map((match) => {
          const outcome =
            match.playerScore > match.opponentScore
              ? 'W'
              : match.playerScore < match.opponentScore
                ? 'L'
                : 'D';
          return {
            matchId: match.matchId,
            tournamentName: match.tournamentName,
            tournamentCode: match.tournamentCode,
            roundName: match.roundName,
            confirmedAt: new Date(match.confirmedAt).toISOString(),
            playerScore: match.playerScore,
            opponentScore: match.opponentScore,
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
              CASE WHEN t.visibility = 'PUBLIC' THEN t.name ELSE 'FC ARENA League' END AS "tournamentName",
              CASE WHEN t.visibility = 'PUBLIC' THEN t.code ELSE '' END AS "tournamentCode",
              fixture."roundName" AS "roundName",
              COALESCE(result."reviewedAt", result."updatedAt") AS "confirmedAt",
              CASE
                WHEN dg.direct_game_count > 0 THEN dg.score_a
                ELSE result."homeScore"
              END AS "homeScore",
              CASE
                WHEN dg.direct_game_count > 0 THEN dg.score_b
                ELSE result."awayScore"
              END AS "awayScore",
              CASE
                WHEN dg.direct_game_count > 0 THEN true
                ELSE ((current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userA}::text))
              END AS "aIsHome"
            FROM match_result_stat_events current_event
            JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
              AND m.id = current_event."matchId"
            JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
            JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
            JOIN tournaments t ON t.id = m."tournamentId"
            LEFT JOIN LATERAL (
              SELECT
                COUNT(*)::int AS direct_game_count,
                COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userA}::text THEN (g->>'homeGoals')::int ELSE (g->>'awayGoals')::int END), 0)::int AS score_a,
                COALESCE(SUM(CASE WHEN g->>'homePlayerId' = ${userB}::text THEN (g->>'homeGoals')::int ELSE (g->>'awayGoals')::int END), 0)::int AS score_b
              FROM jsonb_array_elements(
                CASE
                  WHEN t."duoAggregateEnabled" = true AND jsonb_typeof(result."duoGames") = 'array'
                    THEN result."duoGames"
                  ELSE '[]'::jsonb
                END
              ) AS g
              WHERE (
                (g->>'homePlayerId' = ${userA}::text AND g->>'awayPlayerId' = ${userB}::text)
                OR (g->>'homePlayerId' = ${userB}::text AND g->>'awayPlayerId' = ${userA}::text)
              )
                AND COALESCE(g->>'homeGoals', '') ~ '^[0-9]+$'
                AND COALESCE(g->>'awayGoals', '') ~ '^[0-9]+$'
            ) dg ON true
            WHERE current_event.type = 'APPLY'
              AND m.status = 'COMPLETED'
              AND result.status = 'CONFIRMED'
              AND t.visibility IN ('PUBLIC', 'LEAGUE')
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
              AND (
                NOT (t."duoAggregateEnabled" = true AND jsonb_typeof(result."duoGames") = 'array')
                OR dg.direct_game_count > 0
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
