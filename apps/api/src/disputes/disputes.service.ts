import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FantasyService } from '../fantasy/fantasy.service.js';
import { refreshFantasyAfterResult } from '../results/fantasy-result-hook.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { Prisma } from '../generated/prisma/client.js';

import {
  randomUUID,
} from 'node:crypto';

import {
  PrismaService,
} from '../database/prisma.service.js';

import {
  MatchRealtimeService,
} from '../matches/match-realtime.service.js';

import type {
  CreateDisputeDto,
} from './dto/create-dispute.dto.js';

import type {
  ResolveDisputeDto,
} from './dto/resolve-dispute.dto.js';

interface DisputeRow {
  id: string;
  matchId: string;
  raisedByUserId: string;
  reason: string;
  evidenceUrl: string | null;
  status: string;
  resolutionNote: string | null;
  resolvedByUserId: string | null;
  resolvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  raisedByName?: string;
  raisedByPlayerCode?: string | null;
  raisedByInGameName?: string | null;
  resolvedByName?: string | null;
  tournamentName?: string;
  tournamentCode?: string;
  leagueName?: string;
  leagueId?: string;
  roundName?: string;
  fixtureCode?: string;
}

@Injectable()
export class DisputesService {
  constructor(
    private readonly prisma:
      PrismaService,

    private readonly realtime:
      MatchRealtimeService,
    @Optional() private readonly fantasy?: FantasyService,
    @Optional() private readonly authorization?: AuthorizationService,
  ) {}

  async getMatchDisputes(
    userId: string,
    matchId: string,
  ) {
    await this.assertMatchAccess(
      userId,
      matchId,
    );

    const disputes =
      await this.prisma.$queryRawUnsafe<
        DisputeRow[]
      >(
        'SELECT d.*, u."fullName" AS "raisedByName", p."playerCode" AS "raisedByPlayerCode", pi."inGameName" AS "raisedByInGameName", r."fullName" AS "resolvedByName" FROM "match_disputes" d JOIN "users" u ON u."id" = d."raisedByUserId" LEFT JOIN "players" p ON p."userId" = u."id" LEFT JOIN "player_identities" pi ON pi."playerId" = p."id" LEFT JOIN "users" r ON r."id" = d."resolvedByUserId" WHERE d."matchId" = $1::uuid ORDER BY d."createdAt" DESC',
        matchId,
      );

    return {
      success: true,

      data: {
        disputes,
      },

      error: null,
    };
  }

  async createDispute(
    userId: string,
    matchId: string,
    dto: CreateDisputeDto,
  ) {
    const access =
      await this.assertMatchAccess(
        userId,
        matchId,
      );

    if (
      !access.isParticipant &&
      !access.isAdmin
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,

        error: {
          code:
            'DISPUTE_FORBIDDEN',

          message:
            'Only match participants or a League Admin may raise a dispute.',
        },
      });
    }

    if (
      !access.match
        .confirmedResultSubmissionId
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'CONFIRMED_RESULT_REQUIRED',

          message:
            'A dispute can be raised only after a result has been confirmed.',
        },
      });
    }

    const id =
      randomUUID();

    const now =
      new Date();

    const reason =
      dto.reason.trim();

    const evidenceUrl =
      dto.evidenceUrl
        ?.trim() ||
      null;

    const inserted = await this.prisma.$transactionWithRetry(
      async (tx) => {
        const currentMatch = await tx.match.findUnique({
          where: { id: matchId },
          select: { confirmedResultSubmissionId: true },
        });

        if (!currentMatch?.confirmedResultSubmissionId) {
          throw new ConflictException({
            success: false,
            data: null,

            error: {
              code: 'CONFIRMED_RESULT_REQUIRED',
              message:
                'A dispute can be raised only after a result has been confirmed.',
            },
          });
        }

        const existing = await tx.$queryRawUnsafe<DisputeRow[]>(
          'SELECT * FROM "match_disputes" WHERE "matchId" = $1::uuid AND "raisedByUserId" = $2::uuid AND "status" = $3 LIMIT 1',
          matchId,
          userId,
          'OPEN',
        );

        if (existing.length > 0) {
          throw new ConflictException({
            success: false,
            data: null,

            error: {
              code: 'OPEN_DISPUTE_EXISTS',
              message: 'You already have an open dispute for this match.',
            },
          });
        }

        const rows = await tx.$queryRawUnsafe<DisputeRow[]>(
          'INSERT INTO "match_disputes" ("id","matchId","raisedByUserId","reason","evidenceUrl","status","createdAt","updatedAt") VALUES ($1::uuid,$2::uuid,$3::uuid,$4,$5,$6,$7,$7) RETURNING *',
          id,
          matchId,
          userId,
          reason,
          evidenceUrl,
          'OPEN',
          now,
        );

        await tx.auditLog.create({
          data: {
            actorUserId: userId,
            action: 'MATCH_DISPUTE_RAISED',
            targetType: 'MatchDispute',
            targetId: id,
            scopeType: 'LEAGUE',
            scopeId: access.match.tournament.leagueId,
            metadata: {
              matchId,
              evidenceUrl: Boolean(evidenceUrl),
            },
          },
        });

        return rows;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    refreshFantasyAfterResult(this.fantasy, access.match.tournamentId);
    this.realtime.publish(
      matchId,
      'dispute_opened',
      {
        disputeId:
          id,
      },
    );

    return {
      success: true,

      data: {
        message:
          'Dispute raised successfully. A League Admin can now review it.',

        dispute:
          inserted[0],
      },

      error: null,
    };
  }

  async getAdminDisputes(
    userId: string,
  ) {
    const baseSelect =
      'SELECT d.*, u."fullName" AS "raisedByName", p."playerCode" AS "raisedByPlayerCode", pi."inGameName" AS "raisedByInGameName", r."fullName" AS "resolvedByName", t."name" AS "tournamentName", t."code" AS "tournamentCode", l."name" AS "leagueName", l."id" AS "leagueId", f."roundName" AS "roundName", f."fixtureCode" AS "fixtureCode" FROM "match_disputes" d JOIN "matches" m ON m."id" = d."matchId" JOIN "fixtures" f ON f."id" = m."fixtureId" JOIN "tournaments" t ON t."id" = m."tournamentId" JOIN "leagues" l ON l."id" = t."leagueId" JOIN "users" u ON u."id" = d."raisedByUserId" LEFT JOIN "players" p ON p."userId" = u."id" LEFT JOIN "player_identities" pi ON pi."playerId" = p."id" LEFT JOIN "users" r ON r."id" = d."resolvedByUserId"';
    const orderBy =
      ' ORDER BY CASE WHEN d."status" = \'OPEN\' THEN 0 ELSE 1 END, d."createdAt" DESC';

    if (this.authorization && (await this.authorization.isSuperAdmin(userId))) {
      const disputes = await this.prisma.$queryRawUnsafe<DisputeRow[]>(
        `${baseSelect}${orderBy}`,
      );
      return {
        success: true,
        data: { disputes },
        error: null,
      };
    }

    const [adminRoles, tournamentRoles, scopedRoles] = await Promise.all([
      this.prisma.leagueAdmin.findMany({
        where: { userId },
        select: { leagueId: true },
      }),
      this.prisma.tournamentAdmin?.findMany
        ? this.prisma.tournamentAdmin.findMany({
            where: { userId },
            select: { tournamentId: true, role: true, permissions: true },
          })
        : Promise.resolve([]),
      this.prisma.roleAssignment?.findMany
        ? this.prisma.roleAssignment.findMany({
            where: { userId, role: 'TOURNAMENT_ADMIN' },
            select: { scopeType: true, scopeId: true },
          })
        : Promise.resolve([]),
    ]);

    const leagueIds = [
      ...new Set([
        ...adminRoles.map((role) => role.leagueId),
        ...scopedRoles
          .filter((role) => role.scopeType === 'LEAGUE')
          .map((role) => role.scopeId),
      ]),
    ];

    const tournamentIds = [
      ...new Set([
        ...tournamentRoles
          .filter(
            (role) =>
              role.role === 'OWNER' ||
              (role.permissions as string[]).some(
                (permission) =>
                  permission === 'VERIFY_SCORES' ||
                  permission === 'MANAGE_RESULTS',
              ),
          )
          .map((role) => role.tournamentId),
        ...scopedRoles
          .filter((role) => role.scopeType === 'TOURNAMENT')
          .map((role) => role.scopeId),
      ]),
    ];

    const conditions: string[] = [];
    const params: string[] = [];

    params.push(userId);
    conditions.push(`t."createdByUserId" = $${String(params.length)}::uuid`);

    if (leagueIds.length > 0) {
      const leaguePlaceholders = leagueIds
        .map((id) => {
          params.push(id);
          return '$' + String(params.length) + '::uuid';
        })
        .join(',');
      conditions.push(`t."leagueId" IN (${leaguePlaceholders})`);
    }

    if (tournamentIds.length > 0) {
      const tournamentPlaceholders = tournamentIds
        .map((id) => {
          params.push(id);
          return '$' + String(params.length) + '::uuid';
        })
        .join(',');
      conditions.push(`m."tournamentId" IN (${tournamentPlaceholders})`);
    }

    const excludedEventIds = await this.eventCampaignTournamentIds();
    const excludeClause = excludedEventIds.length > 0
      ? ` AND m."tournamentId" NOT IN (${excludedEventIds
          .map((id) => {
            params.push(id);
            return '$' + String(params.length) + '::uuid';
          })
          .join(',')})`
      : '';

    const disputes = await this.prisma.$queryRawUnsafe<DisputeRow[]>(
      `${baseSelect} WHERE (${conditions.join(' OR ')})${excludeClause}${orderBy}`,
      ...params,
    );

    return {
      success: true,
      data: { disputes },
      error: null,
    };
  }

  async resolveDispute(
    adminUserId: string,
    disputeId: string,
    dto: ResolveDisputeDto,
  ) {
    const records =
      await this.prisma.$queryRawUnsafe<
        Array<
          DisputeRow & {
            leagueId: string;
            tournamentId: string;
          }
        >
      >(
        'SELECT d.*, t."leagueId" AS "leagueId", m."tournamentId" AS "tournamentId" FROM "match_disputes" d JOIN "matches" m ON m."id" = d."matchId" JOIN "tournaments" t ON t."id" = m."tournamentId" WHERE d."id" = $1::uuid LIMIT 1',
        disputeId,
      );

    const dispute =
      records[0];

    if (!dispute) {
      throw this.disputeNotFound();
    }

    await this.assertCanManageDispute(
      adminUserId,
      dispute.leagueId,
      dispute.tournamentId,
    );

    const now =
      new Date();

    const updated = await this.prisma.$transactionWithRetry(
      async (tx) => {
        const rows = await tx.$queryRawUnsafe<DisputeRow[]>(
          'UPDATE "match_disputes" SET "status" = $1, "resolutionNote" = $2, "resolvedByUserId" = $3::uuid, "resolvedAt" = $4, "updatedAt" = $4 WHERE "id" = $5::uuid AND "status" = \'OPEN\' RETURNING *',
          dto.status,
          dto.resolutionNote.trim(),
          adminUserId,
          now,
          disputeId,
        );

        if (rows.length === 0) {
          throw new ConflictException({
            success: false,
            data: null,

            error: {
              code: 'DISPUTE_ALREADY_CLOSED',
              message: 'This dispute has already been resolved or rejected.',
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorUserId: adminUserId,
            action:
              dto.status === 'RESOLVED'
                ? 'MATCH_DISPUTE_RESOLVED'
                : 'MATCH_DISPUTE_REJECTED',
            targetType: 'MatchDispute',
            targetId: disputeId,
            scopeType: 'LEAGUE',
            scopeId: dispute.leagueId,
            beforeData: {
              status: 'OPEN',
            },
            afterData: {
              status: dto.status,
            },
            metadata: {
              matchId: dispute.matchId,
            },
          },
        });

        return rows;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.Serializable },
    );

    refreshFantasyAfterResult(this.fantasy, dispute.tournamentId);
    this.realtime.publish(
      dispute.matchId,
      'dispute_resolved',
      {
        disputeId,
        status:
          dto.status,
      },
    );

    return {
      success: true,

      data: {
        message:
          dto.status ===
          'RESOLVED'
            ? 'Dispute resolved.'
            : 'Dispute rejected.',

        dispute:
          updated[0],
      },

      error: null,
    };
  }

  private async assertMatchAccess(
    userId: string,
    matchId: string,
  ) {
    const match =
      await this.prisma.match.findUnique({
        where: {
          id: matchId,
        },

        include: {
          tournament: true,

          fixture: {
            include: {
              homeRegistration: {
                include: {
                  members: true,
                },
              },

              awayRegistration: {
                include: {
                  members: true,
                },
              },
            },
          },
        },
      });

    if (!match) {
      throw new NotFoundException({
        success: false,
        data: null,

        error: {
          code:
            'MATCH_NOT_FOUND',

          message:
            'Match could not be found.',
        },
      });
    }

    const participantUserIds = [
      ...(
        match.fixture
          .homeRegistration
          ?.members.map(
            (member) =>
              member.userId,
          ) ??
        []
      ),

      ...(
        match.fixture
          .awayRegistration
          ?.members.map(
            (member) =>
              member.userId,
          ) ??
        []
      ),
    ];

    const isParticipant =
      participantUserIds.includes(
        userId,
      );

    const isAdmin = await this.canManageDispute(
      userId,
      match.tournament.leagueId,
      match.tournamentId,
    );

    if (
      !isParticipant &&
      !isAdmin
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,

        error: {
          code:
            'MATCH_ACCESS_FORBIDDEN',

          message:
            'Only match participants or League Admins may access disputes for this match.',
        },
      });
    }

    return {
      match,
      isParticipant,
      isAdmin,
    };
  }

  private async canManageDispute(
    userId: string,
    leagueId: string,
    tournamentId: string,
  ): Promise<boolean> {
    if (this.authorization) {
      if (await this.authorization.isSuperAdmin(userId)) return true;
      if (await this.isEventCupTournament(tournamentId)) return false;
      if (await this.authorization.isLeagueAdmin(userId, leagueId)) return true;
      if (await this.authorization.hasTournamentPermission(userId, tournamentId, 'VERIFY_SCORES')) return true;
      if (await this.authorization.hasTournamentPermission(userId, tournamentId, 'MANAGE_RESULTS')) return true;
      return false;
    }

    if (await this.isEventCupTournament(tournamentId)) return false;

    const role = await this.prisma.leagueAdmin.findUnique({
      where: {
        leagueId_userId: {
          leagueId,
          userId,
        },
      },
    });

    return Boolean(role);
  }

  private async isEventCupTournament(tournamentId: string): Promise<boolean> {
    if (typeof this.prisma.eventCampaign?.findUnique !== 'function') return false;
    try {
      const campaign = await this.prisma.eventCampaign.findUnique({
        where: { tournamentId },
        select: { id: true },
      });
      return Boolean(campaign);
    } catch (error) {
      const record = error as { code?: unknown; meta?: { code?: unknown } } | null;
      if (record?.code === 'P2021' || record?.meta?.code === '42P01') return false;
      throw error;
    }
  }

  private async eventCampaignTournamentIds(): Promise<string[]> {
    if (typeof this.prisma.eventCampaign?.findMany !== 'function') return [];
    try {
      const campaigns = await this.prisma.eventCampaign.findMany({
        select: { tournamentId: true },
      });
      return campaigns.map((campaign) => campaign.tournamentId);
    } catch (error) {
      const record = error as { code?: unknown; meta?: { code?: unknown } } | null;
      if (record?.code === 'P2021' || record?.meta?.code === '42P01') return [];
      throw error;
    }
  }

  private async assertCanManageDispute(
    userId: string,
    leagueId: string,
    tournamentId: string,
  ) {
    if (!(await this.canManageDispute(userId, leagueId, tournamentId))) {
      throw new ForbiddenException({
        success: false,
        data: null,

        error: {
          code: 'LEAGUE_ADMIN_REQUIRED',
          message: 'League or Tournament Admin access is required.',
        },
      });
    }
  }

  private disputeNotFound() {
    return new NotFoundException({
      success: false,
      data: null,

      error: {
        code:
          'DISPUTE_NOT_FOUND',

        message:
          'Dispute could not be found.',
      },
    });
  }
}
