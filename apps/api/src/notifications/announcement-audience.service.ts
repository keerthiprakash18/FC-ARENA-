import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import type { CreateAnnouncementDto } from '../announcements-support/dto/create-announcement.dto.js';

export interface AnnouncementScope {
  leagueId: string | null;
  tournamentId: string | null;
  name: string;
  createdByUserId?: string;
}

const adminRole = 'TOURNAMENT_ADMIN' as const;
const LEAGUE_ANNOUNCEMENT_PERMISSIONS = ['MANAGE_SETTINGS', 'MANAGE_TOURNAMENTS', 'MANAGE_MEMBERS'] as const;
const TOURNAMENT_ANNOUNCEMENT_PERMISSIONS = [
  'MANAGE_FIXTURES',
  'MANAGE_RESULTS',
  'VERIFY_SCORES',
  'MANAGE_PARTICIPANTS',
  'MANAGE_SETTINGS',
] as const;

export function announcementNotificationsEnabled(value: unknown): boolean {
  return !value || typeof value !== 'object' || Array.isArray(value)
    || (value as Record<string, unknown>).announcements !== false;
}

@Injectable()
export class AnnouncementAudienceService {
  constructor(private readonly prisma: PrismaService, private readonly authorization: AuthorizationService) {}

  private async canPublishToLeague(userId: string, leagueId: string): Promise<boolean> {
    if (typeof this.authorization.hasLeaguePermission === 'function') {
      for (const permission of LEAGUE_ANNOUNCEMENT_PERMISSIONS) {
        if (await this.authorization.hasLeaguePermission(userId, leagueId, permission)) return true;
      }
      return false;
    }
    return this.authorization.isLeagueAdmin(userId, leagueId);
  }

  async resolvePublisherScope(userId: string, dto: CreateAnnouncementDto): Promise<AnnouncementScope> {
    const scope = dto.scope ?? 'GLOBAL';
    if (scope === 'GLOBAL') {
      if (dto.leagueId || dto.tournamentId) throw new BadRequestException('Community announcements cannot include a league or tournament.');
      if (!(await this.authorization.isSuperAdmin(userId))) throw new ForbiddenException('Choose a league or tournament you administer.');
      return { leagueId: null, tournamentId: null, name: 'FC ARENA community' };
    }
    if (scope === 'LEAGUE') {
      if (!dto.leagueId || dto.tournamentId) throw new BadRequestException('Choose one league for this announcement.');
      if (!(await this.canPublishToLeague(userId, dto.leagueId))) throw new ForbiddenException('League administrator access is required for this league.');
      const league = await this.prisma.league.findUnique({ where: { id: dto.leagueId }, select: { id: true, name: true } });
      if (!league) throw new NotFoundException('League not found.');
      return { leagueId: league.id, tournamentId: null, name: league.name };
    }
    if (scope !== 'TOURNAMENT' || !dto.tournamentId || dto.leagueId) throw new BadRequestException('Choose one tournament for this announcement.');
    const tournament = await this.prisma.tournament.findUnique({ where: { id: dto.tournamentId }, select: { id: true, leagueId: true, name: true, createdByUserId: true } });
    if (!tournament) throw new NotFoundException('Tournament not found.');
    const directTournamentAdmin = await this.prisma.tournamentAdmin.findUnique({
      where: { tournamentId_userId: { tournamentId: tournament.id, userId } },
      select: { role: true, permissions: true },
    });
    const hasDirectTournamentPermission = Boolean(
      directTournamentAdmin &&
        (directTournamentAdmin.role === 'OWNER' ||
          (Array.isArray(directTournamentAdmin.permissions) &&
            directTournamentAdmin.permissions.some((permission) =>
              (TOURNAMENT_ANNOUNCEMENT_PERMISSIONS as readonly string[]).includes(String(permission)),
            ))),
    );
    const allowed = await this.canPublishToLeague(userId, tournament.leagueId)
      || await this.authorization.canManageTournament(userId, tournament.id)
      || hasDirectTournamentPermission;
    if (!allowed) throw new ForbiddenException('Tournament administrator access is required for this tournament.');
    return { leagueId: tournament.leagueId, tournamentId: tournament.id, name: tournament.name, createdByUserId: tournament.createdByUserId };
  }

  recipientWhere(scope: AnnouncementScope): Prisma.UserWhereInput {
    if (!scope.leagueId) return { status: 'ACTIVE' };
    const admins: Prisma.UserWhereInput[] = [
      { role: 'SUPER_ADMIN' },
      { leagueAdminRoles: { some: { leagueId: scope.leagueId } } },
      { roleAssignments: { some: { role: adminRole, scopeType: 'LEAGUE', scopeId: scope.leagueId } } },
    ];
    if (!scope.tournamentId) return { status: 'ACTIVE', OR: [
      ...admins, { leagueMemberships: { some: { leagueId: scope.leagueId } } },
    ] };
    return { status: 'ACTIVE', OR: [
      ...admins,
      ...(scope.createdByUserId ? [{ id: scope.createdByUserId }] : []),
      { tournamentAdminRoles: { some: { tournamentId: scope.tournamentId } } },
      { roleAssignments: { some: { role: adminRole, scopeType: 'TOURNAMENT', scopeId: scope.tournamentId } } },
      { tournamentEntryMemberships: { some: { tournamentId: scope.tournamentId, registration: { status: 'APPROVED' } } } },
    ] };
  }

  async context(userId: string) {
    const [superAdmin, assignments] = await Promise.all([
      this.authorization.isSuperAdmin(userId),
      this.prisma.roleAssignment.findMany({ where: { userId, role: adminRole }, select: { scopeType: true, scopeId: true } }),
    ]);
    const assignedLeagues = assignments.filter(row => row.scopeType === 'LEAGUE').map(row => row.scopeId);
    const assignedTournaments = assignments.filter(row => row.scopeType === 'TOURNAMENT').map(row => row.scopeId);
    const managedLeaguesRaw = await this.prisma.league.findMany({
      where: superAdmin ? {} : { admins: { some: { userId } } },
      select: {
        id: true,
        name: true,
        ...(superAdmin
          ? {}
          : { admins: { where: { userId }, select: { role: true, permissions: true } } }),
      },
      orderBy: { name: 'asc' },
    });
    const managedLeagues = superAdmin
      ? managedLeaguesRaw.map(({ id, name }) => ({ id, name }))
      : managedLeaguesRaw
          .filter((row) =>
            (row.admins ?? []).some(
              (admin) =>
                admin.role === 'OWNER' ||
                (Array.isArray(admin.permissions) &&
                  admin.permissions.some((permission) =>
                    (LEAGUE_ANNOUNCEMENT_PERMISSIONS as readonly string[]).includes(String(permission)),
                  )),
            ),
          )
          .map(({ id, name }) => ({ id, name }));
    const managedLeagueIds = managedLeagues.map(row => row.id);
    const [managedTournamentsRaw, visibleLeagues, visibleTournaments] = await Promise.all([
      this.prisma.tournament.findMany({
        where: superAdmin ? {} : { OR: [
          { leagueId: { in: [...managedLeagueIds, ...assignedLeagues] } }, { createdByUserId: userId },
          { admins: { some: { userId } } }, { id: { in: assignedTournaments } },
        ] },
        select: {
          id: true,
          name: true,
          leagueId: true,
          createdByUserId: true,
          ...(superAdmin
            ? {}
            : { admins: { where: { userId }, select: { role: true, permissions: true } } }),
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.league.findMany({ where: superAdmin ? {} : { OR: [
        { members: { some: { userId } } }, { admins: { some: { userId } } }, { id: { in: assignedLeagues } },
      ] }, select: { id: true } }),
      this.prisma.tournament.findMany({ where: superAdmin ? {} : { OR: [
        { leagueId: { in: [...managedLeagueIds, ...assignedLeagues] } }, { createdByUserId: userId },
        { admins: { some: { userId } } }, { id: { in: assignedTournaments } },
        { registrationMembers: { some: { userId, registration: { status: 'APPROVED' } } } },
      ] }, select: { id: true } }),
    ]);
    const managedTournaments = superAdmin
      ? managedTournamentsRaw.map(({ id, name }) => ({ id, name }))
      : managedTournamentsRaw
          .filter(
            (row) =>
              managedLeagueIds.includes(row.leagueId) ||
              assignedLeagues.includes(row.leagueId) ||
              assignedTournaments.includes(row.id) ||
              row.createdByUserId === userId ||
              (row.admins ?? []).some(
                (admin) =>
                  admin.role === 'OWNER' ||
                  (Array.isArray(admin.permissions) &&
                    admin.permissions.some((permission) =>
                      (TOURNAMENT_ANNOUNCEMENT_PERMISSIONS as readonly string[]).includes(String(permission)),
                    )),
              ),
          )
          .map(({ id, name }) => ({ id, name }));
    const publishTargets = [
      ...(superAdmin ? [{ scope: 'GLOBAL' as const, id: 'GLOBAL', name: 'FC ARENA community' }] : []),
      ...managedLeagues.map(row => ({ scope: 'LEAGUE' as const, ...row })),
      ...managedTournaments.map(row => ({ scope: 'TOURNAMENT' as const, ...row })),
    ];
    const visibility: Prisma.AnnouncementWhereInput = superAdmin ? {} : { OR: [
      { leagueId: null, tournamentId: null },
      { leagueId: { in: visibleLeagues.map(row => row.id) }, tournamentId: null },
      { tournamentId: { in: visibleTournaments.map(row => row.id) } },
    ] };
    return { publishTargets, visibility };
  }

  async canDeliver(userId: string, announcementId: string | null) {
    if (!announcementId) return false;
    const announcement = await this.prisma.announcement.findUnique({ where: { id: announcementId }, select: {
      status: true, leagueId: true, tournamentId: true,
      tournament: { select: { createdByUserId: true } },
    } });
    if (!announcement || !['PUBLISHED', 'PUBLISHED_SCOPED'].includes(announcement.status)) return false;
    const recipient = await this.prisma.user.findFirst({ where: {
      ...this.recipientWhere({ ...announcement, name: '', createdByUserId: announcement.tournament?.createdByUserId }), id: userId,
    }, select: { notificationPreferences: true } });
    return Boolean(recipient && announcementNotificationsEnabled(recipient.notificationPreferences));
  }
}
