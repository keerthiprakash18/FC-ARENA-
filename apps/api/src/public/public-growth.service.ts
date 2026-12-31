import { Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import type { GrowthEventDto } from './dto/growth-event.dto.js';

interface H2hSummaryRow {
  matchId: string;
  tournamentName: string;
  tournamentCode: string;
  roundName: string;
  mode: string;
  confirmedAt: Date;
  homeScore: number;
  awayScore: number;
  aIsHome: boolean;
}

interface PlayerOpponentRow {
  playerCode: string;
  displayName: string | null;
  profileImageUrl: string | null;
  isVerified: boolean | null;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  lastPlayedAt: Date;
}

function normalizeShorthandPlayerCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase();
  const fcaShort = /^FCA-(\d{1,6})$/.exec(cleaned);
  if (fcaShort) {
    return `FCA-P-${fcaShort[1].padStart(6, '0')}`;
  }
  const fcaPShort = /^FCA-P-(\d{1,6})$/.exec(cleaned);
  if (fcaPShort) {
    return `FCA-P-${fcaPShort[1].padStart(6, '0')}`;
  }
  const digitsOnly = /^(\d{1,6})$/.exec(cleaned);
  if (digitsOnly) {
    return `FCA-P-${digitsOnly[1].padStart(6, '0')}`;
  }
  return null;
}

function isDeletedPlayerCode(code: string | null | undefined): boolean {
  return Boolean(code && /^DEL-/i.test(code.trim()));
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
    const shorthand = normalizeShorthandPlayerCode(cleaned);
    const candidates = shorthand && shorthand !== cleaned ? [cleaned, shorthand] : [cleaned];
    const select = {
      userId: true,
      playerCode: true,
      profileImageUrl: true,
      createdAt: true,
      user: {
        select: {
          fullName: true,
          status: true,
        },
      },
      identity: {
        select: {
          inGameName: true,
          isVerified: true,
        },
      },
    } as const;

    let player = await this.prisma.player.findFirst({
      where: {
        playerCode: cleaned,
        user: { status: 'ACTIVE' },
      },
      select,
    });

    if (!player && candidates.length > 1) {
      player = await this.prisma.player.findFirst({
        where: {
          playerCode: candidates[1],
          user: { status: 'ACTIVE' },
        },
        select,
      });
    }

    if (!player) {
      const inactiveMatch = await this.prisma.player.findFirst({
        where: {
          playerCode: { in: candidates },
          user: { status: { not: 'ACTIVE' } },
        },
        select: { id: true },
      });

      if (inactiveMatch || isDeletedPlayerCode(cleaned)) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'PUBLIC_PLAYER_INACTIVE',
            message: 'This player account is inactive or removed, so Head-to-Head stats are unavailable.',
          },
        });
      }

      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'PUBLIC_PLAYER_NOT_FOUND',
          message: `Player ID "${cleaned}" was not found. Use a valid FC ARENA ID like FCA-P-000002 or pick an opponent from the list.`,
        },
      });
    }

    return player;
  }

  async searchPublicPlayers(rawQuery?: string, rawLimit?: string) {
    const query = (rawQuery ?? '').trim().slice(0, 60);
    const parsedLimit = Number(rawLimit ?? 12);
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 25)
      : 12;

    if (query.length < 2) {
      return {
        success: true,
        data: { query, players: [] },
        error: null,
      };
    }

    const shorthand = normalizeShorthandPlayerCode(query);
    const orFilters: Prisma.PlayerWhereInput[] = [
      { playerCode: { contains: query, mode: 'insensitive' } },
      { identity: { is: { inGameName: { contains: query, mode: 'insensitive' } } } },
      { user: { fullName: { contains: query, mode: 'insensitive' } } },
    ];
    if (shorthand) {
      orFilters.push({ playerCode: shorthand });
    }

    const rows = await this.prisma.player.findMany({
      where: {
        user: { status: 'ACTIVE' },
        NOT: { playerCode: { startsWith: 'DEL-', mode: 'insensitive' } },
        OR: orFilters,
      },
      take,
      orderBy: [{ identity: { isVerified: 'desc' } }, { playerCode: 'asc' }],
      select: {
        playerCode: true,
        profileImageUrl: true,
        user: { select: { fullName: true } },
        identity: { select: { inGameName: true, isVerified: true } },
      },
    });

    return {
      success: true,
      data: {
        query,
        players: rows.map((row) => ({
          playerCode: row.playerCode,
          displayName: row.identity?.inGameName || row.user.fullName,
          profileImageUrl: row.profileImageUrl,
          isVerified: row.identity?.isVerified ?? false,
        })),
      },
      error: null,
    };
  }

  async listPlayerOpponents(code: string, rawQuery?: string, rawLimit?: string) {
    const player = await this.findPublicPlayer(code);
    const userId = player.userId;
    const query = (rawQuery ?? '').trim().slice(0, 60).toLowerCase();
    const parsedLimit = Number(rawLimit ?? 40);
    const take = Number.isFinite(parsedLimit)
      ? Math.min(Math.max(Math.trunc(parsedLimit), 1), 100)
      : 40;

    const rows = await this.prisma.$queryRaw<PlayerOpponentRow[]>(Prisma.sql`
      WITH pair_matches AS (
        SELECT
          m.id AS match_id,
          COALESCE(result."reviewedAt", result."updatedAt") AS confirmed_at,
          g->>'awayPlayerId' AS opponent_user_id,
          (g->>'homeGoals')::int AS goals_for,
          (g->>'awayGoals')::int AS goals_against
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        JOIN tournaments t ON t.id = m."tournamentId"
        CROSS JOIN LATERAL jsonb_array_elements(result."duoGames") AS g
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND t.visibility IN ('PUBLIC', 'LEAGUE')
          AND t.status <> 'CANCELLED'
          AND t."duoAggregateEnabled" = true
          AND jsonb_typeof(result."duoGames") = 'array'
          AND g->>'homePlayerId' = ${userId}::text
          AND COALESCE(g->>'homeGoals', '') ~ '^[0-9]+$'
          AND COALESCE(g->>'awayGoals', '') ~ '^[0-9]+$'

        UNION ALL

        SELECT
          m.id AS match_id,
          COALESCE(result."reviewedAt", result."updatedAt") AS confirmed_at,
          g->>'homePlayerId' AS opponent_user_id,
          (g->>'awayGoals')::int AS goals_for,
          (g->>'homeGoals')::int AS goals_against
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        JOIN tournaments t ON t.id = m."tournamentId"
        CROSS JOIN LATERAL jsonb_array_elements(result."duoGames") AS g
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND t.visibility IN ('PUBLIC', 'LEAGUE')
          AND t.status <> 'CANCELLED'
          AND t."duoAggregateEnabled" = true
          AND jsonb_typeof(result."duoGames") = 'array'
          AND g->>'awayPlayerId' = ${userId}::text
          AND COALESCE(g->>'homeGoals', '') ~ '^[0-9]+$'
          AND COALESCE(g->>'awayGoals', '') ~ '^[0-9]+$'

        UNION ALL

        SELECT
          m.id AS match_id,
          COALESCE(result."reviewedAt", result."updatedAt") AS confirmed_at,
          CASE
            WHEN (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              THEN current_event.payload #>> '{away,userIds,0}'
            ELSE current_event.payload #>> '{home,userIds,0}'
          END AS opponent_user_id,
          CASE
            WHEN (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              THEN result."homeScore"
            ELSE result."awayScore"
          END AS goals_for,
          CASE
            WHEN (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
              THEN result."awayScore"
            ELSE result."homeScore"
          END AS goals_against
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        JOIN tournaments t ON t.id = m."tournamentId"
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND t.visibility IN ('PUBLIC', 'LEAGUE')
          AND t.status <> 'CANCELLED'
          AND NOT (t."duoAggregateEnabled" = true AND jsonb_typeof(result."duoGames") = 'array')
          AND (
            (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
            OR (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userId}::text)
          )
      )
      SELECT
        opp_player."playerCode" AS "playerCode",
        COALESCE(opp_id."inGameName", opp_user."fullName") AS "displayName",
        opp_player."profileImageUrl" AS "profileImageUrl",
        opp_id."isVerified" AS "isVerified",
        COUNT(*)::int AS matches,
        COUNT(*) FILTER (WHERE pm.goals_for > pm.goals_against)::int AS wins,
        COUNT(*) FILTER (WHERE pm.goals_for = pm.goals_against)::int AS draws,
        COUNT(*) FILTER (WHERE pm.goals_for < pm.goals_against)::int AS losses,
        COALESCE(SUM(pm.goals_for), 0)::int AS "goalsFor",
        COALESCE(SUM(pm.goals_against), 0)::int AS "goalsAgainst",
        MAX(pm.confirmed_at) AS "lastPlayedAt"
      FROM pair_matches pm
      JOIN players opp_player ON opp_player."userId"::text = pm.opponent_user_id
      JOIN users opp_user ON opp_user.id = opp_player."userId" AND opp_user.status = 'ACTIVE'
      LEFT JOIN player_identities opp_id ON opp_id."playerId" = opp_player.id
      WHERE opp_player."userId" <> ${userId}::uuid
        AND opp_player."playerCode" NOT ILIKE 'DEL-%'
      GROUP BY opp_player."playerCode", opp_id."inGameName", opp_user."fullName", opp_player."profileImageUrl", opp_id."isVerified"
      ORDER BY COUNT(*) DESC, MAX(pm.confirmed_at) DESC
    `);

    const filtered = query
      ? rows.filter(
          (row) =>
            row.playerCode.toLowerCase().includes(query) ||
            (row.displayName ?? '').toLowerCase().includes(query),
        )
      : rows;

    return {
      success: true,
      data: {
        playerCode: player.playerCode,
        opponents: filtered.slice(0, take).map((row) => ({
          playerCode: row.playerCode,
          displayName: row.displayName || row.playerCode,
          profileImageUrl: row.profileImageUrl,
          isVerified: row.isVerified ?? false,
          matches: row.matches,
          wins: row.wins,
          draws: row.draws,
          losses: row.losses,
          goalsFor: row.goalsFor,
          goalsAgainst: row.goalsAgainst,
          lastPlayedAt: new Date(row.lastPlayedAt).toISOString(),
        })),
        totalOpponents: rows.length,
      },
      error: null,
    };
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
            AND t.status <> 'CANCELLED'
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
          CASE
            WHEN opp_user.status = 'ACTIVE' THEN COALESCE(opp_id."inGameName", opp_user."fullName")
            WHEN opp_player.id IS NOT NULL THEN 'Former Player'
            ELSE NULL
          END AS "opponentName",
          CASE
            WHEN opp_user.status = 'ACTIVE' AND opp_player."playerCode" NOT ILIKE 'DEL-%'
              THEN opp_player."playerCode"
            ELSE NULL
          END AS "opponentPlayerCode"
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
          AND t.status <> 'CANCELLED'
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
              t.mode::text AS "mode",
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
              AND t.status <> 'CANCELLED'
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
          `);

    let playerAWins = 0;
    let playerBWins = 0;
    let draws = 0;
    let playerAGoals = 0;
    let playerBGoals = 0;
    let cleanSheetsA = 0;
    let cleanSheetsB = 0;
    let biggestWinA: { scoreA: number; scoreB: number; margin: number; roundName: string; tournamentName: string } | null = null;
    let biggestWinB: { scoreA: number; scoreB: number; margin: number; roundName: string; tournamentName: string } | null = null;
    const tournamentMap = new Map<
      string,
      {
        tournamentName: string;
        tournamentCode: string;
        matches: number;
        playerAWins: number;
        playerBWins: number;
        draws: number;
        playerAGoals: number;
        playerBGoals: number;
      }
    >();

    const normalizedMeetings = meetings.map((row) => {
      const scoreA = row.aIsHome ? row.homeScore : row.awayScore;
      const scoreB = row.aIsHome ? row.awayScore : row.homeScore;
      playerAGoals += scoreA;
      playerBGoals += scoreB;
      if (scoreB === 0) cleanSheetsA += 1;
      if (scoreA === 0) cleanSheetsB += 1;

      let winnerCode: string | null = null;
      let outcomeKey: 'A' | 'B' | 'D' = 'D';
      if (scoreA > scoreB) {
        playerAWins += 1;
        winnerCode = playerA.playerCode;
        outcomeKey = 'A';
        const margin = scoreA - scoreB;
        if (!biggestWinA || margin > biggestWinA.margin || (margin === biggestWinA.margin && scoreA > biggestWinA.scoreA)) {
          biggestWinA = { scoreA, scoreB, margin, roundName: row.roundName, tournamentName: row.tournamentName };
        }
      } else if (scoreB > scoreA) {
        playerBWins += 1;
        winnerCode = playerB.playerCode;
        outcomeKey = 'B';
        const margin = scoreB - scoreA;
        if (!biggestWinB || margin > biggestWinB.margin || (margin === biggestWinB.margin && scoreB > biggestWinB.scoreB)) {
          biggestWinB = { scoreA, scoreB, margin, roundName: row.roundName, tournamentName: row.tournamentName };
        }
      } else {
        draws += 1;
      }

      const tKey = `${row.tournamentCode}::${row.tournamentName}`;
      const existing = tournamentMap.get(tKey) ?? {
        tournamentName: row.tournamentName,
        tournamentCode: row.tournamentCode,
        matches: 0,
        playerAWins: 0,
        playerBWins: 0,
        draws: 0,
        playerAGoals: 0,
        playerBGoals: 0,
      };
      existing.matches += 1;
      existing.playerAGoals += scoreA;
      existing.playerBGoals += scoreB;
      if (outcomeKey === 'A') existing.playerAWins += 1;
      else if (outcomeKey === 'B') existing.playerBWins += 1;
      else existing.draws += 1;
      tournamentMap.set(tKey, existing);

      return {
        matchId: row.matchId,
        tournamentName: row.tournamentName,
        tournamentCode: row.tournamentCode,
        roundName: row.roundName,
        mode: row.mode || 'SOLO',
        confirmedAt: new Date(row.confirmedAt).toISOString(),
        scoreA,
        scoreB,
        winnerCode,
      };
    });

    const totalMatches = meetings.length;
    const form: Array<'A' | 'B' | 'D'> = normalizedMeetings.slice(0, 5).map((m) =>
      m.scoreA > m.scoreB ? 'A' : m.scoreB > m.scoreA ? 'B' : 'D',
    );
    let streakLeader: 'A' | 'B' | 'DRAW' | null = null;
    let streakCount = 0;
    if (normalizedMeetings.length > 0) {
      const first =
        normalizedMeetings[0].scoreA > normalizedMeetings[0].scoreB
          ? 'A'
          : normalizedMeetings[0].scoreB > normalizedMeetings[0].scoreA
            ? 'B'
            : 'DRAW';
      streakLeader = first;
      for (const m of normalizedMeetings) {
        const cur = m.scoreA > m.scoreB ? 'A' : m.scoreB > m.scoreA ? 'B' : 'DRAW';
        if (cur === first) streakCount += 1;
        else break;
      }
    }

    const round1 = (val: number) => Math.round(val * 10) / 10;
    const winRateA = totalMatches > 0 ? Math.round((playerAWins / totalMatches) * 100) : 0;
    const winRateB = totalMatches > 0 ? Math.round((playerBWins / totalMatches) * 100) : 0;
    const drawRate = totalMatches > 0 ? Math.max(0, 100 - winRateA - winRateB) : 0;
    const leader: 'A' | 'B' | 'LEVEL' | null =
      totalMatches === 0
        ? null
        : playerAWins > playerBWins
          ? 'A'
          : playerBWins > playerAWins
            ? 'B'
            : 'LEVEL';

    const tournaments = [...tournamentMap.values()].sort((a, b) => b.matches - a.matches);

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
          totalMatches,
          playerAWins,
          playerBWins,
          draws,
          playerAGoals,
          playerBGoals,
        },
        insights: {
          winRateA,
          winRateB,
          drawRate,
          avgGoalsA: totalMatches > 0 ? round1(playerAGoals / totalMatches) : 0,
          avgGoalsB: totalMatches > 0 ? round1(playerBGoals / totalMatches) : 0,
          avgTotalGoals: totalMatches > 0 ? round1((playerAGoals + playerBGoals) / totalMatches) : 0,
          cleanSheetsA,
          cleanSheetsB,
          biggestWinA,
          biggestWinB,
          currentStreak: { leader: streakLeader, count: streakCount },
          form,
          leader,
        },
        tournaments,
        meetings: normalizedMeetings.slice(0, 100),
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
