import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import type { UpdateLeagueDto } from './dto/update-league.dto.js';

@Injectable()
export class LeagueManagementService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
  ) {}

  async getLeagueHome(userId: string, leagueId: string) {
    const membership = await this.prisma.leagueMember.findUnique({
      where: {
        leagueId_userId: {
          leagueId,
          userId,
        },
      },
    });
    const requesterIsSuperAdmin = await this.authorization.isSuperAdmin(userId);
    const requesterIsLeagueAdmin = requesterIsSuperAdmin || await this.authorization.isLeagueAdmin(userId, leagueId);

    if (!membership && !requesterIsLeagueAdmin) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_MEMBERSHIP_REQUIRED',
          message: 'You must be a member of this League.',
        },
      });
    }

    const league = await this.prisma.league.findUnique({
      where: {
        id: leagueId,
      },
      include: {
        creator: {
          select: {
            id: true,
            fullName: true,
            player: {
              select: {
                playerCode: true,
                identity: {
                  select: {
                    inGameName: true,
                  },
                },
              },
            },
          },
        },
        admins: {
          where: {
            userId,
          },
          select: {
            role: true,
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

    const [canManageMembers, canManageSettings] = await Promise.all([
      this.authorization.hasLeaguePermission(userId, leagueId, 'MANAGE_MEMBERS'),
      this.authorization.hasLeaguePermission(userId, leagueId, 'MANAGE_SETTINGS'),
    ]);

    return {
      success: true,
      data: {
        league: {
          id: league.id,
          name: league.name,
          code: league.code,
          logoUrl: league.logoUrl,
          description: league.description,
          region: league.region,
          rules: league.rules,
          members: league._count.members,
          maxMembers: league.maxMembers,
          pendingApplications: league._count.applications,
          canManageMembers,
          canManageSettings,
           membershipType: membership?.type ?? null,
           adminRole: league.admins[0]?.role ?? null,
           isSuperAdmin: requesterIsSuperAdmin,
          creator: {
            id: league.creator.id,
            fullName: league.creator.fullName,
            playerCode: league.creator.player?.playerCode ?? null,
            inGameName:
              league.creator.player?.identity?.inGameName ?? null,
          },
          createdAt: league.createdAt,
        },
      },
      error: null,
    };
  }

  async updateLeagueName(
    userId: string,
    leagueId: string,
    dto: UpdateLeagueDto,
  ) {
    const league = await this.prisma.league.findUnique({
      where: { id: leagueId },
      select: {
        id: true,
        name: true,
        code: true,
        updatedAt: true,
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

    if (!(await this.authorization.hasLeaguePermission(userId, leagueId, 'MANAGE_SETTINGS'))) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_SETTINGS_PERMISSION_REQUIRED',
          message:
            'Only the League owner or admins with Manage Settings permission can rename this League.',
        },
      });
    }

    const nextName = typeof dto.name === 'string' ? dto.name.trim() : '';
    if (nextName.length < 3 || nextName.length > 120) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_LEAGUE_NAME',
          message: 'League name must be between 3 and 120 characters.',
        },
      });
    }

    if (nextName === league.name) {
      return {
        success: true,
        data: {
          message: 'League name is already up to date.',
          league: {
            id: league.id,
            name: league.name,
            code: league.code,
            updatedAt: league.updatedAt,
          },
        },
        error: null,
      };
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const saved = await tx.league.update({
        where: { id: leagueId },
        data: { name: nextName },
        select: {
          id: true,
          name: true,
          code: true,
          updatedAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'LEAGUE_RENAMED',
          targetType: 'League',
          targetId: leagueId,
          scopeType: 'LEAGUE',
          scopeId: leagueId,
          beforeData: { name: league.name },
          afterData: { name: saved.name },
          metadata: { leagueId, leagueCode: saved.code },
        },
      });

      return saved;
    });

    return {
      success: true,
      data: {
        message: 'League name updated successfully.',
        league: updated,
      },
      error: null,
    };
  }

  async getMembers(
    userId: string,
    leagueId: string,
    search?: string,
  ) {
    await this.assertMember(userId, leagueId);

    const canViewPrivateIdentity = await this.authorization.isLeagueAdmin(userId, leagueId);

    const normalizedSearch = search?.trim();

    const members = await this.prisma.leagueMember.findMany({
      where: {
        leagueId,
        ...(normalizedSearch
          ? {
              user: {
                OR: [
                  {
                    fullName: {
                      contains: normalizedSearch,
                      mode: 'insensitive',
                    },
                  },
                  ...(canViewPrivateIdentity
                    ? [
                        {
                          email: {
                            contains: normalizedSearch,
                            mode: 'insensitive' as const,
                          },
                        },
                      ]
                    : []),
                  {
                    player: {
                      is: {
                        identity: {
                          is: {
                            inGameName: {
                              contains: normalizedSearch,
                              mode: 'insensitive',
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            }
          : {}),
      },
      orderBy: {
        joinedAt: 'asc',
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
                profileImageUrl: true,
                identity: {
                  select: {
                    inGameName: true,
                    gameUid: true,
                    isVerified: true,
                  },
                },
              },
            },
            leagueAdminRoles: {
              where: {
                leagueId,
              },
              select: {
                role: true,
              },
            },
          },
        },
      },
    });

    return {
      success: true,
      data: {
        members: members.map((membership) => ({
          membershipId: membership.id,
          membershipType: membership.type,
          joinedAt: membership.joinedAt,
          user: {
            id: membership.user.id,
            fullName: membership.user.fullName,
            ...(canViewPrivateIdentity
              ? {
                  email:
                    membership.user.email,
                }
              : {}),
            playerCode:
              membership.user.player?.playerCode ?? null,
            profileImageUrl:
              membership.user.player?.profileImageUrl ?? null,
            inGameName:
              membership.user.player?.identity?.inGameName ?? null,
            ...(canViewPrivateIdentity
              ? {
                  gameUid:
                    membership.user.player?.identity?.gameUid ??
                    null,
                }
              : {}),
            identityVerified:
              membership.user.player?.identity?.isVerified ?? false,
            adminRole:
              membership.user.leagueAdminRoles[0]?.role ?? null,
          },
        })),
      },
      error: null,
    };
  }

  async removeMember(
    adminUserId: string,
    leagueId: string,
    memberUserId: string,
  ) {
    await this.assertAdmin(adminUserId, leagueId);

    const league = await this.prisma.league.findUnique({
      where: {
        id: leagueId,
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

    if (league.creatorUserId === memberUserId) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_OWNER_CANNOT_BE_REMOVED',
          message: 'The League owner cannot be removed.',
        },
      });
    }

    const membership = await this.prisma.leagueMember.findUnique({
      where: {
        leagueId_userId: {
          leagueId,
          userId: memberUserId,
        },
      },
    });

    if (!membership) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_MEMBER_NOT_FOUND',
          message: 'This player is not a member of the League.',
        },
      });
    }

    await this.prisma.$transaction(async (tx) => {
      const leagueTournaments = await tx.tournament.findMany({
        where: { leagueId },
        select: { id: true },
      });
      const tournamentIds = leagueTournaments.map((item) => item.id);

      await tx.leagueAdmin.deleteMany({
        where: {
          leagueId,
          userId: memberUserId,
        },
      });
      if (tournamentIds.length > 0) {
        await tx.tournamentAdmin.deleteMany({
          where: {
            tournamentId: { in: tournamentIds },
            userId: memberUserId,
          },
        });
      }
      await tx.roleAssignment.deleteMany({
        where: {
          userId: memberUserId,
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
            userId: memberUserId,
            status: { in: ['APPROVED', 'PENDING'] },
          },
          data: {
            status: 'WITHDRAWN',
            reviewedAt: new Date(),
          },
        });
      }

      if (membership.type === 'PRIMARY') {
        const remainingMembership =
          await tx.leagueMember.findFirst({
            where: {
              userId: memberUserId,
            },
            orderBy: {
              joinedAt: 'asc',
            },
          });

        if (remainingMembership) {
          await tx.leagueMember.update({
            where: {
              id: remainingMembership.id,
            },
            data: {
              type: 'PRIMARY',
            },
          });
        }
      }
    });

    return {
      success: true,
      data: {
        message: 'League member removed successfully.',
      },
      error: null,
    };
  }

  private async assertMember(
    userId: string,
    leagueId: string,
  ): Promise<void> {
    const membership = await this.prisma.leagueMember.findUnique({
      where: {
        leagueId_userId: {
          leagueId,
          userId,
        },
      },
    });

    if (!membership && !(await this.authorization.isLeagueAdmin(userId, leagueId))) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_MEMBERSHIP_REQUIRED',
          message: 'You must be a member of this League.',
        },
      });
    }
  }

  private async assertAdmin(
    userId: string,
    leagueId: string,
  ): Promise<void> {
    if (!(await this.authorization.hasLeaguePermission(userId, leagueId, 'MANAGE_MEMBERS'))) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_ADMIN_REQUIRED',
          message:
            'You do not have permission to manage League members.',
        },
      });
    }
  }
}
