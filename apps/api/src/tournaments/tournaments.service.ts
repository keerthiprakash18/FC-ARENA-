import { loadTournamentFormatGuide } from './tournament-format-guide.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { SafetyService } from '../security/safety.service.js';
import { removeTournamentFantasyDependencies } from '../fantasy/fantasy-dependencies.js';
import type { CreateTournamentDto } from './dto/create-tournament.dto.js';
import type { DeleteTournamentDto } from './dto/delete-tournament.dto.js';
import type { UpdateTournamentSetupDto } from './dto/update-tournament-setup.dto.js';
import type { UpdateEntryLimitDto } from './dto/update-entry-limit.dto.js';
import type { UpdateTournamentWizardStepDto } from './dto/update-tournament-wizard-step.dto.js';
import type { RegisterTournamentDto } from './dto/register-tournament.dto.js';
import type { JoinSquadDto } from './dto/join-squad.dto.js';
import { assertUniqueEntryName, normalizeEntryName } from './entry-name.js';
import { memberSlotTimestamp, resolveSquadSlots, squadSlotLabel } from './team-slots.js';
import { RegistrationNotificationsService } from '../notifications/registration-notifications.service.js';
import { teamLogoLock } from './team-logo-permission.js';
import { normalizeWhatsappGroupUrl, safeWhatsappGroupUrl } from '../security/whatsapp-group-url.js';
import type { UpdateWhatsappGroupDto } from './dto/update-whatsapp-group.dto.js';
import { isPublicGlobalOrEventCupTournament } from './public-tournament-access.js';

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function entryLimitLockReason(status: string, fixtureCount: number): string | null {
  if (!['DRAFT', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(status)) {
    return 'The entry limit is locked after the Tournament starts or finishes.';
  }
  if (fixtureCount > 0) {
    return 'The entry limit is locked because fixtures have already been generated.';
  }
  return null;
}

function assertEntryLimitFits(maxEntries: number, approvedEntries: number) {
  if (maxEntries < approvedEntries) {
    throw new BadRequestException({ success: false, data: null, error: {
      code: 'ENTRY_LIMIT_BELOW_APPROVED_COUNT',
      message: `There are ${approvedEntries} approved entries. Remove an entry first or use a limit of at least ${approvedEntries}.`,
    } });
  }
}

@Injectable()
export class TournamentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorizationService:
      AuthorizationService,
    private readonly registrationNotifications?: RegistrationNotificationsService,
    @Optional() private readonly safetyService?: SafetyService,
  ) {}

  async createTournament(
    userId: string,
    leagueId: string,
    dto: CreateTournamentDto,
    studioRequestId?: string,
  ) {
    await this.authorizationService.assertLeaguePermission(userId, leagueId, 'MANAGE_TOURNAMENTS');

    const teamSize =
      dto.mode === 'SOLO'
        ? 1
        : dto.mode === 'DUO'
          ? 2
          : dto.teamSize ?? 4;

    if (studioRequestId && dto.name.trim().length < 3) throw new BadRequestException('Enter a tournament name of at least three characters.');

    const whatsappGroupUrl = normalizeWhatsappGroupUrl(dto.whatsappGroupUrl);

    if (dto.mode === 'TEAM' && !dto.teamSize) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'TEAM_SIZE_REQUIRED',
          message:
            'TEAM tournaments require a team size between 3 and 11.',
        },
      });
    }

    const code = await this.generateTournamentCode();

    const tournament = await this.prisma.$transaction(async (tx) => {
      const draftRequest = studioRequestId ? {
        action: 'TOURNAMENT_STUDIO_DRAFT_CREATED', targetType: 'TournamentStudioDraft', targetId: studioRequestId,
        scopeType: 'LEAGUE', scopeId: leagueId,
      } : undefined;
      const fingerprint = JSON.stringify(Object.entries(dto).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));
      if (draftRequest) {
        await tx.$queryRaw`SELECT id FROM leagues WHERE id = ${leagueId}::uuid FOR UPDATE`;
        const prior = await tx.auditLog.findFirst({ where: draftRequest });
        if (prior) {
          const priorData = prior.afterData as { tournamentId?: string; fingerprint?: string } | null;
          if (prior.actorUserId !== userId || priorData?.fingerprint !== fingerprint || !priorData?.tournamentId) {
            throw new ConflictException('This draft request was already used for a different tournament.');
          }
          const saved = await tx.tournament.findUnique({ where: { id: priorData.tournamentId } });
          if (!saved) throw new ConflictException('This tournament draft was deleted. Open Cup Center to start a new draft.');
          return saved;
        }
      }
      const created = await tx.tournament.create({
        data: {
        leagueId,
        createdByUserId: userId,
        name: dto.name.trim(),
        code,
        mode: dto.mode,
        // New Duo (4-game) and Team (N-game paired) tournaments aggregate individual games, while legacy results remain untouched.
        duoAggregateEnabled: dto.mode === 'DUO' || dto.mode === 'TEAM',
        duoGamesPerFixture: dto.mode === 'DUO' ? 4 : dto.mode === 'TEAM' ? teamSize : 2,

        format:
          this.resolveLegacyFormat(
            dto.competitionFormat,
            dto.format,
          ),

        competitionFormat:
          dto.competitionFormat ??
          this.resolveCompetitionFormat(
            dto.format,
          ),

        groupMode:
          ['ELITE_CUP', 'UCL_CUP'].includes(dto.competitionFormat ?? '')
            ? 'SINGLE_GROUP'
            : dto.groupMode ??
              (dto.competitionFormat ===
              'GROUP_STAGE_KNOCKOUT'
                ? 'MULTIPLE_GROUPS'
                : 'SINGLE_GROUP'),

        legType:
          ['ELITE_CUP', 'UCL_CUP'].includes(dto.competitionFormat ?? '') ||
          dto.competitionFormat === 'DOUBLE_ROUND_ROBIN'
            ? ['ELITE_CUP', 'UCL_CUP'].includes(dto.competitionFormat ?? '')
              ? 'SINGLE_LEG'
              : 'HOME_AWAY'
            : dto.legType ?? 'SINGLE_LEG',

        fixtureMode:
          dto.competitionFormat === 'CUSTOM_MANUAL'
            ? 'MANUAL'
            : ['ELITE_CUP', 'UCL_CUP'].includes(dto.competitionFormat ?? '')
              ? dto.fixtureMode === 'RANDOMIZED'
                ? 'RANDOMIZED'
                : 'AUTOMATIC'
              : dto.fixtureMode ?? 'AUTOMATIC',

        visibility:
          dto.visibility ??
          'LEAGUE',

        registrationMode:
          dto.competitionFormat === 'ELITE_CUP'
            ? 'ADMIN_ONLY'
            : dto.registrationMode ?? 'APPROVAL',

        wizardStep:
          'SETUP',

        teamSize,
        maxEntries: dto.maxEntries,

        description:
          dto.description?.trim() ||
          null,

        rules:
          dto.rules?.trim() ||
          null,

        logoUrl:
          dto.logoUrl?.trim() ||
          (dto.competitionFormat === 'UCL_CUP'
            ? '/branding/ucl-cup.svg'
            : null),

        whatsappGroupUrl,

        startAt:
          dto.startAt
            ? new Date(dto.startAt)
            : null,

        endAt:
          dto.endAt
            ? new Date(dto.endAt)
            : null,

        dailyMatchLimit:
          dto.dailyMatchLimit,

        matchesPerParticipantPerDay:
          dto.matchesPerParticipantPerDay,

        matchDurationMinutes:
          dto.matchDurationMinutes,

        resultDeadlineHours:
          dto.resultDeadlineHours,

        qualifiersPerGroup:
          dto.qualifiersPerGroup,

        playoffPairingMethod:
          dto.playoffPairingMethod,
        },
      });

      await tx.tournamentAdmin.create({
        data: {
          tournamentId: created.id,
          userId,
          role: 'OWNER',
          permissions: [
            'MANAGE_FIXTURES',
            'MANAGE_RESULTS',
            'VERIFY_SCORES',
            'MANAGE_PARTICIPANTS',
            'MANAGE_SETTINGS',
            'VIEW_REPORTS',
          ],
        },
      });

      if (draftRequest) {
        await tx.auditLog.create({ data: {
          ...draftRequest, actorUserId: userId, afterData: { tournamentId: created.id, fingerprint },
        } });
      }
      return created;
    });

    return {
      success: true,
      data: {
        message: 'Tournament created successfully.',
        tournament,
      },
      error: null,
    };
  }

  async deleteTournament(
    userId: string,
    tournamentId: string,
    dto: DeleteTournamentDto,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');

    if (
      dto.confirmName.trim().toLocaleLowerCase() !==
      tournament.name.trim().toLocaleLowerCase()
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'TOURNAMENT_DELETE_CONFIRMATION_MISMATCH',
          message:
            'Tournament name confirmation does not match.',
        },
      });
    }

    const counts =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
        select: {
          _count: {
            select: {
              registrations: true,
              fixtures: true,
              matches: true,
              groups: true,
            },
          },
        },
      });

    await this.prisma.$transactionWithRetry(async tx => {
      await tx.$queryRaw`SELECT id FROM tournaments WHERE id = ${tournamentId}::uuid FOR UPDATE`;
      await removeTournamentFantasyDependencies(tx, tournamentId, userId);
      await tx.tournament.delete({ where: { id: tournamentId } });
    }, { isolationLevel: 'Serializable', timeout: 30000 });

    return {
      success: true,
      data: {
        message:
          'Tournament deleted successfully.',
        deletedTournament: {
          id:
            tournament.id,
          name:
            tournament.name,
          registrations:
            counts?._count.registrations ?? 0,
          fixtures:
            counts?._count.fixtures ?? 0,
          matches:
            counts?._count.matches ?? 0,
          groups:
            counts?._count.groups ?? 0,
        },
      },
      error: null,
    };
  }


  async getLeagueTournaments(
    userId: string,
    leagueId: string,
  ) {
    const membership = await this.prisma.leagueMember.findUnique({
      where: { leagueId_userId: { leagueId, userId } },
      select: { id: true },
    });
    if (!membership && !(await this.authorizationService.isLeagueAdmin(userId, leagueId))) {
      await this.assertLeagueMember(userId, leagueId);
    }

    const [scopes, visibilityWhere] = await Promise.all([
      this.authorizationService.tournamentListScopes(userId),
      this.authorizationService.visibleTournamentWhere(userId, [leagueId]),
    ]);
    const [tournaments, counts, reviewable, editable] = await Promise.all([
      this.prisma.tournament.findMany({ where: { AND: [{ leagueId }, visibilityWhere] }, orderBy: { createdAt: 'desc' } }),
      this.prisma.tournamentRegistration.groupBy({
        by: ['tournamentId', 'status'],
        where: { tournament: { AND: [{ leagueId }, visibilityWhere] }, status: { in: ['APPROVED', 'PENDING'] } },
        _count: { _all: true },
      }),
      this.prisma.tournament.findMany({ where: { AND: [{ leagueId }, visibilityWhere, scopes.review] }, select: { id: true } }),
      this.prisma.tournament.findMany({ where: { AND: [{ leagueId }, visibilityWhere, scopes.settings] }, select: { id: true } }),
    ]);
    const totals = new Map<string, { approved: number; pending: number }>();
    for (const row of counts) {
      const current = totals.get(row.tournamentId) ?? { approved: 0, pending: 0 };
      if (row.status === 'APPROVED') current.approved = row._count._all;
      if (row.status === 'PENDING') current.pending = row._count._all;
      totals.set(row.tournamentId, current);
    }
    const reviewIds = new Set(reviewable.map(row => row.id));
    const editIds = new Set(editable.map(row => row.id));

    return {
      success: true,
      data: {
        tournaments: tournaments.map((tournament) => {
          const total = totals.get(tournament.id) ?? { approved: 0, pending: 0 };
          return { ...tournament, whatsappGroupUrl: undefined, approvedEntries: total.approved, pendingEntries: total.pending,
            registeredEntries: total.approved + total.pending, canManageParticipants: reviewIds.has(tournament.id),
            canManageSettings: editIds.has(tournament.id) };
        }),
      },
      error: null,
    };
  }

  async getTournament(userId: string, tournamentId: string) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
        include: {
          league: {
            select: {
              id: true,
              name: true,
              code: true,
            },
          },
          createdBy: {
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
          _count: {
            select: {
              fixtures: true,
              registrations: {
                where: {
                  status: 'APPROVED',
                },
              },
            },
          },
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    const [canManageTournament, membership] = await Promise.all([
      this.authorizationService.canManageTournament(userId, tournamentId),
      this.prisma.leagueMember.findUnique({
        where: { leagueId_userId: { leagueId: tournament.leagueId, userId } },
        select: { id: true },
      }),
    ]);

    if (!membership && !canManageTournament) {
      const canReadPublic = await isPublicGlobalOrEventCupTournament(this.prisma, tournament);
      if (!canReadPublic) {
        throw new ForbiddenException({
          success: false,
          data: null,
          error: {
            code: 'LEAGUE_MEMBERSHIP_REQUIRED',
            message: 'You must be a League member to access this Tournament.',
          },
        });
      }
    }

    await this.authorizationService.assertCanAccessTournamentVisibility(userId, tournament);

    const [
      canManageFixtures,
      canManageAdmins,
      canManageSettings,
      canManageParticipants,
      pendingEntries,
      formatGuide,
      approvedMember,
    ] = await Promise.all([
      this.authorizationService.canManageFixtures(userId, tournamentId),
      this.authorizationService.canManageTournamentAdmins(userId, tournamentId),
      this.authorizationService.canManageTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS'),
      this.authorizationService.canManageTournamentPermission(userId, tournamentId, 'MANAGE_PARTICIPANTS'),
      this.prisma.tournamentRegistration.count({ where: { tournamentId, status: 'PENDING' } }),
      loadTournamentFormatGuide(this.prisma, tournamentId),
      tournament.whatsappGroupUrl && !canManageTournament
        ? this.prisma.tournamentRegistrationMember.findFirst({
            where: {
              tournamentId,
              userId,
              registration: { status: 'APPROVED' },
            },
            select: { id: true },
          })
        : Promise.resolve(null),
    ]);
    const entryLimitLockedReason = entryLimitLockReason(tournament.status, tournament._count.fixtures);
    const whatsappGroupUrl =
      tournament.whatsappGroupUrl && (canManageTournament || Boolean(approvedMember))
        ? safeWhatsappGroupUrl(tournament.whatsappGroupUrl)
        : null;

    return {
      success: true,
      data: {
        tournament: {
          ...tournament,
          whatsappGroupUrl,
          formatGuide,
          approvedEntries:
            tournament._count.registrations,
          isLeagueMember: Boolean(membership),
          isLeagueAdmin:
            canManageTournament,
          canManageTournament,
          canManageFixtures,
          canManageAdmins,
          canManageSettings,
          canManageParticipants,
          pendingEntries,
          registeredEntries: tournament._count.registrations + pendingEntries,
          canEditEntryLimit: canManageSettings && entryLimitLockedReason === null,
          canExtendEntryLimit: canManageSettings && entryLimitLockedReason === null,
          canPrepareFixtures: canManageSettings && canManageParticipants && canManageFixtures && entryLimitLockedReason === null,
          entryLimitLockedReason,
          _count: undefined,
        },
      },
      error: null,
    };
  }

  async openRegistration(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_PARTICIPANTS');

    if (
      tournament.status !== 'DRAFT' &&
      tournament.status !== 'REGISTRATION_CLOSED'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_TOURNAMENT_STATE',
          message:
            'Registration cannot be opened from the current tournament state.',
        },
      });
    }

    const updated = await this.prisma.tournament.update({
      where: {
        id: tournament.id,
      },
      data: {
        status: 'REGISTRATION_OPEN',
        registrationOpenedAt: new Date(),
        registrationClosedAt: null,
      },
    });

    return {
      success: true,
      data: {
        message: 'Tournament registration opened.',
        tournament: updated,
      },
      error: null,
    };
  }

  async closeRegistration(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_PARTICIPANTS');

    if (tournament.status !== 'REGISTRATION_OPEN') {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'REGISTRATION_NOT_OPEN',
          message:
            'Tournament registration is not currently open.',
        },
      });
    }

    const updated = await this.prisma.tournament.update({
      where: {
        id: tournament.id,
      },
      data: {
        status: 'REGISTRATION_CLOSED',
        registrationClosedAt: new Date(),
      },
    });

    return {
      success: true,
      data: {
        message: 'Tournament registration closed.',
        tournament: updated,
      },
      error: null,
    };
  }

  async register(
    userId: string,
    tournamentId: string,
    dto: RegisterTournamentDto,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
        include: {
          league: { select: { name: true, maxMembers: true } },
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    const isGlobalHostLeague =
      typeof tournament.league?.name === 'string' &&
      tournament.league.name.trim().toUpperCase() === 'FC ARENA GLOBAL';
    const isEventCupHost =
      tournament.visibility === 'PUBLIC' &&
      typeof this.prisma.eventCampaign?.findFirst === 'function' &&
      Boolean(
        await this.prisma.eventCampaign.findFirst({
          where: { tournamentId, status: { in: ['OPEN', 'LIVE'] } },
          select: { id: true },
        }),
      );
    const allowHostLeagueAutoJoin =
      tournament.visibility === 'PUBLIC' &&
      tournament.status === 'REGISTRATION_OPEN' &&
      tournament.registrationMode !== 'ADMIN_ONLY' &&
      (isGlobalHostLeague || isEventCupHost);

    if (!allowHostLeagueAutoJoin) {
      await this.assertLeagueMember(
        userId,
        tournament.leagueId,
      );
    }

    if (tournament.visibility === 'PRIVATE') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED',
          message:
            'This tournament is private. Ask the tournament organizer to add you.',
        },
      });
    }

    if (tournament.status !== 'REGISTRATION_OPEN') {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'REGISTRATION_CLOSED',
          message:
            'Tournament registration is not currently open.',
        },
      });
    }

    if (tournament.registrationMode === 'ADMIN_ONLY') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'SELF_REGISTRATION_DISABLED',
          message:
            'This Tournament only allows admins to add entries.',
        },
      });
    }

    const currentPlayer =
      await this.prisma.player.findUnique({
        where: {
          userId,
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
            },
          },
          identity: {
            select: {
              inGameName: true,
            },
          },
        },
      });

    if (!currentPlayer) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'PLAYER_PROFILE_REQUIRED',
          message:
            'Create your FC ARENA Player profile before joining a Tournament.',
        },
      });
    }

    const isIndividualEntry =
      tournament.teamSize === 1;

    if (
      isIndividualEntry &&
      !currentPlayer.identity?.inGameName
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'IN_GAME_NAME_REQUIRED',
          message:
            'Add your Game Name to your FC ARENA profile before joining this Tournament.',
        },
      });
    }

    if (
      dto.inGameName &&
      currentPlayer.identity?.inGameName &&
      dto.inGameName
        .trim()
        .toLocaleLowerCase() !==
        currentPlayer.identity.inGameName
          .trim()
          .toLocaleLowerCase()
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'GAME_NAME_MISMATCH',
          message:
            'Game Name must match the Game Name saved in your FC ARENA profile.',
        },
      });
    }

    const playerCodes =
      isIndividualEntry
        ? [
            currentPlayer.playerCode,
          ]
        : [
            ...new Set(
              (
                dto.playerCodes ??
                []
              ).map(
                (code) =>
                  code
                    .trim()
                    .toUpperCase(),
              ),
            ),
          ];

    if (playerCodes.length !== tournament.teamSize) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_ENTRY_SIZE',
          message: `This tournament requires exactly ${tournament.teamSize} player(s) per entry.`,
        },
      });
    }

    const players =
      await this.prisma.player.findMany({
        where: {
          playerCode: {
            in: playerCodes,
          },
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              status: true,
            },
          },
          identity: {
            select: {
              inGameName: true,
            },
          },
        },
      });

    if (players.length !== playerCodes.length) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'PLAYER_NOT_FOUND',
          message:
            'One or more FC ARENA Player IDs could not be found.',
        },
      });
    }

    const playersByCode = new Map(
      players.map((player) => [player.playerCode.trim().toUpperCase(), player]),
    );
    const orderedPlayers = isIndividualEntry
      ? players
      : playerCodes
          .map((code) => playersByCode.get(code.trim().toUpperCase()))
          .filter((player): player is (typeof players)[number] => Boolean(player));

    const userIds = orderedPlayers.map((player) => player.userId);

    if (['DUO', 'TEAM'].includes(tournament.mode) &&
      players.some(player => player.user.status !== 'ACTIVE' || !player.identity?.inGameName)) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: tournament.mode === 'DUO' ? 'DUO_PLAYER_NOT_ELIGIBLE' : 'TEAM_PLAYER_NOT_ELIGIBLE',
          message: tournament.mode === 'DUO'
            ? 'Both Duo players need an active FC ARENA account and a game name saved in their profile.'
            : 'All team players need an active FC ARENA account and a game name saved in their profile.',
        },
      });
    }

    if (!userIds.includes(userId)) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'CAPTAIN_MUST_PARTICIPATE',
          message:
            'The player submitting the registration must be part of the entry.',
        },
      });
    }

    if (this.safetyService && userIds.length > 1) {
      for (let i = 0; i < userIds.length; i += 1) {
        for (let j = i + 1; j < userIds.length; j += 1) {
          if (await this.safetyService.isInteractionBlocked(userIds[i], userIds[j])) {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'USER_INTERACTION_BLOCKED',
                message: 'One or more players in this entry have blocked each other.',
              },
            });
          }
        }
      }
    }

    const leagueMemberships =
      await this.prisma.leagueMember.count({
        where: {
          leagueId:
            tournament.leagueId,

          userId: {
            in:
              userIds,
          },
        },
      });

    if (
      !allowHostLeagueAutoJoin &&
      leagueMemberships !==
      userIds.length
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'PLAYER_NOT_IN_LEAGUE',
          message:
            'Every tournament participant must be a member of this League.',
        },
      });
    }

    const existingMembers =
      await this.prisma.tournamentRegistrationMember.findMany({
        where: {
          tournamentId,

          userId: {
            in:
              userIds,
          },
        },

        select: {
          userId: true,
        },
      });

    if (
      existingMembers.length >
      0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'PLAYER_ALREADY_REGISTERED',
          message:
            'One or more players already have an active registration in this Tournament.',
        },
      });
    }

    const entryName = dto.entryName?.trim() ||
      (isIndividualEntry ? currentPlayer.identity?.inGameName ?? currentPlayer.user.fullName : null);

    const registration =
      await this.prisma.$transactionWithRetry(
        async (tx) => {
          const current = await tx.tournament.findUnique({ where: { id: tournamentId } });
          if (!current) throw this.tournamentNotFound();
          if (current.visibility === 'PRIVATE') {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED',
                message: 'This tournament is private. Ask the tournament organizer to add you.',
              },
            });
          }
          if (current.status !== 'REGISTRATION_OPEN' || current.registrationMode === 'ADMIN_ONLY') {
            throw new ConflictException({ success: false, data: null, error: {
              code: 'REGISTRATION_NOT_OPEN', message: 'Tournament registration is not currently open.',
            } });
          }
          const autoApprove = current.registrationMode === 'OPEN';
          await assertUniqueEntryName(tx, tournamentId, entryName);
          if (autoApprove) {
            const approvedCount =
              await tx.tournamentRegistration.count({
                where: {
                  tournamentId,
                  status:
                    'APPROVED',
                },
              });

            if (
              approvedCount >=
              current.maxEntries
            ) {
              throw new ConflictException({
                success: false,
                data: null,
                error: {
                  code:
                    'TOURNAMENT_FULL',
                  message:
                    'The Tournament has reached its entry limit.',
                },
              });
            }
          }

          const created =
            await tx.tournamentRegistration.create({
              data: {
                tournamentId,

                registeredByUserId:
                  tournament.mode === 'TEAM'
                    ? (userIds[0] ?? userId)
                    : userId,

                entryName,

                status:
                  autoApprove
                    ? 'APPROVED'
                    : 'PENDING',
              },
            });

          try {
            await tx.tournamentRegistrationMember.createMany({
              data:
                userIds.map(
                  (
                    memberUserId,
                    index,
                  ) => ({
                    tournamentId,
                    registrationId:
                      created.id,
                    userId:
                      memberUserId,
                    createdAt: memberSlotTimestamp(created.createdAt ?? new Date(), index),
                  }),
                ),
            });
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
                  code: 'PLAYER_ALREADY_REGISTERED',
                  message:
                    'One or more players already have an active registration in this Tournament.',
                },
              });
            }
            throw error;
          }

          if (allowHostLeagueAutoJoin && typeof tx.leagueMember?.findUnique === 'function') {
            for (const memberUserId of userIds) {
              const existingMember = await tx.leagueMember.findUnique({
                where: { leagueId_userId: { leagueId: tournament.leagueId, userId: memberUserId } },
                select: { id: true },
              });
              if (existingMember) continue;
              const [userLeagueCount, hostLeague] = await Promise.all([
                tx.leagueMember.count({ where: { userId: memberUserId } }),
                tx.league.findUnique({
                  where: { id: tournament.leagueId },
                  select: { maxMembers: true, _count: { select: { members: true } } },
                }),
              ]);
              if (!hostLeague || hostLeague._count.members >= hostLeague.maxMembers) {
                throw new ConflictException({
                  success: false,
                  data: null,
                  error: {
                    code: 'LEAGUE_FULL',
                    message: 'The host league for this tournament is full. You cannot be registered without host league membership.',
                  },
                });
              }
              if (userLeagueCount >= 4) {
                throw new ConflictException({
                  success: false,
                  data: null,
                  error: {
                    code: 'LEAGUE_LIMIT_REACHED',
                    message: 'You are already in the maximum of 4 leagues. Leave a league before joining this tournament.',
                  },
                });
              }
              await tx.leagueMember.create({
                data: {
                  leagueId: tournament.leagueId,
                  userId: memberUserId,
                  type: userLeagueCount === 0 ? 'PRIMARY' : 'SECONDARY',
                },
              });
              if (typeof tx.leagueApplication?.updateMany === 'function') {
                await tx.leagueApplication.updateMany({
                  where: { leagueId: tournament.leagueId, userId: memberUserId, status: 'PENDING' },
                  data: { status: 'APPROVED', reviewedAt: new Date() },
                });
              }
            }
          }

          return created;
        },
        {
          isolationLevel:
            'Serializable',
        },
      );

    // The committed entry remains successful even if optional notification delivery needs retry.
    await this.registrationNotifications?.notify(registration.id).catch(() => {});

    return {
      success: true,
      data: {
        message:
          registration.status === 'APPROVED'
            ? 'Tournament registration approved automatically.'
            : 'Tournament registration submitted for admin approval.',
        registration,
        whatsappGroupUrl:
          registration.status === 'APPROVED'
            ? safeWhatsappGroupUrl(tournament.whatsappGroupUrl)
            : null,
      },
      error: null,
    };
  }


  async joinSquad(
    userId: string,
    tournamentId: string,
    dto: JoinSquadDto,
  ) {
    const tournament = await this.prisma.tournament.findUnique({
      where: { id: tournamentId },
    });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    await this.assertLeagueMember(userId, tournament.leagueId);

    if (tournament.visibility === 'PRIVATE') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED',
          message: 'This tournament is private. Ask the tournament organizer to add you.',
        },
      });
    }

    if (tournament.status !== 'REGISTRATION_OPEN') {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'REGISTRATION_CLOSED',
          message: 'Tournament registration is not currently open.',
        },
      });
    }

    if (tournament.registrationMode === 'ADMIN_ONLY') {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'SELF_REGISTRATION_DISABLED',
          message: 'This Tournament only allows admins to add entries.',
        },
      });
    }

    if (tournament.teamSize <= 1) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INDIVIDUAL_SQUAD_UNSUPPORTED',
          message: 'Squad joining is only available for multi-player tournaments.',
        },
      });
    }

    const currentPlayer = await this.prisma.player.findUnique({
      where: { userId },
      include: {
        user: { select: { id: true, fullName: true, status: true } },
        identity: { select: { inGameName: true } },
      },
    });

    if (!currentPlayer) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'PLAYER_PROFILE_REQUIRED',
          message: 'Create your FC ARENA Player profile before joining a Tournament.',
        },
      });
    }

    if (currentPlayer.user.status !== 'ACTIVE' || !currentPlayer.identity?.inGameName) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: tournament.mode === 'DUO' ? 'DUO_PLAYER_NOT_ELIGIBLE' : 'TEAM_PLAYER_NOT_ELIGIBLE',
          message: tournament.mode === 'DUO'
            ? 'Both Duo players need an active FC ARENA account and a game name saved in their profile.'
            : 'Add your Game Name to your FC ARENA profile before joining a team.',
        },
      });
    }

    const trimmedName = dto.entryName?.trim() || '';
    if (!dto.registrationId && !trimmedName) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'ENTRY_NAME_REQUIRED',
          message: 'Enter a team name or choose an open squad to join.',
        },
      });
    }

    if (dto.slotIndex !== undefined && (dto.slotIndex < 0 || dto.slotIndex >= tournament.teamSize)) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_SQUAD_SLOT',
          message: `Choose a valid squad slot between 1 and ${tournament.teamSize}.`,
        },
      });
    }

    const outcome = await this.prisma.$transactionWithRetry(async (tx) => {
      const current = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!current) throw this.tournamentNotFound();
      if (current.visibility === 'PRIVATE') {
        throw new ForbiddenException({
          success: false,
          data: null,
          error: {
            code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED',
            message: 'This tournament is private. Ask the tournament organizer to add you.',
          },
        });
      }
      if (current.status !== 'REGISTRATION_OPEN' || current.registrationMode === 'ADMIN_ONLY') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_OPEN',
            message: 'Tournament registration is not currently open.',
          },
        });
      }

      const existingMembership = await tx.tournamentRegistrationMember.findFirst({
        where: { tournamentId, userId },
        select: { id: true, registrationId: true },
      });
      if (existingMembership) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'PLAYER_ALREADY_REGISTERED',
            message: 'You are already registered in a team for this Tournament.',
          },
        });
      }

      const activeEntries = await tx.tournamentRegistration.findMany({
        where: { tournamentId, status: { in: ['APPROVED', 'PENDING'] } },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        include: { members: { orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }], select: { userId: true, createdAt: true } } },
      });

      const target = dto.registrationId
        ? activeEntries.find((entry) => entry.id === dto.registrationId)
        : activeEntries.find((entry) => entry.entryName && normalizeEntryName(entry.entryName) === normalizeEntryName(trimmedName));

      if (dto.registrationId && !target) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_FOUND',
            message: 'That squad could not be found in this Tournament.',
          },
        });
      }

      if (target) {
        if (!dto.registrationId && target.status !== 'PENDING') {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'SQUAD_NOT_OPEN_FOR_SELF_JOIN',
              message: `“${target.entryName || trimmedName}” is already approved or reserved by an admin. Choose another team name or ask an organizer to add you.`,
            },
          });
        }
        if (trimmedName && target.entryName && normalizeEntryName(target.entryName) !== normalizeEntryName(trimmedName)) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'ENTRY_NAME_MISMATCH',
              message: 'Team name does not match the selected squad.',
            },
          });
        }

        if (target.members.length >= current.teamSize) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'SQUAD_FULL',
              message: `“${target.entryName || trimmedName}” already has all ${current.teamSize} players. Choose another team name or join an open squad.`,
            },
          });
        }

        const resolvedSlots = resolveSquadSlots(
          target.members,
          target.createdAt,
          target.registeredByUserId,
          current.teamSize,
        );
        const takenSlots = new Set(resolvedSlots.map((entry) => entry.slotIndex));
        let chosenSlot = dto.slotIndex;
        if (chosenSlot !== undefined) {
          if (takenSlots.has(chosenSlot)) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'SQUAD_SLOT_TAKEN',
                message: `The ${squadSlotLabel(chosenSlot, current.mode)} slot is already filled in “${target.entryName || trimmedName}”. Choose another open role.`,
              },
            });
          }
        } else {
          chosenSlot = Array.from({ length: current.teamSize }, (_, index) => index).find(
            (slot) => !takenSlots.has(slot),
          ) ?? target.members.length;
        }

        const nextCount = target.members.length + 1;
        const isComplete = nextCount >= current.teamSize;
        const shouldAutoApprove = target.status === 'PENDING' && isComplete && current.registrationMode === 'OPEN';

        if (shouldAutoApprove) {
          const approvedCount = await tx.tournamentRegistration.count({
            where: { tournamentId, status: 'APPROVED' },
          });
          if (approvedCount >= current.maxEntries) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'TOURNAMENT_FULL',
                message: 'The Tournament has reached its entry limit.',
              },
            });
          }
        }

        await tx.tournamentRegistrationMember.create({
          data: {
            tournamentId,
            registrationId: target.id,
            userId,
            createdAt: memberSlotTimestamp(target.createdAt ?? new Date(), chosenSlot),
          },
        });

        const captainPresent = target.members.some((member) => member.userId === target.registeredByUserId);
        const canClaimCaptaincy =
          target.status === 'PENDING' &&
          target.members.length === 0 &&
          !captainPresent;
        const canClaimCaptainSlot =
          target.status === 'PENDING' &&
          !captainPresent &&
          chosenSlot === 0;
        const updated = (canClaimCaptaincy || canClaimCaptainSlot || shouldAutoApprove)
          ? await tx.tournamentRegistration.update({
              where: { id: target.id },
              data: {
                ...(canClaimCaptaincy || canClaimCaptainSlot ? { registeredByUserId: userId } : {}),
                ...(shouldAutoApprove ? { status: 'APPROVED', reviewedAt: new Date() } : {}),
              },
            })
          : target;

        return {
          action: 'JOINED' as const,
          registration: updated,
          memberCount: nextCount,
          isComplete,
          autoApproved: shouldAutoApprove,
          slotIndex: chosenSlot,
        };
      }

      if (current.registrationMode === 'OPEN') {
        const approvedCount = await tx.tournamentRegistration.count({
          where: { tournamentId, status: 'APPROVED' },
        });
        if (approvedCount >= current.maxEntries) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'TOURNAMENT_FULL',
              message: 'The Tournament has reached its entry limit.',
            },
          });
        }
      }

      const initialSlot = dto.slotIndex ?? 0;
      const created = await tx.tournamentRegistration.create({
        data: {
          tournamentId,
          registeredByUserId: userId,
          entryName: trimmedName,
          // Keep forming squads in PENDING until every spot in the roster is filled.
          status: 'PENDING',
        },
      });

      await tx.tournamentRegistrationMember.create({
        data: {
          tournamentId,
          registrationId: created.id,
          userId,
          createdAt: memberSlotTimestamp(created.createdAt ?? new Date(), initialSlot),
        },
      });

      return {
        action: 'CREATED' as const,
        registration: created,
        memberCount: 1,
        isComplete: false,
        autoApproved: false,
        slotIndex: initialSlot,
      };
    }, { isolationLevel: 'Serializable' });

    if (outcome.isComplete) {
      await this.registrationNotifications?.notify(outcome.registration.id).catch(() => {});
    }

    const teamLabel = outcome.registration.entryName || 'your squad';
    const slotLabel = squadSlotLabel(outcome.slotIndex, tournament.mode);
    const remaining = Math.max(0, tournament.teamSize - outcome.memberCount);
    const message = outcome.autoApproved
      ? `Squad complete! Joined “${teamLabel}” as ${slotLabel} (${tournament.teamSize}/${tournament.teamSize}) — approved automatically.`
      : outcome.isComplete
        ? `Squad complete! Joined “${teamLabel}” as ${slotLabel} (${tournament.teamSize}/${tournament.teamSize}) — ready for admin approval.`
        : outcome.action === 'CREATED'
          ? `Squad “${teamLabel}” created as ${slotLabel} (1/${tournament.teamSize} players). Have ${remaining} more teammate(s) log in and join “${teamLabel}”.`
          : `Joined “${teamLabel}” as ${slotLabel} (${outcome.memberCount}/${tournament.teamSize} players). Waiting for ${remaining} more teammate(s).`;

    return {
      success: true,
      data: {
        message,
        registration: outcome.registration,
        whatsappGroupUrl: outcome.autoApproved
          ? safeWhatsappGroupUrl(tournament.whatsappGroupUrl)
          : null,
        memberCount: outcome.memberCount,
        teamSize: tournament.teamSize,
        isComplete: outcome.isComplete,
        slotIndex: outcome.slotIndex,
        slotLabel,
      },
      error: null,
    };
  }


  async leaveSquad(
    userId: string,
    tournamentId: string,
  ) {
    const tournament = await this.prisma.tournament.findUnique({
      where: { id: tournamentId },
      select: { id: true, leagueId: true, status: true, teamSize: true },
    });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    await this.assertLeagueMember(userId, tournament.leagueId);

    if (tournament.status !== 'REGISTRATION_OPEN') {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'REGISTRATION_CLOSED',
          message: 'You can only leave a forming squad while registration is open.',
        },
      });
    }

    if (tournament.teamSize <= 1) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INDIVIDUAL_SQUAD_UNSUPPORTED',
          message: 'Squad leave is only available for multi-player tournaments.',
        },
      });
    }

    await this.prisma.$transactionWithRetry(async (tx) => {
      const current = await tx.tournament.findUnique({
        where: { id: tournamentId },
        select: { status: true },
      });
      if (!current || current.status !== 'REGISTRATION_OPEN') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_CLOSED',
            message: 'You can only leave a forming squad while registration is open.',
          },
        });
      }

      const fixtures = await tx.fixture.count({ where: { tournamentId } });
      if (fixtures > 0) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'TOURNAMENT_TEAMS_HAVE_FIXTURES',
            message: 'Squad rosters are locked once fixtures are generated.',
          },
        });
      }

      const membership = await tx.tournamentRegistrationMember.findFirst({
        where: { tournamentId, userId },
        include: {
          registration: {
            include: {
              members: {
                orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                select: { userId: true },
              },
            },
          },
        },
      });

      if (!membership) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_FOUND',
            message: 'You are not currently part of a squad in this Tournament.',
          },
        });
      }

      if (membership.registration.status !== 'PENDING') {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'ENTRY_STATUS_NOT_EDITABLE',
            message: 'Approved entries cannot be left here. Contact a Tournament admin.',
          },
        });
      }

      await tx.tournamentRegistrationMember.delete({
        where: { id: membership.id },
      });

      const remainingMembers = membership.registration.members.filter((member) => member.userId !== userId);
      if (remainingMembers.length === 0) {
        await tx.tournamentRegistration.update({
          where: { id: membership.registration.id },
          data: { status: 'WITHDRAWN' },
        });
      } else if (membership.registration.registeredByUserId === userId) {
        await tx.tournamentRegistration.update({
          where: { id: membership.registration.id },
          data: { registeredByUserId: remainingMembers[0].userId },
        });
      }
    }, { isolationLevel: 'Serializable' });

    return {
      success: true,
      data: {
        message: 'You have left the squad.',
      },
      error: null,
    };
  }


  async getMyRegistration(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id:
            tournamentId,
        },

        select: {
          id: true,
          leagueId:
            true,
          visibility: true,
          createdByUserId: true,
          mode: true,
          teamSize: true,
          status: true,
          allowActiveTeamLogoEdits: true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    const membership = await this.prisma.leagueMember.findUnique({ where: { leagueId_userId: { leagueId: tournament.leagueId, userId } } });
    if (!membership && !(await this.authorizationService.canManageTournament(userId, tournamentId))) {
      await this.assertLeagueMember(userId, tournament.leagueId);
    }

    await this.authorizationService.assertCanAccessTournamentVisibility(userId, tournament);

    const registration =
      await this.prisma.tournamentRegistration.findFirst({
        where: {
          tournamentId,

          OR: [
            {
              registeredByUserId:
                userId,
            },
            {
              members: {
                some: {
                  userId,
                },
              },
            },
          ],
        },

        orderBy: {
          createdAt:
            'desc',
        },

        include: {
          registeredBy: {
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

          members: {
            orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
            include: {
              user: {
                select: {
                  id:
                    true,
                  fullName:
                    true,

                  player: {
                    select: {
                      playerCode:
                        true,

                      identity: {
                        select: {
                          inGameName:
                            true,
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      });

    const [fixtureCount, canManageSettings] = registration ? await Promise.all([
      this.prisma.fixture.count({ where: { tournamentId } }),
      this.authorizationService.canManageTournamentPermission(userId, tournamentId, 'MANAGE_SETTINGS'),
    ]) : [0, false];
    const logoLock = registration && teamLogoLock(tournament, registration, userId, canManageSettings);
    const canEdit = Boolean(
      registration &&
      ['PENDING', 'APPROVED'].includes(registration.status) &&
      registration.registeredByUserId === userId &&
      registration.members.some(member => member.userId === userId) &&
      !['COMPLETED', 'CANCELLED'].includes(tournament.status),
    );
    const canEditRoster = canEdit && fixtureCount === 0 &&
      ['DRAFT', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED'].includes(tournament.status);
    const editLockReason = registration
      ? registration.status === 'REJECTED'
        ? 'Rejected registrations must be submitted again.'
        : ['COMPLETED', 'CANCELLED'].includes(tournament.status)
            ? 'This Tournament has ended. Entry details are read-only.'
            : null
      : null;

    const decoratedRegistration = registration
      ? {
          ...registration,
          members: resolveSquadSlots(
            registration.members,
            registration.createdAt,
            registration.registeredByUserId,
            tournament.teamSize,
          ).map(({ member, slotIndex }) => ({
            ...member,
            slotIndex,
            slotLabel: squadSlotLabel(slotIndex, tournament.mode),
          })),
        }
      : null;

    return {
      success: true,

      data: {
        registration: decoratedRegistration,
        canEdit,
        canEditRoster,
        canManageLogo: Boolean(registration && !logoLock),
        logoLockReason: logoLock?.message ?? null,
        editLockReason,
      },

      error: null,
    };
  }


  async getRegistrations(
    userId: string,
    tournamentId: string,
  ) {
    const tournament = await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_PARTICIPANTS');

    const registrations =
      await this.prisma.tournamentRegistration.findMany({
        where: {
          tournamentId,
        },
        orderBy: {
          createdAt: 'asc',
        },
        include: {
          registeredBy: {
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
          members: {
            orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
            include: {
              user: {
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
            },
          },
        },
      });

    return {
      success: true,
      data: {
        registrations: registrations.map((registration) => ({
          ...registration,
          members: resolveSquadSlots(
            registration.members,
            registration.createdAt,
            registration.registeredByUserId,
            tournament.teamSize,
          ).map(({ member, slotIndex }) => ({
            ...member,
            slotIndex,
            slotLabel: squadSlotLabel(slotIndex, tournament.mode),
          })),
        })),
      },
      error: null,
    };
  }

  async approveRegistration(
    adminUserId: string,
    tournamentId: string,
    registrationId: string,
  ) {
    await this.getTournamentForAdmin(adminUserId, tournamentId, 'MANAGE_PARTICIPANTS');

    const result = await this.prisma.$transaction(
      async (tx) => {
        const registration =
          await tx.tournamentRegistration.findUnique({
            where: {
              id: registrationId,
            },
            include: {
              members: {
                select: {
                  userId: true,
                },
              },
            },
          });

        if (
          !registration ||
          registration.tournamentId !== tournamentId
        ) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'REGISTRATION_NOT_FOUND',
              message:
                'Tournament registration could not be found.',
            },
          });
        }

        if (registration.status !== 'PENDING') {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'REGISTRATION_NOT_PENDING',
              message:
                'This registration is no longer pending.',
            },
          });
        }

        await assertUniqueEntryName(tx, tournamentId, registration.entryName, registration.id);

        const tournament =
          await tx.tournament.findUniqueOrThrow({
            where: {
              id: tournamentId,
            },
          });

        if (tournament.teamSize > 1) {
          const memberCount = registration.members?.length ?? await tx.tournamentRegistrationMember.count({
            where: { registrationId: registration.id },
          });
          if (memberCount !== tournament.teamSize) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'INCOMPLETE_SQUAD',
                message: `This squad has ${memberCount} of ${tournament.teamSize} players. All ${tournament.teamSize} players must join before approval.`,
              },
            });
          }
        }

        const approvedCount =
          await tx.tournamentRegistration.count({
            where: {
              tournamentId,
              status: 'APPROVED',
            },
          });

        if (approvedCount >= tournament.maxEntries) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'TOURNAMENT_FULL',
              message:
                'The tournament has reached its entry limit.',
            },
          });
        }

        return tx.tournamentRegistration.update({
          where: {
            id: registration.id,
          },
          data: {
            status: 'APPROVED',
            reviewedByUserId: adminUserId,
            reviewedAt: new Date(),
          },
        });
      },
      {
        isolationLevel: 'Serializable',
      },
    );

    await this.registrationNotifications?.notify(registrationId).catch(() => {});
    return {
      success: true,
      data: {
        message: 'Tournament registration approved.',
        registration: result,
      },
      error: null,
    };
  }

  async rejectRegistration(
    adminUserId: string,
    tournamentId: string,
    registrationId: string,
  ) {
    await this.getTournamentForAdmin(adminUserId, tournamentId, 'MANAGE_PARTICIPANTS');

    const memberUserIds = await this.prisma.$transaction(async (tx) => {
      const registration = await tx.tournamentRegistration.findUnique({
        where: { id: registrationId },
        include: { members: { select: { userId: true } } },
      });

      if (!registration || registration.tournamentId !== tournamentId) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_FOUND',
            message: 'Tournament registration could not be found.',
          },
        });
      }

      const ids = registration.members.map((member) => member.userId);
      const updated = await tx.tournamentRegistration.updateMany({
        where: {
          id: registrationId,
          tournamentId,
          status: 'PENDING',
        },
        data: {
          status: 'REJECTED',
          notificationMemberIds: ids,
          reviewedByUserId: adminUserId,
          reviewedAt: new Date(),
        },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_PENDING',
            message: 'This registration is no longer pending.',
          },
        });
      }

      await tx.tournamentRegistrationMember.deleteMany({
        where: { registrationId },
      });
      return ids;
    });

    await this.registrationNotifications?.notify(registrationId, memberUserIds).catch(() => {});
    return {
      success: true,
      data: {
        message: 'Tournament registration rejected.',
      },
      error: null,
    };
  }


  async getTournamentWizard(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');

    return {
      success: true,

      data: {
        tournamentId:
          tournament.id,

        currentStep:
          tournament.wizardStep,

        steps:
          this.buildWizardSteps(
            tournament,
          ),

        configuration: {
          competitionFormat:
            tournament.competitionFormat,

          groupMode:
            tournament.groupMode,

          legType:
            tournament.legType,

          fixtureMode:
            tournament.fixtureMode,

          visibility:
            tournament.visibility,

          registrationMode:
            tournament.registrationMode,

          maxEntries:
            tournament.maxEntries,

          qualifiersPerGroup:
            tournament.qualifiersPerGroup,

          playoffFormat:
            tournament.playoffFormat,

          playoffSource:
            tournament.playoffSource,

          playoffSeedingBasis:
            tournament.playoffSeedingBasis,

          playoffQualifiersTotal:
            tournament.playoffQualifiersTotal,

          avoidSameGroupEarly:
            tournament.avoidSameGroupEarly,

          startAt:
            tournament.startAt,

          endAt:
            tournament.endAt,

          publishedAt:
            tournament.publishedAt,
        },
      },

      error: null,
    };
  }


  async updateEntryLimit(userId: string, tournamentId: string, dto: UpdateEntryLimitDto) {
    await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');

    const limits = await this.prisma.$transactionWithRetry(async (tx) => {
      const current = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!current) throw this.tournamentNotFound();

      const fixtureCount = await tx.fixture.count({ where: { tournamentId } });
      const reason = entryLimitLockReason(current.status, fixtureCount);
      if (reason) {
        throw new ConflictException({ success: false, data: null,
          error: { code: 'TOURNAMENT_ENTRY_LIMIT_LOCKED', message: reason } });
      }
      const approvedEntries = await tx.tournamentRegistration.count({ where: { tournamentId, status: 'APPROVED' } });
      assertEntryLimitFits(dto.maxEntries, approvedEntries);
      if (dto.maxEntries !== current.maxEntries) {
        await tx.tournament.update({ where: { id: tournamentId }, data: { maxEntries: dto.maxEntries } });
      }
      return { previousMaxEntries: current.maxEntries, maxEntries: dto.maxEntries };
    }, { isolationLevel: 'Serializable' });

    return { success: true, data: { ...limits,
      message: limits.previousMaxEntries === limits.maxEntries
        ? 'The entry limit is unchanged.'
        : `Entry limit updated from ${limits.previousMaxEntries} to ${limits.maxEntries}.`,
    }, error: null };
  }

  async updateTeamLogoPermission(userId: string, tournamentId: string, allowActiveTeamLogoEdits: boolean) {
    await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');
    await this.prisma.$transactionWithRetry(async tx => {
      const tournament = await tx.tournament.findUnique({
        where: { id: tournamentId },
        select: { status: true, allowActiveTeamLogoEdits: true },
      });
      if (!tournament) throw this.tournamentNotFound();
      if (tournament.status === 'COMPLETED' || tournament.status === 'CANCELLED') {
        throw new ConflictException('This tournament has ended. Team logo permissions are read-only.');
      }
      if (tournament.allowActiveTeamLogoEdits === allowActiveTeamLogoEdits) return;

      await tx.tournament.update({ where: { id: tournamentId }, data: { allowActiveTeamLogoEdits } });
      await tx.auditLog.create({ data: {
        actorUserId: userId,
        action: 'TOURNAMENT_TEAM_LOGO_PERMISSION_UPDATED',
        targetType: 'Tournament',
        targetId: tournamentId,
        scopeType: 'TOURNAMENT',
        scopeId: tournamentId,
        beforeData: { allowActiveTeamLogoEdits: tournament.allowActiveTeamLogoEdits },
        afterData: { allowActiveTeamLogoEdits },
      } });
    }, { isolationLevel: 'Serializable' });

    return { success: true, data: { allowActiveTeamLogoEdits }, error: null };
  }

  async updateWhatsappGroupUrl(
    userId: string,
    tournamentId: string,
    dto: UpdateWhatsappGroupDto,
  ) {
    const tournament = await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');
    if (tournament.status === 'CANCELLED') {
      throw new ConflictException('Cancelled tournaments are read-only.');
    }
    const whatsappGroupUrl = normalizeWhatsappGroupUrl(dto.whatsappGroupUrl);
    await this.prisma.$transactionWithRetry(async (tx) => {
      const current = await tx.tournament.findUnique({
        where: { id: tournamentId },
        select: { status: true, whatsappGroupUrl: true },
      });
      if (!current) throw this.tournamentNotFound();
      if (current.status === 'CANCELLED') {
        throw new ConflictException('Cancelled tournaments are read-only.');
      }
      if (current.whatsappGroupUrl === whatsappGroupUrl) return;
      await tx.tournament.update({
        where: { id: tournamentId },
        data: { whatsappGroupUrl },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: userId,
          action: 'TOURNAMENT_WHATSAPP_GROUP_UPDATED',
          targetType: 'Tournament',
          targetId: tournamentId,
          scopeType: 'TOURNAMENT',
          scopeId: tournamentId,
          beforeData: { configured: Boolean(current.whatsappGroupUrl) },
          afterData: { configured: Boolean(whatsappGroupUrl) },
        },
      });
    }, { isolationLevel: 'Serializable' });

    return {
      success: true,
      data: {
        whatsappGroupUrl,
        message: whatsappGroupUrl
          ? 'WhatsApp group link saved.'
          : 'WhatsApp group link removed.',
      },
      error: null,
    };
  }

  async prepareFixtures(userId: string, tournamentId: string) {
    await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');
    await this.authorizationService.assertCanManageTournamentPermission(userId, tournamentId, 'MANAGE_PARTICIPANTS');
    await this.authorizationService.assertCanManageFixtures(userId, tournamentId);

    const prepared = await this.prisma.$transactionWithRetry(async tx => {
      const current = await tx.tournament.findUnique({ where: { id: tournamentId } });
      if (!current) throw this.tournamentNotFound();
      const [fixtures, approvedEntries, pendingEntries] = await Promise.all([
        tx.fixture.count({ where: { tournamentId } }),
        tx.tournamentRegistration.count({ where: { tournamentId, status: 'APPROVED' } }),
        tx.tournamentRegistration.count({ where: { tournamentId, status: 'PENDING' } }),
      ]);
      if (entryLimitLockReason(current.status, fixtures)) {
        throw new ConflictException({ success: false, data: null, error: {
          code: 'TOURNAMENT_FIXTURE_SETUP_LOCKED',
          message: 'Fixture setup is only available before fixtures are generated and before the Tournament starts.',
        } });
      }
      if (approvedEntries < 2) {
        throw new ConflictException({ success: false, data: null, error: {
          code: 'NOT_ENOUGH_TEAMS', message: 'At least two approved teams are required to create fixtures.',
        } });
      }
      if (pendingEntries > 0) {
        throw new ConflictException({ success: false, data: null, error: {
          code: 'PENDING_REGISTRATIONS_EXIST',
          message: `Review the ${pendingEntries} pending registration(s) before creating fixtures.`,
        } });
      }
      const nextStep = current.groupMode === 'MULTIPLE_GROUPS' ? 'GROUPS' as const : 'FIXTURE_SETTINGS' as const;
      await tx.tournament.update({ where: { id: tournamentId }, data: {
        status: 'REGISTRATION_CLOSED',
        registrationClosedAt: current.registrationClosedAt ?? new Date(),
        wizardStep: nextStep,
      } });
      return { approvedEntries, maxEntries: current.maxEntries, nextStep };
    }, { isolationLevel: 'Serializable' });

    return { success: true, data: { ...prepared,
      message: `Registration closed. Continue with ${prepared.approvedEntries} approved teams.`,
    }, error: null };
  }

  async updateTournamentSetup(
    userId: string,
    tournamentId: string,
    dto: UpdateTournamentSetupDto,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');

    if (
      tournament.status !==
      'DRAFT'
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'TOURNAMENT_SETUP_LOCKED',

          message:
            'Tournament setup can only be edited while the Tournament is in Draft.',
        },
      });
    }

    const competitionFormat =
      dto.competitionFormat ??
      tournament.competitionFormat;

    const groupMode =
      ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
        ? 'SINGLE_GROUP'
        : (dto.groupMode ?? tournament.groupMode);

    const startAt =
      dto.startAt
        ? new Date(
            dto.startAt,
          )
        : tournament.startAt;

    const endAt =
      dto.endAt
        ? new Date(
            dto.endAt,
          )
        : tournament.endAt;

    if (
      startAt &&
      endAt &&
      endAt.getTime() <
        startAt.getTime()
    ) {
      throw new BadRequestException({
        success: false,
        data: null,

        error: {
          code:
            'INVALID_TOURNAMENT_DATES',

          message:
            'Tournament end date cannot be earlier than the start date.',
        },
      });
    }

    const nextMode =
      dto.mode ??
      tournament.mode;

    const teamSize =
      nextMode ===
      'SOLO'
        ? 1
        : nextMode ===
            'DUO'
          ? 2
          : dto.teamSize ??
            tournament.teamSize;

    if (
      nextMode ===
        'TEAM' &&
      (
        teamSize < 3 ||
        teamSize > 11
      )
    ) {
      throw new BadRequestException({
        success: false,
        data: null,

        error: {
          code:
            'INVALID_TEAM_SIZE',

          message:
            'TEAM tournaments require a team size between 3 and 11.',
        },
      });
    }

    const whatsappGroupUrl =
      dto.whatsappGroupUrl !== undefined
        ? normalizeWhatsappGroupUrl(dto.whatsappGroupUrl)
        : undefined;

    const updated =
      await this.prisma.$transactionWithRetry(async tx => {
        const current = await tx.tournament.findUnique({ where: { id: tournamentId } });
        if (!current || current.status !== 'DRAFT') {
          throw new ConflictException({ success: false, data: null, error: {
            code: 'TOURNAMENT_SETUP_LOCKED', message: 'Tournament setup can only be edited while the Tournament is in Draft.',
          } });
        }
        if (dto.maxEntries !== undefined) {
          const approvedEntries = await tx.tournamentRegistration.count({ where: { tournamentId, status: 'APPROVED' } });
          assertEntryLimitFits(dto.maxEntries, approvedEntries);
        }
        const modeOrSizeChanged =
          (dto.mode !== undefined && dto.mode !== current.mode) ||
          (dto.teamSize !== undefined && teamSize !== current.teamSize);
        if (modeOrSizeChanged) {
          const activeRegistrations = await tx.tournamentRegistration.count({
            where: { tournamentId, status: { in: ['PENDING', 'APPROVED'] } },
          });
          if (activeRegistrations > 0) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'TOURNAMENT_MODE_LOCKED_WITH_ENTRIES',
                message: 'Remove active registrations before changing tournament mode or team size.',
              },
            });
          }
        }
        // Existing DRAFT Duo/Team setups may adopt aggregate scoring only when there
        // is no result history to reinterpret. Active/historical cups are untouched.
        const adoptAggregate = ['DUO', 'TEAM'].includes(nextMode);
        const expectedGames = nextMode === 'DUO' ? 4 : nextMode === 'TEAM' ? teamSize : 2;
        const resultHistory = adoptAggregate && (!current.duoAggregateEnabled || current.duoGamesPerFixture !== expectedGames)
          ? await tx.resultSubmission.findFirst({
              where: { match: { tournamentId } }, select: { id: true },
            })
          : null;
        const duoAggregateEnabled = adoptAggregate
          && (current.duoAggregateEnabled || !resultHistory);
        return tx.tournament.update({
        where: {
          id: tournamentId,
        },

        data: {
          name:
            dto.name?.trim(),

          description:
            dto.description ===
            undefined
              ? undefined
              : dto.description.trim() ||
                null,

          rules:
            dto.rules ===
            undefined
              ? undefined
              : dto.rules.trim() ||
                null,

          logoUrl:
            dto.logoUrl ===
            undefined
              ? competitionFormat === 'UCL_CUP' && !tournament.logoUrl
                ? '/branding/ucl-cup.svg'
                : undefined
              : dto.logoUrl.trim() ||
                null,

          ...(whatsappGroupUrl !== undefined ? { whatsappGroupUrl } : {}),

          mode:
            dto.mode,
          duoAggregateEnabled,
          duoGamesPerFixture: duoAggregateEnabled && !resultHistory ? expectedGames : current.duoGamesPerFixture,

          competitionFormat,

          format:
            this.resolveLegacyFormat(
              competitionFormat,
              tournament.format,
            ),

          groupMode,

          legType:
            ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
              ? 'SINGLE_LEG'
              : competitionFormat === 'DOUBLE_ROUND_ROBIN'
                ? 'HOME_AWAY'
                : dto.legType,

          fixtureMode:
            competitionFormat === 'CUSTOM_MANUAL'
              ? 'MANUAL'
              : ['ELITE_CUP', 'UCL_CUP'].includes(competitionFormat)
                ? dto.fixtureMode === 'RANDOMIZED'
                  ? 'RANDOMIZED'
                  : 'AUTOMATIC'
                : dto.fixtureMode,

          visibility:
            dto.visibility,

          registrationMode:
            competitionFormat === 'ELITE_CUP'
              ? 'ADMIN_ONLY'
              : dto.registrationMode,

          maxEntries:
            dto.maxEntries,

          teamSize,

          startAt,

          endAt,

          wizardStep:
            'TEAMS',
        },
      });
      }, { isolationLevel: 'Serializable' });

    return {
      success: true,

      data: {
        message:
          'Tournament setup saved.',

        tournament:
          updated,

        nextStep:
          'TEAMS',
      },

      error: null,
    };
  }


  async updateWizardStep(
    userId: string,
    tournamentId: string,
    dto: UpdateTournamentWizardStepDto,
  ) {
    const tournament =
      await this.getTournamentForAdmin(userId, tournamentId, 'MANAGE_SETTINGS');

    if (
      ![
        'DRAFT',
        'REGISTRATION_CLOSED',
      ].includes(
        tournament.status,
      )
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'TOURNAMENT_WIZARD_LOCKED',

          message:
            'Close Tournament registration before continuing setup.',
        },
      });
    }

    const allowedSteps =
      this.buildWizardSteps(
        tournament,
      );

    if (
      !allowedSteps.includes(
        dto.step,
      )
    ) {
      throw new BadRequestException({
        success: false,
        data: null,

        error: {
          code:
            'INVALID_WIZARD_STEP',

          message:
            'This wizard step does not apply to the current Tournament configuration.',
        },
      });
    }

    const updated =
      await this.prisma.tournament.update({
        where: {
          id:
            tournamentId,
        },

        data: {
          wizardStep:
            dto.step,
        },

        select: {
          id: true,
          wizardStep: true,
        },
      });

    return {
      success: true,

      data: {
        message:
          'Tournament wizard step updated.',

        currentStep:
          updated.wizardStep,

        steps:
          allowedSteps,
      },

      error: null,
    };
  }


  private buildWizardSteps(
    tournament: {
      groupMode: string;
      competitionFormat: string;
    },
  ) {
    const steps = [
      'SETUP',
      'TEAMS',
    ];

    if (
      tournament.groupMode ===
      'MULTIPLE_GROUPS'
    ) {
      steps.push(
        'GROUPS',
      );
    }

    if (
      [
        'GROUP_STAGE_KNOCKOUT',
        'SINGLE_ELIMINATION',
        'ELITE_CUP',
        'UCL_CUP',
      ].includes(
        tournament.competitionFormat,
      )
    ) {
      steps.push(
        'QUALIFICATION',
      );
    }

    steps.push(
      'FIXTURE_SETTINGS',
      'FIXTURE_PREVIEW',
      'REVIEW',
    );

    return steps;
  }


  private resolveCompetitionFormat(
    legacyFormat:
      | 'ROUND_ROBIN'
      | 'KNOCKOUT'
      | undefined,
  ) {
    return legacyFormat ===
      'KNOCKOUT'
      ? 'SINGLE_ELIMINATION'
      : 'LEAGUE_ROUND_ROBIN';
  }


  private resolveLegacyFormat(
    competitionFormat:
      | 'LEAGUE_ROUND_ROBIN'
      | 'DOUBLE_ROUND_ROBIN'
      | 'SINGLE_ELIMINATION'
      | 'GROUP_STAGE_KNOCKOUT'
      | 'ELITE_CUP'
      | 'UCL_CUP'
      | 'CUSTOM_MANUAL'
      | undefined,

    legacyFormat:
      | 'ROUND_ROBIN'
      | 'KNOCKOUT'
      | undefined,
  ): 'ROUND_ROBIN' | 'KNOCKOUT' {
    if (
      competitionFormat ===
      'SINGLE_ELIMINATION'
    ) {
      return 'KNOCKOUT';
    }

    if (competitionFormat) {
      return 'ROUND_ROBIN';
    }

    return (
      legacyFormat ??
      'ROUND_ROBIN'
    );
  }
  private async getTournamentForAdmin(
    userId: string,
    tournamentId: string,
    permission: 'MANAGE_SETTINGS' | 'MANAGE_PARTICIPANTS' = 'MANAGE_SETTINGS',
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    await this.authorizationService.assertCanManageTournamentPermission(userId, tournamentId, permission);

    return tournament;
  }

  private async assertLeagueMember(
    userId: string,
    leagueId: string,
  ) {
    const membership =
      await this.prisma.leagueMember.findUnique({
        where: {
          leagueId_userId: {
            leagueId,
            userId,
          },
        },
      });

    if (!membership) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code: 'LEAGUE_MEMBERSHIP_REQUIRED',
          message:
            'You must be a League member to access this tournament.',
        },
      });
    }
  }

  private async generateTournamentCode() {
    for (let attempt = 0; attempt < 20; attempt++) {
      let suffix = '';

      for (let i = 0; i < 6; i++) {
        suffix +=
          CODE_ALPHABET[
            randomInt(0, CODE_ALPHABET.length)
          ];
      }

      const code = `FCA-T-${suffix}`;

      const exists =
        await this.prisma.tournament.findUnique({
          where: {
            code,
          },
          select: {
            id: true,
          },
        });

      if (!exists) {
        return code;
      }
    }

    throw new ConflictException({
      success: false,
      data: null,
      error: {
        code: 'TOURNAMENT_CODE_FAILED',
        message:
          'Unable to generate a unique tournament code.',
      },
    });
  }

  private tournamentNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code: 'TOURNAMENT_NOT_FOUND',
        message: 'Tournament could not be found.',
      },
    });
  }
}
