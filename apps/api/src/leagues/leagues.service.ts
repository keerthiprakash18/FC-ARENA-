import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHash, randomBytes, randomInt } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { SafetyService } from '../security/safety.service.js';
import { removeTournamentFantasyDependencies } from '../fantasy/fantasy-dependencies.js';
import type { CreateLeagueDto } from './dto/create-league.dto.js';
import type { DeleteLeagueDto } from './dto/delete-league.dto.js';
import type { DiscoverLeaguesDto } from './dto/discover-leagues.dto.js';

const LEAGUE_MEMBER_LIMIT = 1000;
const PLAYER_LEAGUE_LIMIT = 4;
const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

@Injectable()
export class LeaguesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly safetyService: SafetyService,
    private readonly authorization: AuthorizationService,
    private readonly notifications: NotificationsService,
  ) {}

  async createLeague(userId: string, dto: CreateLeagueDto) {
    const existingMemberships = await this.prisma.leagueMember.count({
      where: { userId },
    });

    if (existingMemberships >= PLAYER_LEAGUE_LIMIT) {
      throw this.leagueLimitReached();
    }

    for (let attempt = 0; attempt < 10; attempt++) {
      const code = await this.generateUniqueLeagueCode(dto.name);

      try {
        const result = await this.prisma.$transaction(
          async (tx) => {
            const membershipCount = await tx.leagueMember.count({
              where: { userId },
            });

            if (membershipCount >= PLAYER_LEAGUE_LIMIT) {
              throw this.leagueLimitReached();
            }

            const league = await tx.league.create({
              data: {
                name: dto.name.trim(),
                code,
                logoUrl: dto.logoUrl?.trim() || null,
                description: dto.description?.trim() || null,
                region: dto.region?.trim() || null,
                rules: dto.rules?.trim() || null,
                maxMembers: LEAGUE_MEMBER_LIMIT,
                creatorUserId: userId,
              },
            });

            await tx.leagueMember.create({
              data: {
                leagueId: league.id,
                userId,
                type:
                  membershipCount === 0
                    ? 'PRIMARY'
                    : 'SECONDARY',
              },
            });

            await tx.leagueAdmin.create({
              data: {
                leagueId: league.id,
                userId,
                role: 'OWNER',
              },
            });

            return league;
          },
          {
            isolationLevel: 'Serializable',
          },
        );

        return {
          success: true,
          data: {
            message: 'League created successfully.',
            league: result,
          },
          error: null,
        };
      } catch (error) {
        if (
          typeof error === 'object' &&
          error !== null &&
          'code' in error &&
          error.code === 'P2002'
        ) {
          continue;
        }

        throw error;
      }
    }

    throw new ConflictException({
      success: false,
      data: null,
      error: {
        code: 'LEAGUE_CODE_GENERATION_FAILED',
        message: 'Unable to generate a unique League Code. Try again.',
      },
    });
  }

  async getMyLeagues(userId: string) {
    const memberships = await this.prisma.leagueMember.findMany({
      where: { userId },
      orderBy: [
        {
          type: 'asc',
        },
        {
          joinedAt: 'asc',
        },
      ],
      include: {
        league: {
          include: {
            admins: {
              where: { userId },
              select: {
                role: true,
                permissions: true,
              },
            },
            _count: {
              select: {
                members: true,
                applications: {
                  where: {
                    status: 'PENDING',
                  },
                },
              },
            },
          },
        },
      },
    });

    return {
      success: true,
      data: {
        leagues: memberships.map((membership) => ({
          membershipType: membership.type,
          joinedAt: membership.joinedAt,
          adminRole: membership.league.admins[0]?.role ?? null,
          canManageMembers: membership.league.admins[0]?.role === 'OWNER' ||
            (membership.league.admins[0]?.permissions?.includes('MANAGE_MEMBERS') ?? false),
          league: {
            id: membership.league.id,
            name: membership.league.name,
            code: membership.league.code,
            logoUrl: membership.league.logoUrl,
            description: membership.league.description,
            region: membership.league.region,
            rules: membership.league.rules,
            members: membership.league._count.members,
            maxMembers: membership.league.maxMembers,
            pendingApplications:
              membership.league._count.applications,
            creatorUserId: membership.league.creatorUserId,
          },
        })),
      },
      error: null,
    };
  }

  async discoverLeagues(userId: string, dto: DiscoverLeaguesDto) {
    const page = Math.max(1, dto.page ?? 1);
    const pageSize = Math.min(50, Math.max(1, dto.pageSize ?? 10));
    const search = dto.search?.trim();
    const region = dto.region?.trim();
    const sort = dto.sort ?? 'POPULAR';

    const where = {
      discoverable: true,
      ...(search
        ? {
            OR: [
              { name: { contains: search, mode: 'insensitive' as const } },
              { description: { contains: search, mode: 'insensitive' as const } },
              {
                creator: {
                  OR: [
                    { fullName: { contains: search, mode: 'insensitive' as const } },
                    {
                      player: {
                        is: {
                          identity: {
                            is: { inGameName: { contains: search, mode: 'insensitive' as const } },
                          },
                        },
                      },
                    },
                  ],
                },
              },
            ],
          }
        : {}),
      ...(region ? { region: { contains: region, mode: 'insensitive' as const } } : {}),
    };

    const orderBy = sort === 'POPULAR'
      ? { members: { _count: 'desc' as const } }
      : sort === 'ACTIVE'
        ? { updatedAt: 'desc' as const }
        : { createdAt: 'desc' as const };

    const [total, leagues] = await Promise.all([
      this.prisma.league.count({ where }),
      this.prisma.league.findMany({
        where,
        orderBy,
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          creator: {
            select: {
              id: true,
              fullName: true,
              player: { select: { profileImageUrl: true, identity: { select: { inGameName: true } } } },
            },
          },
          members: { where: { userId }, select: { id: true } },
          applications: { where: { userId }, select: { status: true } },
          _count: {
            select: {
              members: true,
              tournaments: true,
            },
          },
        },
      }),
    ]);

    return {
      success: true,
      data: {
        leagues: leagues.map((league) => ({
          id: league.id,
          name: league.name,
          logoUrl: league.logoUrl,
          description: league.description,
          region: league.region,
          members: league._count.members,
          maxMembers: league.maxMembers,
          tournamentCount: league._count.tournaments,
          isFull: league._count.members >= league.maxMembers,
          alreadyMember: league.members.length > 0,
          applicationStatus: league.applications[0]?.status ?? null,
          creator: {
            id: league.creator.id,
            username: league.creator.player?.identity?.inGameName ?? league.creator.fullName,
            fullName: league.creator.fullName,
            profileImageUrl: league.creator.player?.profileImageUrl ?? null,
          },
          createdAt: league.createdAt,
          updatedAt: league.updatedAt,
        })),
        pagination: {
          page,
          pageSize,
          total,
          totalPages: Math.ceil(total / pageSize),
        },
      },
      error: null,
    };
  }

  async getDiscoverableLeague(userId: string, leagueId: string) {
    const league = await this.prisma.league.findFirst({
      where: { id: leagueId, discoverable: true },
      include: {
        creator: {
          select: {
            id: true,
            fullName: true,
            player: { select: { profileImageUrl: true, identity: { select: { inGameName: true } } } },
          },
        },
        members: { where: { userId }, select: { id: true } },
        applications: { where: { userId }, select: { status: true } },
        _count: { select: { members: true, tournaments: true } },
      },
    });

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_NOT_FOUND', message: 'League could not be found.' },
      });
    }

    return {
      success: true,
      data: {
        league: {
          id: league.id,
          name: league.name,
          logoUrl: league.logoUrl,
          description: league.description,
          region: league.region,
          rules: league.rules,
          members: league._count.members,
          maxMembers: league.maxMembers,
          tournamentCount: league._count.tournaments,
          alreadyMember: league.members.length > 0,
          applicationStatus: league.applications[0]?.status ?? null,
          creator: {
            username: league.creator.player?.identity?.inGameName ?? league.creator.fullName,
            fullName: league.creator.fullName,
            profileImageUrl: league.creator.player?.profileImageUrl ?? null,
          },
          createdAt: league.createdAt,
        },
      },
      error: null,
    };
  }

  async createInvite(userId: string, leagueId: string) {
    await this.authorization.assertLeaguePermission(userId, leagueId, 'MANAGE_MEMBERS');
    const token = randomBytes(24).toString('hex');
    const expiresAt = new Date(Date.now() + 7 * 86_400_000);
    await this.prisma.leagueInvite.create({
      data: { leagueId, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt },
    });
    return { success: true, data: { token, expiresAt }, error: null };
  }

  private async resolveInvite(token: string, db: Prisma.TransactionClient = this.prisma) {
    const invite = /^[a-f0-9]{48}$/.test(token)
      ? await db.leagueInvite.findUnique({
          where: { tokenHash: createHash('sha256').update(token).digest('hex') },
          select: { id: true, leagueId: true, expiresAt: true },
        })
      : null;
    if (!invite || invite.expiresAt.getTime() <= Date.now()) {
      throw new NotFoundException('This League invite is invalid or has expired.');
    }
    return invite;
  }

  async previewByCode(userId: string, rawCode: string, token?: string) {
    const code = rawCode.trim().toUpperCase();
    const invite = token ? await this.resolveInvite(token) : undefined;

    const league = await this.prisma.league.findUnique({
      where: invite ? { id: invite.leagueId } : { code },
      include: {
        _count: {
          select: {
            members: true,
          },
        },
        members: {
          where: { userId },
          select: {
            id: true,
            type: true,
          },
        },
        applications: {
          where: { userId },
          select: {
            status: true,
          },
        },
      },
    });

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_NOT_FOUND',
          message: 'No League exists with this League Code.',
        },
      });
    }

    return {
      success: true,
      data: {
        league: {
          id: league.id,
          name: league.name,
          code: invite ? null : league.code,
          logoUrl: league.logoUrl,
          description: league.description,
          region: league.region,
          members: league._count.members,
          maxMembers: league.maxMembers,
          alreadyMember: league.members.length > 0,
          applicationStatus:
            league.applications[0]?.status ?? null,
        },
      },
      error: null,
    };
  }

  async requestToJoin(userId: string, rawCode: string, token?: string) {
    const code = rawCode.trim().toUpperCase();
    const invite = token ? await this.resolveInvite(token) : undefined;

    const league = await this.prisma.league.findUnique({
      where: invite ? { id: invite.leagueId } : { code },
      include: {
        _count: {
          select: {
            members: true,
          },
        },
      },
    });

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_NOT_FOUND',
          message: 'No League exists with this League Code.',
        },
      });
    }

    if (
      await this.safetyService.isInteractionBlocked(
        userId,
        league.creatorUserId,
      )
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'USER_INTERACTION_BLOCKED',
          message:
            'This League join interaction is unavailable because one of the accounts has blocked the other.',
        },
      });
    }

    const membership = await this.prisma.leagueMember.findUnique({
      where: {
        leagueId_userId: {
          leagueId: league.id,
          userId,
        },
      },
    });

    if (membership) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'ALREADY_LEAGUE_MEMBER',
          message: 'You are already a member of this League.',
        },
      });
    }

    const membershipCount = await this.prisma.leagueMember.count({
      where: { userId },
    });

    if (membershipCount >= PLAYER_LEAGUE_LIMIT) {
      throw this.leagueLimitReached();
    }

    if (league._count.members >= league.maxMembers) {
      throw this.leagueFull(league.maxMembers);
    }

    const existingApplication =
      await this.prisma.leagueApplication.findUnique({
        where: {
          leagueId_userId: {
            leagueId: league.id,
            userId,
          },
        },
      });

    if (existingApplication?.status === 'PENDING') {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'APPLICATION_ALREADY_PENDING',
          message: 'Your League join request is already pending.',
        },
      });
    }

    // Active membership was already verified above; an APPROVED application with
    // no LeagueMember row means the player previously left or was removed.
    const application = await this.prisma.$transactionWithRetry(async tx => {
      // Resolve expiry again at submission, including after a transaction retry.
      const inviteId = token ? (await this.resolveInvite(token, tx)).id : null;
      if (existingApplication) {
        const result = await tx.leagueApplication.updateMany({
          where: {
            id: existingApplication.id,
            status: existingApplication.status,
          },
          data: {
            status: 'PENDING',
            reviewedAt: null,
            reviewedByUserId: null,
            inviteId,
          },
        });
        if (!result.count) throw new ConflictException('League application changed. Refresh and try again.');
      } else {
        const result = await tx.leagueApplication.createMany({
          data: {
            leagueId: league.id,
            userId,
            status: 'PENDING',
            inviteId,
          },
          skipDuplicates: true,
        });
        if (!result.count) throw new ConflictException('A League join request already exists.');
      }
      return tx.leagueApplication.findUniqueOrThrow({
        where: { leagueId_userId: { leagueId: league.id, userId } },
      });
    }, { isolationLevel: 'Serializable' });

    await this.notifications.notifyLeagueJoinRequest(
      application.id,
      Boolean(existingApplication),
    );

    return {
      success: true,
      data: {
        message:
          'League join request submitted. An admin must approve it.',
        application,
      },
      error: null,
    };
  }

  async requestToJoinById(userId: string, leagueId: string) {
    const league = await this.prisma.league.findFirst({
      where: { id: leagueId, discoverable: true },
      select: { code: true },
    });

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: { code: 'LEAGUE_NOT_FOUND', message: 'League could not be found.' },
      });
    }

    return this.requestToJoin(userId, league.code);
  }

  async getApplications(adminUserId: string, leagueId: string) {
    await this.authorization.assertLeaguePermission(adminUserId, leagueId, 'MANAGE_MEMBERS');

    const applications =
      await this.prisma.leagueApplication.findMany({
        where: {
          leagueId,
          status: 'PENDING',
        },
        orderBy: {
          createdAt: 'asc',
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              email: true,
              player: {
                select: {
                  playerCode: true,
                  identity: {
                    select: {
                      inGameName: true,
                      gameUid: true,
                    },
                  },
                },
              },
            },
          },
        },
      });

    return {
      success: true,
      data: {
        applications,
      },
      error: null,
    };
  }

  async approveApplication(
    adminUserId: string,
    leagueId: string,
    applicationId: string,
  ) {
    await this.authorization.assertLeaguePermission(adminUserId, leagueId, 'MANAGE_MEMBERS');
    let result;
    try {
      result = await this.prisma.$transactionWithRetry(
        async (tx) => {
          const application =
            await tx.leagueApplication.findUnique({
              where: { id: applicationId },
              include: {
                league: true,
              },
            });

          if (
            !application ||
            application.leagueId !== leagueId
          ) {
            throw new NotFoundException({
              success: false,
              data: null,
              error: {
                code: 'APPLICATION_NOT_FOUND',
                message: 'League application could not be found.',
              },
            });
          }

          if (application.status !== 'PENDING') {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'APPLICATION_NOT_PENDING',
                message: 'This application is no longer pending.',
              },
            });
          }

          const [leagueMemberCount, playerLeagueCount] =
            await Promise.all([
              tx.leagueMember.count({
                where: {
                  leagueId,
                },
              }),
              tx.leagueMember.count({
                where: {
                  userId: application.userId,
                },
              }),
            ]);

          if (
            leagueMemberCount >= application.league.maxMembers
          ) {
            throw this.leagueFull(application.league.maxMembers);
          }

          if (playerLeagueCount >= PLAYER_LEAGUE_LIMIT) {
            throw this.leagueLimitReached();
          }

          const claimed = await tx.leagueApplication.updateMany({
            where: {
              id: application.id,
              status: 'PENDING',
            },
            data: {
              status: 'APPROVED',
              reviewedAt: new Date(),
              reviewedByUserId: adminUserId,
            },
          });

          if (claimed.count === 0) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'APPLICATION_NOT_PENDING',
                message: 'This application is no longer pending.',
              },
            });
          }

          const membership = await tx.leagueMember.create({
            data: {
              leagueId,
              userId: application.userId,
              type:
                playerLeagueCount === 0
                  ? 'PRIMARY'
                  : 'SECONDARY',
            },
          });

          return membership;
        },
        {
          isolationLevel: 'Serializable',
        },
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'ALREADY_LEAGUE_MEMBER',
            message: 'This player is already a member of this League.',
          },
        });
      }
      throw error;
    }

    return {
      success: true,
      data: {
        message: 'League application approved.',
        membership: result,
      },
      error: null,
    };
  }

  async rejectApplication(
    adminUserId: string,
    leagueId: string,
    applicationId: string,
  ) {
    await this.authorization.assertLeaguePermission(adminUserId, leagueId, 'MANAGE_MEMBERS');

    const updated = await this.prisma.leagueApplication.updateMany({
      where: {
        id: applicationId,
        leagueId,
        status: 'PENDING',
      },
      data: {
        status: 'REJECTED',
        reviewedAt: new Date(),
        reviewedByUserId: adminUserId,
      },
    });

    if (updated.count === 0) {
      const existing = await this.prisma.leagueApplication.findUnique({
        where: { id: applicationId },
        select: { leagueId: true },
      });

      if (!existing || existing.leagueId !== leagueId) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'APPLICATION_NOT_FOUND',
            message: 'League application could not be found.',
          },
        });
      }

      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'APPLICATION_NOT_PENDING',
          message: 'This application is no longer pending.',
        },
      });
    }

    return {
      success: true,
      data: {
        message: 'League application rejected.',
      },
      error: null,
    };
  }

  async setPrimary(userId: string, leagueId: string) {
    await this.prisma.$transactionWithRetry(
      async (tx) => {
        const membership =
          await tx.leagueMember.findUnique({
            where: {
              leagueId_userId: {
                leagueId,
                userId,
              },
            },
          });

        if (!membership) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_MEMBERSHIP_NOT_FOUND',
              message: 'You are not a member of this League.',
            },
          });
        }

        await tx.leagueMember.updateMany({
          where: {
            userId,
            type: 'PRIMARY',
          },
          data: {
            type: 'SECONDARY',
          },
        });

        await tx.leagueMember.update({
          where: {
            id: membership.id,
          },
          data: {
            type: 'PRIMARY',
          },
        });
      },
      { isolationLevel: 'Serializable' },
    );

    return {
      success: true,
      data: {
        message: 'Primary League updated successfully.',
      },
      error: null,
    };
  }

  async deleteLeague(
    userId: string,
    leagueId: string,
    dto: DeleteLeagueDto,
  ) {
    const deletedLeague = await this.prisma.$transactionWithRetry(
      async (tx) => {
        if (typeof tx.$queryRaw === 'function') {
          await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId}::uuid FOR UPDATE`;
        }

        const league = await tx.league.findUnique({
          where: { id: leagueId },
          include: {
            members: {
              select: {
                userId: true,
                type: true,
              },
            },
            tournaments: {
              select: { id: true },
            },
            _count: {
              select: {
                tournaments: true,
                members: true,
              },
            },
          },
        });

        if (!league) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_NOT_FOUND',
              message: 'League could not be found.',
            },
          });
        }

        if (league.creatorUserId !== userId) {
          throw new ForbiddenException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_OWNER_REQUIRED',
              message: 'Only the League owner can delete this League.',
            },
          });
        }

        if (
          dto.confirmName.trim().toLocaleLowerCase() !==
          league.name.trim().toLocaleLowerCase()
        ) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_DELETE_CONFIRMATION_MISMATCH',
              message: 'League name confirmation does not match.',
            },
          });
        }

        const tournamentIds = league.tournaments.map((item) => item.id);
        for (const tournamentId of tournamentIds) {
          await removeTournamentFantasyDependencies(tx, tournamentId, userId);
        }

        if (tx.roleAssignment?.deleteMany) {
          await tx.roleAssignment.deleteMany({
            where: {
              OR: [
                { scopeType: 'LEAGUE', scopeId: leagueId },
                ...(tournamentIds.length > 0
                  ? [{ scopeType: 'TOURNAMENT' as const, scopeId: { in: tournamentIds } }]
                  : []),
              ],
            },
          });
        }

        const primaryMemberUserIds = [
          ...new Set(
            league.members
              .filter((membership) => membership.type === 'PRIMARY')
              .map((membership) => membership.userId),
          ),
        ];

        await tx.league.delete({
          where: { id: leagueId },
        });

        if (primaryMemberUserIds.length > 0) {
          if (typeof tx.$executeRaw === 'function') {
            await tx.$executeRaw`
              UPDATE "league_members" lm
              SET "type" = 'PRIMARY'
              FROM (
                SELECT DISTINCT ON ("userId") "id"
                FROM "league_members"
                WHERE "userId" = ANY(${primaryMemberUserIds}::uuid[])
                ORDER BY "userId", "joinedAt" ASC, "id" ASC
              ) ranked
              WHERE lm."id" = ranked."id"
                AND NOT EXISTS (
                  SELECT 1 FROM "league_members" existing
                  WHERE existing."userId" = lm."userId" AND existing."type" = 'PRIMARY'
                )
            `;
          } else {
            const candidates = await tx.leagueMember.findMany({
              where: { userId: { in: primaryMemberUserIds } },
              orderBy: [{ userId: 'asc' }, { joinedAt: 'asc' }],
              select: { id: true, userId: true, type: true },
            });
            const hasPrimary = new Set(
              candidates.filter((c) => c.type === 'PRIMARY').map((c) => c.userId),
            );
            const promoteIds: string[] = [];
            for (const candidate of candidates) {
              if (hasPrimary.has(candidate.userId)) continue;
              hasPrimary.add(candidate.userId);
              promoteIds.push(candidate.id);
            }
            if (promoteIds.length > 0) {
              await tx.leagueMember.updateMany({
                where: { id: { in: promoteIds } },
                data: { type: 'PRIMARY' },
              });
            }
          }
        }

        return {
          id: league.id,
          name: league.name,
          members: league._count.members,
          tournaments: league._count.tournaments,
        };
      },
      { isolationLevel: 'Serializable', timeout: 30000 },
    );

    return {
      success: true,
      data: {
        message: 'League deleted successfully.',
        deletedLeague,
      },
      error: null,
    };
  }


  async leaveLeague(userId: string, leagueId: string) {
    await this.prisma.$transactionWithRetry(
      async (tx) => {
        const league = await tx.league.findUnique({
          where: { id: leagueId },
        });

        if (!league) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_NOT_FOUND',
              message: 'League could not be found.',
            },
          });
        }

        if (league.creatorUserId === userId) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_OWNER_CANNOT_LEAVE',
              message:
                'The League owner cannot leave until ownership transfer is supported.',
            },
          });
        }

        const membership = await tx.leagueMember.findUnique({
          where: {
            leagueId_userId: {
              leagueId,
              userId,
            },
          },
        });

        if (!membership) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'LEAGUE_MEMBERSHIP_NOT_FOUND',
              message: 'You are not a member of this League.',
            },
          });
        }

        const leagueTournaments = await tx.tournament.findMany({
          where: { leagueId },
          select: { id: true },
        });
        const tournamentIds = leagueTournaments.map((item) => item.id);

        await tx.leagueAdmin.deleteMany({
          where: {
            leagueId,
            userId,
          },
        });
        if (tournamentIds.length > 0) {
          await tx.tournamentAdmin.deleteMany({
            where: {
              tournamentId: { in: tournamentIds },
              userId,
            },
          });
        }
        await tx.roleAssignment.deleteMany({
          where: {
            userId,
            OR: [
              { scopeType: 'LEAGUE', scopeId: leagueId },
              ...(tournamentIds.length > 0
                ? [{ scopeType: 'TOURNAMENT' as const, scopeId: { in: tournamentIds } }]
                : []),
            ],
          },
        });

        await tx.leagueMember.delete({
          where: {
            id: membership.id,
          },
        });

        if (tx.leagueApplication?.updateMany) {
          await tx.leagueApplication.updateMany({
            where: {
              leagueId,
              userId,
              status: { in: ['APPROVED', 'PENDING'] },
            },
            data: {
              status: 'WITHDRAWN',
              reviewedAt: new Date(),
            },
          });
        }

        if (membership.type === 'PRIMARY') {
          const remaining =
            await tx.leagueMember.findFirst({
              where: {
                userId,
              },
              orderBy: {
                joinedAt: 'asc',
              },
            });

          if (remaining) {
            await tx.leagueMember.update({
              where: {
                id: remaining.id,
              },
              data: {
                type: 'PRIMARY',
              },
            });
          }
        }
      },
      { isolationLevel: 'Serializable' },
    );

    return {
      success: true,
      data: {
        message:
          'You left the League. The League itself was not deleted.',
      },
      error: null,
    };
  }

  private async assertLeagueAdmin(
    userId: string,
    leagueId: string,
  ): Promise<void> {
    if (!(await this.authorization.isLeagueAdmin(userId, leagueId))) {
      throw this.adminRequired();
    }
  }

  private async generateUniqueLeagueCode(
    leagueName: string,
  ): Promise<string> {
    const words = leagueName
      .trim()
      .split(/\s+/)
      .filter(Boolean);

    let prefix = words
      .map((word) => word[0])
      .join('')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 3)
      .toUpperCase();

    if (prefix.length < 2) {
      prefix = leagueName
        .replace(/[^a-zA-Z0-9]/g, '')
        .slice(0, 3)
        .toUpperCase();
    }

    if (prefix.length < 2) {
      prefix = 'FCA';
    }

    for (let attempt = 0; attempt < 20; attempt++) {
      let suffix = '';

      for (let i = 0; i < 5; i++) {
        suffix +=
          CODE_ALPHABET[
            randomInt(0, CODE_ALPHABET.length)
          ];
      }

      const code = `${prefix}-${suffix}`;

      const exists = await this.prisma.league.findUnique({
        where: { code },
        select: { id: true },
      });

      if (!exists) {
        return code;
      }
    }

    throw new ConflictException({
      success: false,
      data: null,
      error: {
        code: 'LEAGUE_CODE_GENERATION_FAILED',
        message: 'Unable to generate a unique League Code.',
      },
    });
  }

  private leagueLimitReached() {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code: 'LEAGUE_LIMIT_REACHED',
        message:
          'You can join a maximum of 4 leagues. Leave one of your current leagues before joining another.',
      },
    });
  }

  private leagueFull(limit = LEAGUE_MEMBER_LIMIT) {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code: 'LEAGUE_FULL',
        message: `This League has reached its maximum capacity of ${limit} members.`,
      },
    });
  }

  private adminRequired() {
    return new ForbiddenException({
      success: false,
      data: null,
      error: {
        code: 'LEAGUE_ADMIN_REQUIRED',
        message:
          'You do not have permission to perform this League action.',
      },
    });
  }
}
