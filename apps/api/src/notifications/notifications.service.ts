import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { formatBirthdayOrdinal, getBirthdayMatch } from '../auth/date-of-birth.service.js';
import { normalizeQuietHours } from './quiet-hours.js';
import {
  DEFAULT_NOTIFICATION_PREFERENCES,
  NOTIFICATION_PREFERENCE_KEYS,
  type NotificationPreferenceKey,
  type NotificationPreferences,
  type UpdateNotificationPreferencesDto,
} from './dto/update-notification-preferences.dto.js';

type NotificationType =
  | 'ANNOUNCEMENT_PUBLISHED'
  | 'LEAGUE_JOIN_REQUESTED'
  | 'LEAGUE_REQUEST_APPROVED'
  | 'LEAGUE_REQUEST_REJECTED'
  | 'TOURNAMENT_CREATED'
  | 'TOURNAMENT_REGISTRATION_OPENED'
  | 'TOURNAMENT_REGISTRATION_RECEIVED'
  | 'TOURNAMENT_APPLICATION_SUBMITTED'
  | 'TOURNAMENT_APPLICATION_APPROVED'
  | 'TOURNAMENT_APPLICATION_REJECTED'
  | 'FIXTURE_CREATED'
  | 'FIXTURE_CHANGED'
  | 'MATCH_REMINDER'
  | 'MATCH_READY'
  | 'RESULT_SUBMITTED'
  | 'RESULT_REJECTED'
  | 'RESULT_CONFIRMED'
  | 'DISPUTE_OPENED'
  | 'DISPUTE_RESOLVED'
  | 'STATISTICS_UPDATED'
  | 'TOURNAMENT_COMPLETED'
  | 'ACHIEVEMENT_RECEIVED'
  | 'FAIR_PLAY_UPDATED';

interface NotificationInput {
  type: NotificationType;
  title: string;
  message: string;
  href?: string | null;
  entityType?: string | null;
  entityId?: string | null;
  dedupeKey: string;
  eventAt: Date;
}

const RESULT_TYPES: NotificationType[] = ['RESULT_SUBMITTED', 'RESULT_REJECTED', 'RESULT_CONFIRMED', 'STATISTICS_UPDATED'];
const ACTION_TYPES: NotificationType[] = ['MATCH_REMINDER', 'MATCH_READY', 'RESULT_SUBMITTED', 'RESULT_REJECTED',
  'TOURNAMENT_REGISTRATION_RECEIVED',
  'DISPUTE_OPENED', 'DISPUTE_RESOLVED', 'LEAGUE_JOIN_REQUESTED', 'FAIR_PLAY_UPDATED'];

@Injectable()
export class NotificationsService {
  private readonly pendingSyncs = new Map<string, Promise<void>>();
  private readonly lastSummarySyncAt = new Map<string, number>();
  private readonly logger = new Logger(NotificationsService.name);
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async getNotifications(
    userId: string,
    summaryOnly = false,
    view = 'all',
  ) {
    if (!['all', 'inbox', 'results', 'pending-results', 'confirmed-results', 'actions', 'history'].includes(view)) {
      throw new BadRequestException('Unknown notification view.');
    }
    if (summaryOnly) {
      // Avoid running ~18 heavy sync queries on every shell badge poll.
      const now = Date.now();
      const last = this.lastSummarySyncAt.get(userId) ?? 0;
      if (now - last >= 20_000) {
        await this.syncForUser(userId);
        if (this.lastSummarySyncAt.size > 5000) this.lastSummarySyncAt.clear();
        this.lastSummarySyncAt.set(userId, now);
      }
      const unreadCount = await this.prisma.notification.count({
        where: { userId, readAt: null },
      });
      return { success: true, data: { unreadCount }, error: null };
    }
    await this.syncForUser(
      userId,
    );
    if (this.lastSummarySyncAt.size > 5000) this.lastSummarySyncAt.clear();
    this.lastSummarySyncAt.set(userId, Date.now());

    const resultStatusView = view === 'pending-results' || view === 'confirmed-results';
    const resultNotificationIds = resultStatusView
      ? await this.currentResultNotificationIds(userId, view)
      : null;

    const [
      notifications,
      unreadCount,
    ] =
      await this.prisma.$transaction([
        this.prisma.notification.findMany({
          where: {
            userId,
            ...(view === 'all' || resultStatusView ? {} : { readAt: view === 'history' ? { not: null } : null }),
            ...(resultNotificationIds ? { id: { in: resultNotificationIds } } : {}),
            ...(view === 'results' ? { type: { in: RESULT_TYPES } } : {}),
            ...(view === 'actions' ? { type: { in: ACTION_TYPES } } : {}),
          },

          orderBy: {
            eventAt:
              'desc',
          },

          take: 100,
        }),

        this.prisma.notification.count({
          where: {
            userId,
            readAt: null,
          },
        }),
      ]);

    return {
      success: true,

      data: {
        unreadCount,
        notifications,
      },

      error: null,
    };
  }

  private async currentResultNotificationIds(userId: string, view: string) {
    // Reading an alert is independent of reviewing its result. Resolve the
    // current status before the inbox limit so old alerts cannot hide work.
    const candidates = await this.prisma.notification.findMany({
      where: {
        userId,
        entityType: 'ResultSubmission',
        entityId: { not: null },
        type: view === 'pending-results' ? 'RESULT_SUBMITTED' : 'RESULT_CONFIRMED',
      },
      select: { id: true, entityId: true },
    });
    if (!candidates.length) return [];

    const results = await this.prisma.resultSubmission.findMany({
      where: {
        id: { in: [...new Set(candidates.map((item) => item.entityId!))] },
        status: view === 'pending-results' ? 'PENDING_VERIFICATION' : 'CONFIRMED',
        ...(view === 'pending-results'
          ? { match: { confirmedResultSubmissionId: null } }
          : { confirmedForMatch: { isNot: null } }),
      },
      select: { id: true },
    });
    const currentIds = new Set(results.map((result) => result.id));
    return candidates
      .filter((item) => currentIds.has(item.entityId!))
      .map((item) => item.id);
  }

  async markAsRead(
    userId: string,
    notificationId: string,
  ) {
    const notification =
      await this.prisma.notification.findFirst({
        where: {
          id:
            notificationId,

          userId,
        },
      });

    if (!notification) {
      throw this.notificationNotFound();
    }

    const updated =
      await this.prisma.notification.update({
        where: {
          id:
            notification.id,
        },

        data: {
          readAt:
            notification.readAt ??
            new Date(),
        },
      });

    return {
      success: true,

      data: {
        notification:
          updated,
      },

      error: null,
    };
  }

  async markAllAsRead(
    userId: string,
  ) {
    // Finish synchronization before clearing, so older events cannot appear as
    // new immediately after the user clears their inbox.
    await this.syncForUser(userId);
    const now =
      new Date();

    const result =
      await this.prisma.notification.updateMany({
        where: {
          userId,
          readAt: null,
        },

        data: {
          readAt:
            now,
        },
      });

    return {
      success: true,

      data: {
        updated:
          result.count,
      },

      error: null,
    };
  }

  async createForUser(
    userId: string,
    input: NotificationInput,
  ) {
    await this.ensure(userId, input);
  }

  async notifyLeagueJoinRequest(applicationId: string, isResubmission = false) {
    try {
      const application = await this.prisma.leagueApplication.findUnique({
        where: { id: applicationId },
        include: {
          league: true,
          user: {
            select: {
              fullName: true,
              player: {
                select: {
                  identity: { select: { inGameName: true } },
                },
              },
            },
          },
        },
      });
      if (!application || application.status !== 'PENDING') return;

      const admins = await this.prisma.leagueAdmin.findMany({
        where: { leagueId: application.leagueId },
        select: { userId: true },
      });
      const recipients = new Set([
        application.league.creatorUserId,
        ...admins.map((admin) => admin.userId),
      ]);
      recipients.delete(application.userId);

      const applicant =
        application.user.player?.identity?.inGameName ??
        application.user.fullName;
      const results = await Promise.allSettled(
        [...recipients].map(async (userId) => {
          await this.createForUser(userId, {
            type: 'LEAGUE_JOIN_REQUESTED',
            title: 'New League Join Request',
            message: `${applicant} wants to join ${application.league.name}.`,
            href: `/leagues/${application.leagueId}`,
            entityType: 'LeagueApplication',
            entityId: application.id,
            dedupeKey: `league-join-request:${application.id}`,
            eventAt: application.updatedAt,
          });

          if (!isResubmission) return;
          const user = await this.prisma.user.findUnique({
            where: { id: userId },
            select: { notificationPreferences: true },
          });
          if (!this.isEnabled(user?.notificationPreferences, 'LEAGUE_JOIN_REQUESTED')) return;

          const notification = await this.prisma.notification.findUnique({
            where: { dedupeKey: `${userId}:league-join-request:${application.id}` },
            select: { id: true },
          });
          if (!notification) return;

          const now = new Date();
          await this.prisma.notification.update({
            where: { id: notification.id },
            data: { readAt: null, eventAt: application.updatedAt },
          });
          await this.prisma.pushDelivery.updateMany({
            where: {
              notificationId: notification.id,
              leaseUntil: { lte: now },
            },
            data: {
              deliveredAt: null,
              attempts: 0,
              leaseUntil: new Date(0),
            },
          });
        }),
      );
      if (results.some((result) => result.status === 'rejected')) {
        this.logger.warn('A League join notification will retry on the next inbox sync.');
      }
    } catch {
      this.logger.warn('League join notification sync will retry on the next inbox sync.');
    }
  }

  async getPreferences(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { notificationPreferences: true },
    });

    return {
      success: true,
      data: { preferences: {
        ...this.normalizedPreferences(user?.notificationPreferences),
        quietHours: normalizeQuietHours(
          user?.notificationPreferences && typeof user.notificationPreferences === 'object'
            ? (user.notificationPreferences as Record<string, unknown>).quietHours
            : undefined,
        ),
      } },
      error: null,
    };
  }

  async updatePreferences(userId: string, dto: UpdateNotificationPreferencesDto) {
    const current = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { notificationPreferences: true },
    });
    if (!current) {
      throw new NotFoundException('Account could not be found.');
    }

    const updates = Object.fromEntries(
      NOTIFICATION_PREFERENCE_KEYS
        .filter((key) => typeof dto[key] === 'boolean')
        .map((key) => [key, dto[key] as boolean]),
    );
    const existingQuietHours = normalizeQuietHours(
      current.notificationPreferences && typeof current.notificationPreferences === 'object'
        ? (current.notificationPreferences as Record<string, unknown>).quietHours
        : undefined,
    );
    const preferences = {
      ...this.normalizedPreferences(current.notificationPreferences),
      ...updates,
      quietHours: {
        enabled: typeof dto.quietHoursEnabled === 'boolean'
          ? dto.quietHoursEnabled : existingQuietHours.enabled,
        startHour: typeof dto.quietHoursStartHour === 'number'
          ? dto.quietHoursStartHour : existingQuietHours.startHour,
        endHour: typeof dto.quietHoursEndHour === 'number'
          ? dto.quietHoursEndHour : existingQuietHours.endHour,
      },
    };
    await this.prisma.user.update({
      where: { id: userId },
      data: { notificationPreferences: preferences },
    });

    return {
      success: true,
      data: { preferences },
      error: null,
    };
  }

  syncForUser(userId: string): Promise<void> {
    const existing = this.pendingSyncs.get(userId);
    if (existing) return existing;
    const pending = this.synchronizeForUser(userId).finally(() => {
      if (this.pendingSyncs.get(userId) === pending) {
        this.pendingSyncs.delete(userId);
      }
    });
    this.pendingSyncs.set(userId, pending);
    return pending;
  }

  private async synchronizeForUser(
    userId: string,
  ) {
    const pendingInputs: NotificationInput[] = [];
    const canPreloadExisting =
      typeof this.prisma.notification?.findMany === 'function' &&
      typeof this.prisma.notification?.createMany === 'function';

    const [
      userRow,
      existingRows,
      adminRoles,
    ] = await Promise.all([
      typeof this.prisma.user?.findUnique === 'function'
        ? this.prisma.user.findUnique({
            where: { id: userId },
            select: {
              role: true,
              notificationPreferences: true,
              dateOfBirth: true,
              fullName: true,
              player: { select: { identity: { select: { inGameName: true } } } },
            },
          })
        : Promise.resolve(null),
      canPreloadExisting
        ? this.prisma.notification.findMany({
            where: { userId },
            select: { dedupeKey: true, title: true, message: true, href: true, eventAt: true },
          })
        : Promise.resolve(null),
      this.prisma.leagueAdmin.findMany({
        where: {
          userId,
        },

        select: {
          leagueId: true,

          league: {
            select: {
              name: true,
            },
          },
        },
      }),
    ]);

    const preferences = userRow?.notificationPreferences;
    const existingByKey = existingRows
      ? new Map(
          existingRows
            .filter((row): row is { dedupeKey: string; title: string; message: string; href: string | null; eventAt: Date } =>
              Boolean(row?.dedupeKey && row.eventAt))
            .map((row) => [row.dedupeKey, row]),
        )
      : null;

    const adminLeagueIds =
      adminRoles.map(
        (role) =>
          role.leagueId,
      );

    /*
     * 1. League join requests
     */
    if (
      adminLeagueIds.length >
      0
    ) {
      const applications =
        await this.prisma.leagueApplication.findMany({
          where: {
            leagueId: {
              in:
                adminLeagueIds,
            },

            status:
              'PENDING',
          },

          include: {
            league: true,

            user: {
              select: {
                id: true,
                fullName: true,

                player: {
                  select: {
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
        });

      for (
        const application
        of applications
      ) {
        const applicant =
          application.user
            .player
            ?.identity
            ?.inGameName ??
          application.user
            .fullName;

        pendingInputs.push(
          {
            type:
              'LEAGUE_JOIN_REQUESTED',

            title:
              'New League Join Request',

            message:
              `${applicant} wants to join ${application.league.name}.`,

            href:
              `/leagues/${application.leagueId}`,

            entityType:
              'LeagueApplication',

            entityId:
              application.id,

            dedupeKey:
              `league-join-request:${application.id}`,

            eventAt:
              application.updatedAt,
          },
        );
      }
    }

    /*
     * 2. My League application decisions
     */
    const myLeagueApplications =
      await this.prisma.leagueApplication.findMany({
        where: {
          userId,

          status: {
            in: [
              'APPROVED',
              'REJECTED',
            ],
          },
        },

        include: {
          league: true,
        },
      });

    for (
      const application
      of myLeagueApplications
    ) {
      const approved =
        application.status ===
        'APPROVED';

      pendingInputs.push(
        {
          type:
            approved
              ? 'LEAGUE_REQUEST_APPROVED'
              : 'LEAGUE_REQUEST_REJECTED',

          title:
            approved
              ? 'League Request Approved'
              : 'League Request Rejected',

          message:
            approved
              ? `You are now a member of ${application.league.name}.`
              : `Your request to join ${application.league.name} was rejected.`,

          href:
            `/leagues/${application.leagueId}`,

          entityType:
            'LeagueApplication',

          entityId:
            application.id,

          dedupeKey:
            `league-application:${application.id}:${application.status}`,

          eventAt:
            application.reviewedAt ??
            application.updatedAt,
        },
      );
    }

    /*
     * 3. Membership-based events
     */
    const memberships =
      await this.prisma.leagueMember.findMany({
        where: {
          userId,
        },

        select: {
          leagueId: true,
          joinedAt: true,

          league: {
            select: {
              name: true,
              creatorUserId: true,
            },
          },
        },
      });

    const membershipMap =
      new Map(
        memberships.map(
          (membership) => [
            membership.leagueId,
            membership,
          ],
        ),
      );

    const leagueIds =
      memberships.map(
        (membership) =>
          membership.leagueId,
      );

    if (
      leagueIds.length > 0
    ) {
      const tournaments =
        await this.prisma.tournament.findMany({
          where: {
            leagueId: {
              in:
                leagueIds,
            },
          },
        });

      const privateTournamentIds = tournaments
        .filter((tournament) => tournament.visibility === 'PRIVATE')
        .map((tournament) => tournament.id);
      const isSuperAdmin = userRow?.role === 'SUPER_ADMIN';
      const [myTournamentAdminRows, myRegistrationRows] =
        privateTournamentIds.length > 0 && !isSuperAdmin
          ? await Promise.all([
              typeof this.prisma.tournamentAdmin?.findMany === 'function'
                ? this.prisma.tournamentAdmin.findMany({
                    where: { userId, tournamentId: { in: privateTournamentIds } },
                    select: { tournamentId: true },
                  })
                : Promise.resolve([]),
              typeof this.prisma.tournamentRegistrationMember?.findMany === 'function'
                ? this.prisma.tournamentRegistrationMember.findMany({
                    where: { userId, tournamentId: { in: privateTournamentIds } },
                    select: { tournamentId: true },
                  })
                : Promise.resolve([]),
            ])
          : [[], []];
      const myTournamentAdminIds = new Set(myTournamentAdminRows.map((row) => row.tournamentId));
      const myRegisteredTournamentIds = new Set(myRegistrationRows.map((row) => row.tournamentId));

      for (
        const tournament
        of tournaments
      ) {
        const membership =
          membershipMap.get(
            tournament.leagueId,
          );

        if (!membership) {
          continue;
        }

        if (tournament.visibility === 'PRIVATE') {
          const canViewPrivate =
            isSuperAdmin ||
            tournament.createdByUserId === userId ||
            adminLeagueIds.includes(tournament.leagueId) ||
            membership.league?.creatorUserId === userId ||
            myTournamentAdminIds.has(tournament.id) ||
            myRegisteredTournamentIds.has(tournament.id);
          if (!canViewPrivate) {
            continue;
          }
        }

        if (
          tournament.createdAt >=
          membership.joinedAt
        ) {
          pendingInputs.push(
            {
              type:
                'TOURNAMENT_CREATED',

              title:
                'Tournament Created',

              message:
                `${tournament.name} has been created.`,

              href:
                `/tournaments/${tournament.id}`,

              entityType:
                'Tournament',

              entityId:
                tournament.id,

              dedupeKey:
                `tournament-created:${tournament.id}`,

              eventAt:
                tournament.createdAt,
            },
          );
        }

        if (
          tournament.registrationOpenedAt &&
          tournament.registrationOpenedAt >=
            membership.joinedAt
        ) {
          pendingInputs.push(
            {
              type:
                'TOURNAMENT_REGISTRATION_OPENED',

              title:
                'Tournament Registration Open',

              message:
                `Registration is open for ${tournament.name}.`,

              href:
                `/tournaments/${tournament.id}`,

              entityType:
                'Tournament',

              entityId:
                tournament.id,

              dedupeKey:
                `tournament-registration-open:${tournament.id}:${tournament.registrationOpenedAt.toISOString()}`,

              eventAt:
                tournament.registrationOpenedAt,
            },
          );
        }

        if (
          tournament.status ===
            'COMPLETED' &&
          tournament.completedAt &&
          tournament.completedAt >=
            membership.joinedAt
        ) {
          pendingInputs.push(
            {
              type:
                'TOURNAMENT_COMPLETED',

              title:
                'Tournament Completed',

              message:
                `${tournament.name} has officially completed.`,

              href:
                `/tournaments/${tournament.id}/achievements`,

              entityType:
                'Tournament',

              entityId:
                tournament.id,

              dedupeKey:
                `tournament-completed:${tournament.id}`,

              eventAt:
                tournament.completedAt,
            },
          );
        }
      }
    }

    /*
     * 4. My Tournament application decisions
     */
    const registrations =
      await this.prisma.tournamentRegistration.findMany({
        where: {
          registeredByUserId:
            userId,

          status: {
            in: [
              'APPROVED',
              'REJECTED',
            ],
          },
        },

        include: {
          tournament: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });

    for (
      const registration
      of registrations
    ) {
      const approved =
        registration.status ===
        'APPROVED';

      pendingInputs.push(
        {
          type:
            approved
              ? 'TOURNAMENT_APPLICATION_APPROVED'
              : 'TOURNAMENT_APPLICATION_REJECTED',

          title:
            approved
              ? 'Tournament Entry Approved'
              : 'Tournament Entry Rejected',

          message:
            approved
              ? `Your entry for ${registration.tournament.name} has been approved.`
              : `Your entry for ${registration.tournament.name} was rejected.`,

          href:
            `/tournaments/${registration.tournament.id}`,

          entityType:
            'TournamentRegistration',

          entityId:
            registration.id,

          dedupeKey:
            `tournament-registration:${registration.id}:${registration.status}`,

          eventAt:
            registration.reviewedAt ??
            registration.updatedAt,
        },
      );
    }

    /*
     * 5. My fixtures + reminders
     */
    const fixtures =
      await this.prisma.fixture.findMany({
        where: {
          publishedAt: {
            not: null,
          },
          OR: [
            {
              homeRegistration: {
                is: {
                  members: {
                    some: {
                      userId,
                    },
                  },
                },
              },
            },
            {
              awayRegistration: {
                is: {
                  members: {
                    some: {
                      userId,
                    },
                  },
                },
              },
            },
          ],
        },

        include: {
          tournament: {
            select: {
              id: true,
              name: true,
            },
          },

          match: {
            select: {
              id: true,
              status: true,
              homeReadyAt: true,
              awayReadyAt: true,
            },
          },

          homeRegistration: {
            select: {
              members: {
                select: {
                  userId: true,
                },
              },
            },
          },

          awayRegistration: {
            select: {
              members: {
                select: {
                  userId: true,
                },
              },
            },
          },
        },
      });

    const now =
      new Date();

    const twoHourLimit =
      new Date(
        now.getTime() +
          2 * 60 * 60 * 1000,
      );

    const thirtyMinuteLimit =
      new Date(
        now.getTime() +
          30 * 60 * 1000,
      );

    const fiveMinuteLimit =
      new Date(
        now.getTime() +
          5 * 60 * 1000,
      );

    for (
      const fixture
      of fixtures
    ) {
      pendingInputs.push(
        {
          type:
            'FIXTURE_CREATED',

          title:
            'Fixture Created',

          message:
            `${fixture.roundName} fixture added in ${fixture.tournament.name}.`,

          href:
            fixture.match
              ? `/matches/${fixture.match.id}`
              : `/tournaments/${fixture.tournament.id}`,

          entityType:
            'Fixture',

          entityId:
            fixture.id,

          dedupeKey:
            `fixture-created:${fixture.id}`,

          eventAt:
            fixture.createdAt,
        },
      );

      if (
        fixture.scheduledAt
      ) {
        pendingInputs.push(
          {
            type:
              'FIXTURE_CHANGED',

            title:
              'Match Schedule Updated',

            message:
              `${fixture.tournament.name}: ${fixture.roundName} is scheduled for ${fixture.scheduledAt.toLocaleString()}.`,

            href:
              fixture.match
                ? `/matches/${fixture.match.id}`
                : `/tournaments/${fixture.tournament.id}`,

            entityType:
              'Fixture',

            entityId:
              fixture.id,

            dedupeKey:
              `fixture-schedule:${fixture.id}:${fixture.scheduledAt.toISOString()}`,

            eventAt:
              fixture.updatedAt,
          },
        );

        if (
          fixture.match &&
          fixture.match.status ===
            'SCHEDULED' &&
          fixture.scheduledAt >=
            now
        ) {
          if (
            fixture.scheduledAt <=
              twoHourLimit &&
            fixture.scheduledAt >
              thirtyMinuteLimit
          ) {
            pendingInputs.push(
              {
                type:
                  'MATCH_REMINDER',

                title:
                  'Match in 2 Hours',

                message:
                  `${fixture.tournament.name}: ${fixture.roundName} is coming up. Open Match Room and get ready.`,

                href:
                  `/matches/${fixture.match.id}`,

                entityType:
                  'Match',

                entityId:
                  fixture.match.id,

                dedupeKey:
                  `match-reminder-2h:${fixture.match.id}:${fixture.scheduledAt.toISOString()}`,

                eventAt:
                  new Date(fixture.scheduledAt.getTime() - 2 * 60 * 60_000),
              },
            );
          }

          if (
            fixture.scheduledAt <=
              thirtyMinuteLimit &&
            fixture.scheduledAt >
              fiveMinuteLimit
          ) {
            pendingInputs.push(
              {
                type:
                  'MATCH_REMINDER',

                title:
                  'Match in 30 Minutes',

                message:
                  `${fixture.tournament.name}: open Match Room, check your opponent and mark Ready to Play.`,

                href:
                  `/matches/${fixture.match.id}`,

                entityType:
                  'Match',

                entityId:
                  fixture.match.id,

                dedupeKey:
                  `match-reminder-30m:${fixture.match.id}:${fixture.scheduledAt.toISOString()}`,

                eventAt:
                  new Date(fixture.scheduledAt.getTime() - 30 * 60_000),
              },
            );
          }

          if (
            fixture.scheduledAt <=
            fiveMinuteLimit
          ) {
            pendingInputs.push(
              {
                type:
                  'MATCH_REMINDER',

                title:
                  'Match Starting Now',

                message:
                  `${fixture.tournament.name}: your ${fixture.roundName} match is starting now.`,

                href:
                  `/matches/${fixture.match.id}`,

                entityType:
                  'Match',

                entityId:
                  fixture.match.id,

                dedupeKey:
                  `match-reminder-now:${fixture.match.id}:${fixture.scheduledAt.toISOString()}`,

                eventAt:
                  fixture.scheduledAt,
              },
            );
          }
        }
      }

      if (
        fixture.match
      ) {
        const isHome =
          fixture.homeRegistration
            ?.members.some(
              (
                member,
              ) =>
                member.userId ===
                userId,
            ) ??
          false;

        const isAway =
          fixture.awayRegistration
            ?.members.some(
              (
                member,
              ) =>
                member.userId ===
                userId,
            ) ??
          false;

        if (
          isHome ||
          isAway
        ) {
          const myReadyAt =
            isHome
              ? fixture.match
                  .homeReadyAt
              : fixture.match
                  .awayReadyAt;

          const opponentReadyAt =
            isHome
              ? fixture.match
                  .awayReadyAt
              : fixture.match
                  .homeReadyAt;

          if (
            opponentReadyAt
          ) {
            pendingInputs.push(
              {
                type:
                  'MATCH_READY',

                title:
                  'Opponent is Ready',

                message:
                  `${fixture.tournament.name}: your opponent marked Ready to Play.`,

                href:
                  `/matches/${fixture.match.id}`,

                entityType:
                  'Match',

                entityId:
                  fixture.match.id,

                dedupeKey:
                  `opponent-ready:${fixture.match.id}:${opponentReadyAt.toISOString()}`,

                eventAt:
                  opponentReadyAt,
              },
            );
          }

          if (
            myReadyAt &&
            opponentReadyAt
          ) {
            const bothReadyAt =
              myReadyAt >
              opponentReadyAt
                ? myReadyAt
                : opponentReadyAt;

            pendingInputs.push(
              {
                type:
                  'MATCH_READY',

                title:
                  'Both Sides Ready',

                message:
                  `${fixture.tournament.name}: both sides are Ready to Play.`,

                href:
                  `/matches/${fixture.match.id}`,

                entityType:
                  'Match',

                entityId:
                  fixture.match.id,

                dedupeKey:
                  `both-ready:${fixture.match.id}:${bothReadyAt.toISOString()}`,

                eventAt:
                  bothReadyAt,
              },
            );
          }
        }
      }
    }

    /*
     * 6. Result waiting for Admin verification
     */
    if (
      adminLeagueIds.length >
      0
    ) {
      const pendingResults =
        await this.prisma.resultSubmission.findMany({
          where: {
            status:
              'PENDING_VERIFICATION',

            match: {
              tournament: {
                leagueId: {
                  in:
                    adminLeagueIds,
                },
              },
            },
          },

          include: {
            submittedBy: {
              select: {
                fullName: true,

                player: {
                  select: {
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

            match: {
              include: {
                tournament: {
                  select: {
                    name: true,
                  },
                },
              },
            },
          },
        });

      for (
        const result
        of pendingResults
      ) {
        const submitter =
          result.submittedBy
            .player
            ?.identity
            ?.inGameName ??
          result.submittedBy
            .fullName;

        pendingInputs.push(
          {
            type:
              'RESULT_SUBMITTED',

            title:
              'Result Verification Ready',

            message:
              `${submitter} submitted ${result.homeScore}-${result.awayScore} in ${result.match.tournament.name}.`,

            href:
              `/matches/${result.matchId}`,

            entityType:
              'ResultSubmission',

            entityId:
              result.id,

            dedupeKey:
              `result-submitted:${result.id}`,

            eventAt:
              result.createdAt,
          },
        );
      }
    }

    /*
     * 6b. Opponent result submissions
     */
    const participantPendingResults =
      await this.prisma.resultSubmission.findMany({
        where: {
          status:
            'PENDING_VERIFICATION',

          submittedByUserId: {
            not:
              userId,
          },

          match: {
            OR: [
              {
                fixture: {
                  homeRegistration: {
                    is: {
                      members: {
                        some: {
                          userId,
                        },
                      },
                    },
                  },
                },
              },
              {
                fixture: {
                  awayRegistration: {
                    is: {
                      members: {
                        some: {
                          userId,
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },

        include: {
          match: {
            include: {
              tournament: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });

    for (
      const result
      of participantPendingResults
    ) {
      pendingInputs.push(
        {
          type:
            'RESULT_SUBMITTED',

          title:
            'Opponent Submitted a Result',

          message:
            `${result.match.tournament.name}: ${result.homeScore}-${result.awayScore} is waiting for verification.`,

          href:
            `/matches/${result.matchId}#result-verification`,

          entityType:
            'ResultSubmission',

          entityId:
            result.id,

          dedupeKey:
            `opponent-result-submitted:${result.id}`,

          eventAt:
            result.createdAt,
        },
      );
    }

    /*
     * 6c. My rejected result submissions
     */
    const rejectedResults =
      await this.prisma.resultSubmission.findMany({
        where: {
          submittedByUserId:
            userId,

          status:
            'REJECTED',
        },

        include: {
          match: {
            include: {
              tournament: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });

    for (
      const result
      of rejectedResults
    ) {
      const eventAt =
        result.reviewedAt ??
        result.updatedAt;

      pendingInputs.push(
        {
          type:
            'RESULT_REJECTED',

          title:
            'Result Needs Attention',

          message:
            result.rejectionReason
              ? `${result.match.tournament.name}: result rejected — ${result.rejectionReason}`
              : `${result.match.tournament.name}: your result submission was rejected.`,

          href:
            `/matches/${result.matchId}#result-entry`,

          entityType:
            'ResultSubmission',

          entityId:
            result.id,

          dedupeKey:
            `result-rejected:${result.id}`,

          eventAt,
        },
      );
    }

    /*
     * 7. Confirmed results + statistics
     */
    const confirmedResults =
      await this.prisma.resultSubmission.findMany({
        where: {
          status:
            'CONFIRMED',

          match: {
            OR: [
              ...(adminLeagueIds.length > 0
                ? [{ tournament: { leagueId: { in: adminLeagueIds } } }]
                : []),
              {
                fixture: {
                  homeRegistration: {
                    is: {
                      members: {
                        some: {
                          userId,
                        },
                      },
                    },
                  },
                },
              },
              {
                fixture: {
                  awayRegistration: {
                    is: {
                      members: {
                        some: {
                          userId,
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },

        include: {
          match: {
            include: {
              tournament: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });

    for (
      const result
      of confirmedResults
    ) {
      const eventAt =
        result.reviewedAt ??
        result.updatedAt;

      pendingInputs.push(
        {
          type:
            'RESULT_CONFIRMED',

          title:
            'Result Confirmed',

          message:
            `${result.match.tournament.name}: ${result.homeScore}-${result.awayScore} has been confirmed.`,

          href:
            `/matches/${result.matchId}`,

          entityType:
            'ResultSubmission',

          entityId:
            result.id,

          dedupeKey:
            `result-confirmed:${result.id}`,

          eventAt,
        },
      );

      pendingInputs.push(
        {
          type:
            'STATISTICS_UPDATED',

          title:
            'Statistics Updated',

          message:
            `Player statistics and standings were updated after the confirmed result.`,

          href:
            `/tournaments/${result.match.tournamentId}/standings`,

          entityType:
            'Tournament',

          entityId:
            result.match.tournamentId,

          dedupeKey:
            `statistics-updated:${result.id}:${userId}`,

          eventAt,
        },
      );
    }

    /*
     * 7b. Match disputes
     */
    if (
      adminLeagueIds.length >
      0
    ) {
      const openDisputes =
        await this.prisma.matchDispute.findMany({
          where: {
            status:
              'OPEN',

            match: {
              tournament: {
                leagueId: {
                  in:
                    adminLeagueIds,
                },
              },
            },
          },

          include: {
            match: {
              include: {
                tournament: {
                  select: {
                    name: true,
                  },
                },
              },
            },

            raisedBy: {
              select: {
                fullName: true,
                player: {
                  select: {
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
        });

      for (
        const dispute
        of openDisputes
      ) {
        const raiser =
          dispute.raisedBy
            .player
            ?.identity
            ?.inGameName ??
          dispute.raisedBy
            .fullName;

        pendingInputs.push(
          {
            type:
              'DISPUTE_OPENED',

            title:
              'Match Dispute Opened',

            message:
              `${raiser} raised a dispute in ${dispute.match.tournament.name}.`,

            href:
              `/matches/${dispute.matchId}/dispute`,

            entityType:
              'MatchDispute',

            entityId:
              dispute.id,

            dedupeKey:
              `dispute-opened:${dispute.id}`,

            eventAt:
              dispute.createdAt,
          },
        );
      }
    }

    const resolvedDisputes =
      await this.prisma.matchDispute.findMany({
        where: {
          raisedByUserId:
            userId,

          status: {
            in: [
              'RESOLVED',
              'REJECTED',
            ],
          },

          resolvedAt: {
            not:
              null,
          },
        },

        include: {
          match: {
            include: {
              tournament: {
                select: {
                  name: true,
                },
              },
            },
          },
        },
      });

    for (
      const dispute
      of resolvedDisputes
    ) {
      pendingInputs.push(
        {
          type:
            'DISPUTE_RESOLVED',

          title:
            dispute.status ===
            'RESOLVED'
              ? 'Dispute Resolved'
              : 'Dispute Rejected',

          message:
            `${dispute.match.tournament.name}: your match dispute has been ${dispute.status.toLowerCase()}.`,

          href:
            `/matches/${dispute.matchId}/dispute`,

          entityType:
            'MatchDispute',

          entityId:
            dispute.id,

          dedupeKey:
            `dispute-closed:${dispute.id}:${dispute.status}`,

          eventAt:
            dispute.resolvedAt!,
        },
      );
    }

    /*
     * 8. Achievements
     */
    const achievements =
      await this.prisma.achievement.findMany({
        where: {
          userId,
        },

        include: {
          tournament: {
            select: {
              id: true,
              name: true,
            },
          },
        },
      });

    for (
      const achievement
      of achievements
    ) {
      pendingInputs.push(
        {
          type:
            'ACHIEVEMENT_RECEIVED',

          title:
            'Achievement Received',

          message:
            `${achievement.title} — ${achievement.tournament.name}`,

          href:
            `/tournaments/${achievement.tournament.id}/achievements`,

          entityType:
            'Achievement',

          entityId:
            achievement.id,

          dedupeKey:
            `achievement:${achievement.id}`,

          eventAt:
            achievement.awardedAt,
        },
      );
    }
    /*
     * 9. Seasonal FC Arena awards
     */
    const seasonalAwards =
      await this.prisma.seasonalAward.findMany({
        where: {
          userId,
        },

        orderBy: {
          awardedAt:
            'asc',
        },
      });

    const seasonIds =
      [
        ...new Set(
          seasonalAwards.map(
            (award) =>
              award.seasonId,
          ),
        ),
      ];

    const awardSeasons =
      seasonIds.length > 0
        ? await this.prisma.ballonSeason.findMany({
            where: {
              id: {
                in:
                  seasonIds,
              },
            },

            select: {
              id: true,
              name: true,
            },
          })
        : [];

    const awardSeasonNames =
      new Map(
        awardSeasons.map(
          (season) => [
            season.id,
            season.name,
          ],
        ),
      );

    for (
      const award
      of seasonalAwards
    ) {
      pendingInputs.push(
        {
          type:
            'ACHIEVEMENT_RECEIVED',

          title:
            'Seasonal Award Received',

          message:
            `${award.title} — ${awardSeasonNames.get(award.seasonId) ?? 'FC Arena'}`,

          href:
            '/awards',

          entityType:
            'SeasonalAward',

          entityId:
            award.id,

          dedupeKey:
            `seasonal-award:${award.id}`,

          eventAt:
            award.awardedAt,
        },
      );
    }

    if (userRow?.dateOfBirth) {
      const birthday = getBirthdayMatch(userRow.dateOfBirth);
      if (birthday.isBirthdayToday && birthday.birthdayKey) {
        const playerName =
          userRow.player?.identity?.inGameName?.trim() ||
          userRow.fullName?.trim() ||
          'Champion';
        const milestone =
          birthday.age !== null ? `${formatBirthdayOrdinal(birthday.age)} ` : '';
        pendingInputs.push({
          type: 'ACHIEVEMENT_RECEIVED',
          title: `Happy Birthday, ${playerName}!`,
          message: `Wishing you a joyful ${milestone}birthday from everyone at FC ARENA — enjoy your special matchday spotlight!`,
          href: '/dashboard',
          entityType: 'BIRTHDAY',
          entityId: birthday.birthdayKey,
          dedupeKey: `birthday:${birthday.birthdayKey}`,
          eventAt: birthday.eventAt,
        });
      }
    }

    await this.flushEnsuredNotifications(userId, preferences, existingByKey, pendingInputs);
  }

  private async flushEnsuredNotifications(
    userId: string,
    preferences: unknown,
    existingByKey: Map<string, { dedupeKey: string; title: string; message: string; href: string | null; eventAt: Date }> | null,
    inputs: NotificationInput[],
  ): Promise<void> {
    if (inputs.length === 0) return;

    const deduped = new Map<string, NotificationInput>();
    for (const item of inputs) {
      if (!this.isEnabled(preferences, item.type)) continue;
      deduped.set(`${userId}:${item.dedupeKey}`, item);
    }
    if (deduped.size === 0) return;

    if (!existingByKey || typeof this.prisma.notification.createMany !== 'function') {
      for (const item of deduped.values()) {
        await this.ensure(userId, item, preferences);
      }
      return;
    }

    const toCreate: Array<{
      userId: string;
      type: NotificationType;
      title: string;
      message: string;
      href: string | null;
      entityType: string | null;
      entityId: string | null;
      dedupeKey: string;
      eventAt: Date;
    }> = [];
    const toUpdate: NotificationInput[] = [];

    for (const [fullKey, item] of deduped) {
      const existing = existingByKey.get(fullKey);
      if (!existing) {
        toCreate.push({
          userId,
          type: item.type,
          title: item.title,
          message: item.message,
          href: item.href ?? null,
          entityType: item.entityType ?? null,
          entityId: item.entityId ?? null,
          dedupeKey: fullKey,
          eventAt: item.eventAt,
        });
        continue;
      }

      const nextHref = item.href ?? null;
      if (
        existing.title !== item.title ||
        existing.message !== item.message ||
        (existing.href ?? null) !== nextHref ||
        new Date(existing.eventAt).getTime() !== new Date(item.eventAt).getTime()
      ) {
        toUpdate.push(item);
      }
    }

    if (toCreate.length > 0) {
      await this.prisma.notification.createMany({
        data: toCreate,
        skipDuplicates: true,
      });
    }

    if (toUpdate.length > 0) {
      await Promise.all(toUpdate.map((item) => this.ensure(userId, item, preferences)));
    }
  }

  private async ensure(
    userId: string,
    input:
      NotificationInput,
    preloadedPreferences?: unknown,
  ) {
    let preferences = preloadedPreferences;
    if (preferences === undefined) {
      const user = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { notificationPreferences: true },
      });
      preferences = user?.notificationPreferences;
    }
    if (!this.isEnabled(preferences, input.type)) {
      return;
    }

    await this.prisma.notification.upsert({
      where: {
        dedupeKey:
          `${userId}:${input.dedupeKey}`,
      },

      create: {
        userId,

        type:
          input.type,

        title:
          input.title,

        message:
          input.message,

        href:
          input.href ??
          null,

        entityType:
          input.entityType ??
          null,

        entityId:
          input.entityId ??
          null,

        dedupeKey:
          `${userId}:${input.dedupeKey}`,

        eventAt:
          input.eventAt,
      },

      update: {
        title:
          input.title,

        message:
          input.message,

        href:
          input.href ??
          null,

        entityType:
          input.entityType ??
          null,

        entityId:
          input.entityId ??
          null,

        eventAt:
          input.eventAt,
      },
    });
  }

  private normalizedPreferences(value: unknown): NotificationPreferences {
    const source = value && typeof value === 'object' ? value as Record<string, unknown> : {};
    return Object.fromEntries(
      Object.entries(DEFAULT_NOTIFICATION_PREFERENCES).map(([key, fallback]) => [
        key,
        typeof source[key] === 'boolean' ? source[key] : fallback,
      ]),
    ) as NotificationPreferences;
  }

  private isEnabled(value: unknown, type: NotificationType): boolean {
    const key = this.preferenceKeyForType(type);
    return this.normalizedPreferences(value)[key];
  }

  private preferenceKeyForType(type: NotificationType): NotificationPreferenceKey {
    if (type === 'ANNOUNCEMENT_PUBLISHED') return 'announcements';
    if (type.startsWith('LEAGUE_')) return 'leagueActivity';
    if (type.startsWith('TOURNAMENT_') || type === 'FIXTURE_CREATED' || type === 'FIXTURE_CHANGED') {
      return 'tournamentActivity';
    }
    if (type === 'MATCH_REMINDER' || type === 'MATCH_READY') return 'matchReminders';
    if (type.startsWith('RESULT_') || type === 'STATISTICS_UPDATED') return 'resultUpdates';
    if (type.startsWith('DISPUTE_')) return 'disputeUpdates';
    if (type === 'ACHIEVEMENT_RECEIVED') return 'achievements';
    return 'fairPlayUpdates';
  }

  private notificationNotFound() {
    return new NotFoundException({
      success: false,
      data: null,

      error: {
        code:
          'NOTIFICATION_NOT_FOUND',

        message:
          'Notification could not be found.',
      },
    });
  }
}
