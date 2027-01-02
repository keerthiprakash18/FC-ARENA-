import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  randomInt,
  randomUUID,
} from 'node:crypto';
import { PrismaService } from '../database/prisma.service.js';
import { MatchRealtimeService } from '../matches/match-realtime.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import type { ScheduleFixtureDto } from './dto/schedule-fixture.dto.js';
import type { UpdateSchedulingSettingsDto } from './dto/update-scheduling-settings.dto.js';
import type { SmartScheduleDto } from './dto/smart-schedule.dto.js';
import type { ScheduleMatchdaysDto } from './dto/schedule-matchdays.dto.js';
import { isValidCalendarDate, resolveMatchdayDateMap } from './matchday-schedule.js';
import {
  generateDoubleRoundRobinFixtures,
  generateRoundRobinFixtures,
} from './fixture-engine.js';
import type { FixtureBlueprint } from './fixture-engine.js';
import {
  buildUniversalPlayoffPlan,
  type PlayoffSourceRef,
  type UniversalPlayoffBlueprint,
} from './universal-playoff-engine.js';
import {
  deduplicateVisibleFixtureRecords,
} from './fixture-deduplication.js';
import {
  roundRobinRoundsPerLeg,
} from '../results/standings-integrity.js';
import {
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
} from '../results/standing-adjustments.js';
import { generateEliteCupSchedule } from './elite-cup-engine.js';
import { generateUclLeaguePhase } from './ucl-engine.js';
import { isPublicGlobalOrEventCupTournament } from './public-tournament-access.js';

@Injectable()
export class FixturesService {
  constructor(
    private readonly prisma: PrismaService,

    private readonly authorization:
      AuthorizationService,

    private readonly realtime:
      MatchRealtimeService,
  ) {}

  async generateFixtures(
    userId: string,
    tournamentId: string,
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

    await this.authorization.assertCanManageFixtures(userId, tournamentId);

    if (
      tournament.status !==
      'REGISTRATION_CLOSED'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'REGISTRATION_MUST_BE_CLOSED',
          message:
            'Close tournament registration before generating fixtures.',
        },
      });
    }

    if (tournament.groupMode === 'MULTIPLE_GROUPS' &&
      !['ELITE_CUP', 'UCL_CUP'].includes(tournament.competitionFormat)) {
      throw new ConflictException({ success: false, data: null, error: {
        code: 'USE_GROUP_FIXTURE_GENERATOR',
        message: 'Multiple Group tournaments must generate fixtures separately per group through the Group Manager or Fixture Wizard.',
      } });
    }

    const registrations =
      await this.prisma.tournamentRegistration.findMany({
        where: {
          tournamentId,
          status: 'APPROVED',
        },
        orderBy: [
          {
            sortOrder: 'asc',
          },
          {
            reviewedAt: 'asc',
          },
          {
            createdAt: 'asc',
          },
        ],
        select: {
          id: true,
        },
      });

    if (registrations.length < 2) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'NOT_ENOUGH_PARTICIPANTS',
          message:
            'At least 2 approved entries are required to generate fixtures.',
        },
      });
    }

    const registrationIds =
      registrations.map(
        (registration) =>
          registration.id,
      );

    const isDoubleRoundRobin =
      tournament.competitionFormat ===
        'DOUBLE_ROUND_ROBIN' ||
      tournament.legType ===
        'HOME_AWAY';

    const qualifierLimit =
      tournament.playoffQualifiersTotal ??
      registrationIds.length;

    const orderedPlayoffIds =
      tournament.playoffSeedingBasis ===
        'RANDOM'
        ? this.shuffle(
            registrationIds,
          ).slice(0, qualifierLimit)
        : registrationIds.slice(
            0,
            qualifierLimit,
          );

    const universalPlan =
      tournament.format ===
        'KNOCKOUT'
        ? buildUniversalPlayoffPlan(
            tournament.playoffFormat,
            orderedPlayoffIds,
          )
        : null;

    const eliteCupSchedule =
      ['ELITE_CUP', 'UCL_CUP'].includes(tournament.competitionFormat)
        ? tournament.competitionFormat === 'UCL_CUP' ? generateUclLeaguePhase(registrationIds) : generateEliteCupSchedule(
            registrationIds,
            Math.min(8, Math.max(1, registrationIds.length - 1)),
          )
        : null;

    const blueprints:
      Array<
        FixtureBlueprint |
        UniversalPlayoffBlueprint
      > =
      universalPlan
        ? universalPlan.fixtures
        : eliteCupSchedule
          ? eliteCupSchedule.fixtures.map((fixture) => ({
              key: fixture.key,
              roundNumber: fixture.roundNumber,
              roundName: fixture.roundName,
              matchday: fixture.matchday,
              bracketPosition: fixture.bracketPosition,
              homeRegistrationId: fixture.homeRegistrationId,
              awayRegistrationId: fixture.awayRegistrationId,
              homeSourceKey: null,
              awaySourceKey: null,
            }))
        : isDoubleRoundRobin
          ? generateDoubleRoundRobinFixtures(
              registrationIds,
            )
          : generateRoundRobinFixtures(
              registrationIds,
            );

    try {
      const fixtureCount =
        await this.prisma.$transactionWithRetry(
          async (tx) => {
            const current = await tx.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
            const currentEntries = await tx.tournamentRegistration.findMany({
              where: { tournamentId, status: 'APPROVED' },
              orderBy: [{ sortOrder: 'asc' }, { reviewedAt: 'asc' }, { createdAt: 'asc' }], select: { id: true },
            });
            if (
              current.status !==
                'REGISTRATION_CLOSED' ||
              current.format !==
                tournament.format ||
              current.competitionFormat !==
                tournament.competitionFormat ||
              current.legType !==
                tournament.legType ||
              current.playoffFormat !==
                tournament.playoffFormat ||
              current.playoffSource !==
                tournament.playoffSource ||
              current.playoffSeedingBasis !==
                tournament.playoffSeedingBasis ||
              current.playoffQualifiersTotal !==
                tournament.playoffQualifiersTotal ||
              JSON.stringify(
                currentEntries.map(
                  (entry) =>
                    entry.id,
                ),
              ) !==
                JSON.stringify(
                  registrationIds,
                )
            ) {
              throw new ConflictException({ success: false, data: null, error: {
                code: 'FIXTURE_INPUTS_CHANGED', message: 'Tournament settings or approved entries changed. Generate the fixtures again.',
              } });
            }
            const existingCount =
              await tx.fixture.count({
                where: {
                  tournamentId,
                },
              });

            if (existingCount > 0) {
              throw this.fixturesAlreadyGenerated();
            }

            const createdFixtureIds =
              new Map<string, string>();

            let sequence = 1;

            for (
              const blueprint of blueprints
            ) {
              const fixture =
                await tx.fixture.create({
                  data: {
                    fixtureCode:
                      this.createFixtureCode(),

                    tournamentId,

                    sequence,

                    matchday:
                      'matchday' in
                        blueprint
                        ? blueprint.matchday
                        : null,

                    roundNumber:
                      blueprint.roundNumber,

                    roundName:
                      universalPlan &&
                      universalPlan.byeCount >
                        0 &&
                      blueprint.roundNumber ===
                        1 &&
                      tournament.playoffFormat !==
                        'DOUBLE_CHANCE'
                        ? 'PLAY-IN'
                        : blueprint.roundName,

                    bracketPosition:
                      blueprint.bracketPosition,

                    phase:
                      universalPlan
                        ? 'PLAYOFF'
                        : 'STAGE',

                    homeRegistrationId:
                      blueprint.homeRegistrationId,

                    awayRegistrationId:
                      blueprint.awayRegistrationId,
                  },
                });

              await this.createMatchForFixture(
                tx,
                tournamentId,
                fixture.id,
              );

              createdFixtureIds.set(
                blueprint.key,
                fixture.id,
              );

              if (
                'homeSource' in
                blueprint
              ) {
                await this.connectUniversalSource(
                  tx,
                  blueprint.homeSource,
                  fixture.id,
                  'HOME',
                  createdFixtureIds,
                );

                await this.connectUniversalSource(
                  tx,
                  blueprint.awaySource,
                  fixture.id,
                  'AWAY',
                  createdFixtureIds,
                );
              } else {
                await this.connectPreviousFixtures(
                  tx,
                  blueprint,
                  fixture.id,
                  createdFixtureIds,
                );
              }

              sequence++;
            }

            await tx.tournament.update({
              where: {
                id: tournamentId,
              },
              data: {
                fixturesGeneratedAt:
                  new Date(),
              },
            });

            return blueprints.length;
          },
          {
            isolationLevel:
              'Serializable',
          },
        );

      return {
        success: true,
        data: {
          message:
            'Fixtures generated successfully.',
          format: tournament.format,
          participants:
            registrations.length,
          fixtures: fixtureCount,
        },
        error: null,
      };
    } catch (error) {
      if (
        error instanceof
        ConflictException
      ) {
        throw error;
      }

      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        throw this.fixturesAlreadyGenerated();
      }

      throw error;
    }
  }

  async getFixtures(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
        select: {
          id: true,
          leagueId: true,
          visibility: true,
          createdByUserId: true,
          format: true,
          competitionFormat: true,
          legType: true,
          league: { select: { name: true } },
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    const canManage = await this.authorization.canManageTournament(userId, tournamentId);
    let canReadPublic = false;
    if (!canManage) {
      canReadPublic = await isPublicGlobalOrEventCupTournament(this.prisma, tournament);
      if (!canReadPublic) {
        await this.assertLeagueMember(userId, tournament.leagueId);
      }
    }
    await this.authorization.assertCanAccessTournamentVisibility(userId, tournament);

    if (canManage || !canReadPublic) {
      await this.ensureMatchesExist(
        tournamentId,
      );
    }

    const fixtures =
      await this.prisma.fixture.findMany({
        where: {
          tournamentId,
        },
        orderBy: {
          sequence: 'asc',
        },
        include: {
          match: {
            include: {
              confirmedResult: {
                select: {
                  homeScore: true,
                  awayScore: true,
                  homePenaltyScore: true,
                  awayPenaltyScore: true,
                  status: true,
                },
              },
            },
          },

          group: {
            select: {
              id: true,
              name: true,
              position: true,
            },
          },

          homeRegistration: {
            include: {
              members: {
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
          },

          awayRegistration: {
            include: {
              members: {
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
          },

          previousFixtures: {
            select: {
              id: true,
              fixtureCode: true,
              nextSlot: true,
            },
          },

          previousLoserFixtures: {
            select: {
              id: true,
              fixtureCode: true,
              loserNextSlot: true,
            },
          },
        },
      });

    const adjustmentRows = this.prisma.tournamentStandingAdjustment?.findMany
      ? await this.prisma.tournamentStandingAdjustment.findMany({
          where: { tournamentId, revokedAt: null },
          select: {
            registrationId: true,
            matchId: true,
            pointsDelta: true,
            goalsForDelta: true,
            goalsAgainstDelta: true,
          },
        })
      : [];
    const adjustmentsByMatch = groupAdjustmentsByMatch(adjustmentRows);

    const canonicalFixtures =
      deduplicateVisibleFixtureRecords(
        fixtures,
        tournament.competitionFormat,
        tournament.legType,
      );

    return {
      success: true,
      data: {
        format: tournament.format,
        competitionFormat: tournament.competitionFormat,
        legType: tournament.legType,

        fixtures:
          canonicalFixtures.map(
            (fixture) =>
              this.mapFixture(
                fixture,
                adjustmentsByMatch,
              ),
          ),
      },
      error: null,
    };
  }

  async updateSchedulingSettings(
    userId: string,
    tournamentId: string,
    dto: UpdateSchedulingSettingsDto,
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

    await this.authorization.assertCanManageTournament(userId, tournamentId);

    if (
      dto.dailyMatchLimit ===
        undefined &&
      dto.matchesPerParticipantPerDay ===
        undefined &&
      dto.matchDurationMinutes ===
        undefined &&
      dto.resultDeadlineHours ===
        undefined
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'NO_SETTINGS_SUBMITTED',
          message:
            'Submit at least one scheduling setting.',
        },
      });
    }

    const updated =
      await this.prisma.tournament.update({
        where: {
          id: tournamentId,
        },
        data: {
          dailyMatchLimit:
            dto.dailyMatchLimit,

          matchesPerParticipantPerDay:
            dto.matchesPerParticipantPerDay,

          matchDurationMinutes:
            dto.matchDurationMinutes,

          resultDeadlineHours:
            dto.resultDeadlineHours,
        },
      });

    return {
      success: true,
      data: {
        message:
          'Scheduling settings updated.',
        settings: {
          dailyMatchLimit:
            updated.dailyMatchLimit,

          matchesPerParticipantPerDay:
            updated.matchesPerParticipantPerDay,

          matchDurationMinutes:
            updated.matchDurationMinutes,

          resultDeadlineHours:
            updated.resultDeadlineHours,
        },
      },
      error: null,
    };
  }

  async smartSchedule(
    userId: string,
    tournamentId: string,
    dto: SmartScheduleDto,
  ) {
    const tournament = await this.prisma.tournament.findUnique({ where: { id: tournamentId } });
    if (!tournament) throw this.tournamentNotFound();
    await this.authorization.assertCanManageFixtures(userId, tournamentId);

    const slotMinutes = dto.slotMinutes ?? tournament.matchDurationMinutes;
    const horizonDays = dto.horizonDays ?? 30;
    const requestedStart = dto.startAt ? new Date(dto.startAt) : new Date(Date.now() + 15 * 60_000);
    if (Number.isNaN(requestedStart.getTime()) || requestedStart.getTime() < Date.now() - 60_000) {
      throw new BadRequestException('Smart schedule start time is invalid or in the past.');
    }

    const [scheduled, unscheduled] = await Promise.all([
      this.prisma.fixture.findMany({
        where: { tournamentId, scheduledAt: { not: null }, status: { not: 'CANCELLED' } },
        select: { scheduledAt: true, homeRegistrationId: true, awayRegistrationId: true },
      }),
      this.prisma.fixture.findMany({
        where: { tournamentId, scheduledAt: null, status: 'UNSCHEDULED' },
        orderBy: { sequence: 'asc' },
        select: {
          id: true,
          fixtureCode: true,
          homeRegistrationId: true,
          awayRegistrationId: true,
        },
      }),
    ]);

    const dailyTotals = new Map<string, number>();
    const participantDaily = new Map<string, number>();
    const dayKey = (date: Date) => this.istDayKey(date);
    const participantsFor = (fixture: { homeRegistrationId: string | null; awayRegistrationId: string | null }) =>
      [fixture.homeRegistrationId, fixture.awayRegistrationId].filter((id): id is string => Boolean(id));

    for (const fixture of scheduled) {
      if (!fixture.scheduledAt) continue;
      const key = dayKey(fixture.scheduledAt);
      dailyTotals.set(key, (dailyTotals.get(key) ?? 0) + 1);
      for (const participant of participantsFor(fixture)) {
        const participantKey = `${participant}:${key}`;
        participantDaily.set(participantKey, (participantDaily.get(participantKey) ?? 0) + 1);
      }
    }

    const proposals: Array<{ fixtureId: string; fixtureCode: string; scheduledAt: string; resultDeadlineAt: string; }> = [];
    const conflicts: Array<{ fixtureId: string; fixtureCode: string; code: string; message: string; }> = [];
    let cursor = new Date(requestedStart);
    const horizon = new Date(requestedStart.getTime() + horizonDays * 24 * 60 * 60_000);

    for (const fixture of unscheduled) {
      const participants = participantsFor(fixture);
      let placed = false;
      let attempts = 0;
      while (cursor < horizon && attempts < horizonDays * 24 * 12) {
        attempts += 1;
        const key = dayKey(cursor);
        const dayTotal = dailyTotals.get(key) ?? 0;
        const participantBlocked = participants.some((participant) =>
          (participantDaily.get(`${participant}:${key}`) ?? 0) >= tournament.matchesPerParticipantPerDay,
        );
        if (dayTotal >= tournament.dailyMatchLimit || participantBlocked) {
          const nextDay = new Date(cursor);
          nextDay.setUTCDate(nextDay.getUTCDate() + 1);
          nextDay.setUTCHours(9, 0, 0, 0);
          cursor = nextDay;
          continue;
        }

        const scheduledAt = new Date(cursor);
        const resultDeadlineAt = new Date(scheduledAt.getTime() + tournament.resultDeadlineHours * 60 * 60_000);
        proposals.push({ fixtureId: fixture.id, fixtureCode: fixture.fixtureCode, scheduledAt: scheduledAt.toISOString(), resultDeadlineAt: resultDeadlineAt.toISOString() });
        dailyTotals.set(key, dayTotal + 1);
        for (const participant of participants) {
          const participantKey = `${participant}:${key}`;
          participantDaily.set(participantKey, (participantDaily.get(participantKey) ?? 0) + 1);
        }
        cursor = new Date(cursor.getTime() + slotMinutes * 60_000);
        placed = true;
        break;
      }

      if (!placed) {
        const horizonDayKeys = new Set<string>();
        const dayCursor = new Date(requestedStart);
        while (dayCursor < horizon) {
          horizonDayKeys.add(dayKey(dayCursor));
          dayCursor.setUTCDate(dayCursor.getUTCDate() + 1);
        }
        const hasGlobalCapacity = [...horizonDayKeys].some(
          (key) => (dailyTotals.get(key) ?? 0) < tournament.dailyMatchLimit,
        );
        conflicts.push({
          fixtureId: fixture.id,
          fixtureCode: fixture.fixtureCode,
          code: hasGlobalCapacity ? 'PARTICIPANT_CAPACITY' : 'HORIZON_EXCEEDED',
          message: hasGlobalCapacity
            ? 'The participants have reached their daily match limit across the selected horizon.'
            : 'No slot satisfies the tournament daily match limit within the selected horizon.',
        });
      }
    }

    const shouldApply = dto.apply === true;
    if (shouldApply && conflicts.length === 0 && proposals.length > 0) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        for (const proposal of proposals) {
          const updated = await tx.fixture.updateMany({
            where: { id: proposal.fixtureId, tournamentId, scheduledAt: null, status: 'UNSCHEDULED' },
            data: {
              scheduledAt: new Date(proposal.scheduledAt),
              resultDeadlineAt: new Date(proposal.resultDeadlineAt),
              status: 'SCHEDULED',
            },
          });
          if (updated.count !== 1) {
            throw new ConflictException({ success: false, data: null, error: { code: 'SCHEDULE_INPUTS_CHANGED', message: 'A fixture changed while the schedule was being applied. Preview again.' } });
          }
          await tx.match.updateMany({ where: { fixtureId: proposal.fixtureId }, data: { status: 'SCHEDULED', homeReadyAt: null, awayReadyAt: null } });
        }
      }, { isolationLevel: 'Serializable' });
    }

    return {
      success: true,
      data: {
        applied: shouldApply && conflicts.length === 0,
        settings: { slotMinutes, horizonDays, dailyMatchLimit: tournament.dailyMatchLimit, matchesPerParticipantPerDay: tournament.matchesPerParticipantPerDay },
        proposals,
        conflicts,
      },
      error: null,
    };
  }


  async scheduleMatchdays(
    userId: string,
    tournamentId: string,
    dto: ScheduleMatchdaysDto,
  ) {
    const tournament = await this.prisma.tournament.findUnique({
      where: { id: tournamentId },
      select: { id: true, resultDeadlineHours: true },
    });
    if (!tournament) throw this.tournamentNotFound();
    await this.authorization.assertCanManageFixtures(userId, tournamentId);

    if (dto.startDate && !isValidCalendarDate(dto.startDate)) {
      throw new BadRequestException('Start date must be a valid YYYY-MM-DD calendar date.');
    }
    for (const item of dto.matchdayDates ?? []) {
      if (!isValidCalendarDate(item.date)) {
        throw new BadRequestException(`Invalid calendar date for Matchday ${item.matchday}.`);
      }
    }
    if (!dto.startDate && !(dto.matchdayDates?.length)) {
      throw new BadRequestException('Choose a start date or at least one matchday date.');
    }

    const fixtures = await this.prisma.fixture.findMany({
      where: {
        tournamentId,
        status: { notIn: ['CANCELLED'] },
      },
      orderBy: [{ matchday: 'asc' }, { roundNumber: 'asc' }, { sequence: 'asc' }],
      select: {
        id: true,
        matchday: true,
        roundNumber: true,
        status: true,
        scheduledAt: true,
        match: {
          select: {
            id: true,
            status: true,
            confirmedResultSubmissionId: true,
          },
        },
      },
    });

    const matchdays = fixtures.map((f) => f.matchday ?? f.roundNumber);
    const dateMap = resolveMatchdayDateMap(matchdays, {
      startDate: dto.startDate,
      intervalDays: dto.intervalDays ?? 1,
      defaultMatchTime: dto.defaultMatchTime ?? '20:00',
      timezoneOffsetMinutes: dto.timezoneOffsetMinutes ?? -330,
      matchdayDates: dto.matchdayDates,
    });

    const overwrite = dto.overwriteExisting === true;
    const includeActiveAndCompleted = dto.includeActiveAndCompleted === true;
    const lockedStatuses = new Set(['COMPLETED', 'LIVE', 'FORFEIT', 'CANCELLED']);
    const updates: Array<{
      id: string;
      matchId: string | null;
      matchStatus: string | null;
      matchday: number;
      date: string;
      scheduledAt: Date;
      resultDeadlineAt: Date;
      dateOnlyLabel: boolean;
    }> = [];
    let skippedLockedCount = 0;
    let skippedAlreadyDatedCount = 0;
    let skippedCount = 0;

    for (const fixture of fixtures) {
      const md = fixture.matchday ?? fixture.roundNumber;
      const target = dateMap.get(md);
      if (!target) {
        skippedCount += 1;
        continue;
      }
      const isLocked =
        lockedStatuses.has(fixture.status) ||
        lockedStatuses.has(fixture.match?.status ?? '') ||
        Boolean(fixture.match?.confirmedResultSubmissionId);

      if (isLocked && (!includeActiveAndCompleted || fixture.status === 'CANCELLED')) {
        skippedLockedCount += 1;
        skippedCount += 1;
        continue;
      }
      if (!overwrite && fixture.scheduledAt) {
        skippedAlreadyDatedCount += 1;
        skippedCount += 1;
        continue;
      }
      const resultDeadlineAt = new Date(
        target.scheduledAt.getTime() + tournament.resultDeadlineHours * 60 * 60_000,
      );
      updates.push({
        id: fixture.id,
        matchId: fixture.match?.id ?? null,
        matchStatus: fixture.match?.status ?? null,
        matchday: md,
        date: target.date,
        scheduledAt: target.scheduledAt,
        resultDeadlineAt,
        dateOnlyLabel: isLocked,
      });
    }

    if (updates.length > 0) {
      await this.prisma.$transactionWithRetry(async (tx) => {
        for (const item of updates) {
          if (item.dateOnlyLabel) {
            // Preserve live/completed status, deadlines, matches and scores; only label matchday date.
            await tx.fixture.update({
              where: { id: item.id },
              data: { scheduledAt: item.scheduledAt },
            });
            continue;
          }
          await tx.fixture.update({
            where: { id: item.id },
            data: {
              scheduledAt: item.scheduledAt,
              resultDeadlineAt: item.resultDeadlineAt,
              status: 'SCHEDULED',
            },
          });
          if (
            item.matchId &&
            (item.matchStatus === 'UNSCHEDULED' ||
              item.matchStatus === 'PENDING' ||
              item.matchStatus === 'SCHEDULED')
          ) {
            await tx.match.update({
              where: { id: item.matchId },
              data: { status: 'SCHEDULED' },
            });
          }
        }
      });
    }

    const scheduleSummary = Array.from(dateMap.entries())
      .sort(([a], [b]) => a - b)
      .map(([matchday, entry]) => ({
        matchday,
        date: entry.date,
        time: entry.time,
        scheduledAt: entry.scheduledAt.toISOString(),
        fixtureCount: updates.filter((u) => u.matchday === matchday).length,
      }));

    const message =
      updates.length > 0
        ? `Saved matchday dates for ${updates.length} fixture${updates.length === 1 ? '' : 's'}${skippedLockedCount > 0 ? ` (${skippedLockedCount} live/completed skipped)` : ''}.`
        : skippedAlreadyDatedCount > 0
          ? `All ${skippedAlreadyDatedCount} matching fixtures already have dates. Enable "Replace already scheduled matchday dates" to update them.`
          : skippedLockedCount > 0
            ? `All ${skippedLockedCount} matching fixtures are live or completed. Enable "Also label dates on live & completed matches" to add missing dates safely.`
            : 'No fixtures needed date updates.';

    return {
      success: true,
      data: {
        message,
        updatedCount: updates.length,
        skippedCount,
        skippedLockedCount,
        skippedAlreadyDatedCount,
        schedule: scheduleSummary,
      },
      error: null,
    };
  }

  async scheduleFixture(
    userId: string,
    fixtureId: string,
    dto: ScheduleFixtureDto,
  ) {
    const fixture =
      await this.prisma.fixture.findUnique({
        where: {
          id: fixtureId,
        },
        include: {
          tournament: true,
          match: true,
          group: { select: { name: true } },
        },
      });

    if (!fixture) {
      throw this.fixtureNotFound();
    }

    await this.authorization.assertCanManageFixtures(
      userId,
      fixture.tournamentId,
    );

    if (
      fixture.status ===
        'COMPLETED' ||
      fixture.status ===
        'CANCELLED' ||
      fixture.status ===
        'LIVE' ||
      fixture.match?.status ===
        'LIVE' ||
      fixture.match?.status ===
        'COMPLETED' ||
      fixture.match?.status ===
        'CANCELLED' ||
      Boolean(fixture.match?.confirmedResultSubmissionId)
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'FIXTURE_LOCKED',
          message:
            fixture.status === 'LIVE' || fixture.match?.status === 'LIVE'
              ? 'Live matches cannot be rescheduled while in progress.'
              : 'Completed or cancelled fixtures cannot be scheduled.',
        },
      });
    }

    const scheduledAt =
      new Date(dto.scheduledAt);

    if (
      Number.isNaN(
        scheduledAt.getTime(),
      )
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'INVALID_SCHEDULE_TIME',
          message:
            'Fixture schedule time is invalid.',
        },
      });
    }

    if (
      scheduledAt.getTime() <
      Date.now() - 60_000
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'SCHEDULE_IN_PAST',
          message:
            'A fixture cannot be scheduled in the past.',
        },
      });
    }

    const proposedMatchday =
      dto.matchday ??
      fixture.matchday;

    const isCanonicalRoundRobin =
      fixture.phase !==
        'PLAYOFF' &&
      fixture.tournament.format ===
        'ROUND_ROBIN' &&
      fixture.tournament
        .competitionFormat !==
        'CUSTOM_MANUAL';

    if (
      isCanonicalRoundRobin
    ) {
      if (
        proposedMatchday ===
          null ||
        !Number.isInteger(
          proposedMatchday,
        ) ||
        proposedMatchday <
          1
      ) {
        throw new BadRequestException({
          success: false,
          data: null,

          error: {
            code:
              'INVALID_MATCHDAY',

            message:
              'Round Robin fixtures require a valid Matchday.',
          },
        });
      }

      await this.assertRoundRobinSchedulingIntegrity(
        fixture,
        proposedMatchday,
      );
    }

    // Bucket daily scheduling limits in IST (UTC+05:30) rather than UTC midnight.
    const { dayStart, dayEnd } = this.istDayBounds(scheduledAt);

    const dayFixtures =
      await this.prisma.fixture.findMany({
        where: {
          tournamentId:
            fixture.tournamentId,

          id: {
            not: fixture.id,
          },

          scheduledAt: {
            gte: dayStart,
            lt: dayEnd,
          },

          status: {
            not: 'CANCELLED',
          },
        },

        select: {
          id: true,
          scheduledAt: true,
          homeRegistrationId: true,
          awayRegistrationId: true,
        },
      });

    if (
      dayFixtures.length >=
      fixture.tournament
        .dailyMatchLimit
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'DAILY_MATCH_LIMIT_REACHED',
          message: `This tournament allows a maximum of ${fixture.tournament.dailyMatchLimit} matches per day.`,
        },
      });
    }

    const participants = [
      fixture.homeRegistrationId,
      fixture.awayRegistrationId,
    ].filter(
      (
        value,
      ): value is string =>
        Boolean(value),
    );

    for (
      const participantId
      of participants
    ) {
      const matchesToday =
        dayFixtures.filter(
          (other) =>
            other.homeRegistrationId ===
              participantId ||
            other.awayRegistrationId ===
              participantId,
        ).length;

      if (
        matchesToday >=
        fixture.tournament
          .matchesPerParticipantPerDay
      ) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code:
              'PARTICIPANT_DAILY_LIMIT_REACHED',

            message:
              `A participant cannot play more than ${fixture.tournament.matchesPerParticipantPerDay} match(es) per day.`,
          },
        });
      }
    }

    const durationMs =
      fixture.tournament
        .matchDurationMinutes *
      60_000;

    const newEnd =
      new Date(
        scheduledAt.getTime() +
          durationMs,
      );

    const overlapStart =
      new Date(
        scheduledAt.getTime() -
          durationMs,
      );

    const overlappingFixtures =
      await this.prisma.fixture.findMany({
        where: {
          tournamentId:
            fixture.tournamentId,

          id: {
            not: fixture.id,
          },

          status: {
            in: [
              'SCHEDULED',
              'LIVE',
            ],
          },

          scheduledAt: {
            gt: overlapStart,
            lt: newEnd,
          },

          ...(participants.length > 0
            ? {
                OR: [
                  {
                    homeRegistrationId:
                      {
                        in: participants,
                      },
                  },
                  {
                    awayRegistrationId:
                      {
                        in: participants,
                      },
                  },
                ],
              }
            : {}),
        },

        select: {
          fixtureCode: true,
        },
      });

    if (
      participants.length > 0 &&
      overlappingFixtures.length >
        0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'PARTICIPANT_SCHEDULE_CONFLICT',

          message:
            `A participant already has an overlapping fixture (${overlappingFixtures[0].fixtureCode}).`,
        },
      });
    }

    await this.ensureMatchExists(
      fixture.tournamentId,
      fixture.id,
    );

    await this.prisma.$transaction(
      async (tx) => {
        await tx.fixture.update({
          where: {
            id: fixture.id,
          },

          data: {
            scheduledAt,

            resultDeadlineAt: new Date(
              scheduledAt.getTime() +
                fixture.tournament.resultDeadlineHours *
                60 *
                60_000,
            ),

            venue:
              dto.venue?.trim() ||
              null,

            matchday:
              proposedMatchday,

            roundNumber:
              isCanonicalRoundRobin &&
              proposedMatchday !==
                null
                ? proposedMatchday
                : dto.roundNumber ??
                  fixture.roundNumber,

            roundName:
              isCanonicalRoundRobin &&
              proposedMatchday !==
                null
                ? `${this.roundNameGroupPrefix(fixture)}MATCHDAY ${proposedMatchday}`
                : dto.roundName?.trim() ||
                  fixture.roundName,

            status:
              'SCHEDULED',
          },
        });

        await tx.match.update({
          where: {
            fixtureId:
              fixture.id,
          },

          data: {
            status:
              'SCHEDULED',

            homeReadyAt:
              null,

            awayReadyAt:
              null,
          },
        });
      },
    );

    const scheduledMatch =
      await this.prisma.match.findUnique({
        where: {
          fixtureId:
            fixture.id,
        },

        select: {
          id: true,
        },
      });

    if (
      scheduledMatch
    ) {
      this.realtime.publish(
        scheduledMatch.id,
        'fixture_scheduled',
        {
          scheduledAt:
            scheduledAt.toISOString(),

          venue:
            dto.venue?.trim() ||
            null,
        },
      );
    }

    return {
      success: true,
      data: {
        message:
          fixture.scheduledAt
            ? 'Fixture rescheduled successfully.'
            : 'Fixture scheduled successfully.',
      },
      error: null,
    };
  }

  async postponeFixture(
    userId: string,
    fixtureId: string,
  ) {
    const fixture =
      await this.getFixtureForManager(
        userId,
        fixtureId,
      );

    await this.ensureMatchExists(
      fixture.tournamentId,
      fixture.id,
    );

    const postponedMatchId = await this.prisma.$transactionWithRetry(
      async (tx) => {
        const currentFixture = await tx.fixture.findUnique({
          where: { id: fixture.id },
          select: {
            id: true,
            status: true,
            match: {
              select: {
                id: true,
                status: true,
                confirmedResultSubmissionId: true,
              },
            },
          },
        });

        const locked = new Set(['LIVE', 'COMPLETED', 'CANCELLED']);
        if (
          !currentFixture ||
          locked.has(currentFixture.status) ||
          (currentFixture.match && locked.has(currentFixture.match.status)) ||
          Boolean(currentFixture.match?.confirmedResultSubmissionId)
        ) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'FIXTURE_LOCKED',
              message:
                'Live, completed, or cancelled fixtures cannot be postponed.',
            },
          });
        }

        await tx.fixture.update({
          where: { id: fixture.id },
          data: {
            status: 'POSTPONED',
            scheduledAt: null,
            resultDeadlineAt: null,
          },
        });

        const updatedMatch = await tx.match.update({
          where: { fixtureId: fixture.id },
          data: {
            status: 'POSTPONED',
            homeReadyAt: null,
            awayReadyAt: null,
          },
          select: { id: true },
        });

        return updatedMatch.id;
      },
      { isolationLevel: 'Serializable' },
    );

    if (postponedMatchId) {
      this.realtime.publish(
        postponedMatchId,
        'fixture_postponed',
      );
    }

    return {
      success: true,
      data: {
        message:
          'Fixture postponed successfully.',
      },
      error: null,
    };
  }

  async cancelFixture(
    userId: string,
    fixtureId: string,
  ) {
    const fixture =
      await this.getFixtureForManager(
        userId,
        fixtureId,
      );

    await this.ensureMatchExists(
      fixture.tournamentId,
      fixture.id,
    );

    const cancelledMatchId = await this.prisma.$transactionWithRetry(
      async (tx) => {
        const currentFixture = await tx.fixture.findUnique({
          where: { id: fixture.id },
          select: {
            id: true,
            status: true,
            match: { select: { id: true, status: true, confirmedResultSubmissionId: true } },
          },
        });
        if (!currentFixture || currentFixture.status === 'COMPLETED') {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'COMPLETED_FIXTURE_LOCKED',
              message: 'A completed fixture cannot be cancelled.',
            },
          });
        }
        if (
          currentFixture.status === 'LIVE' ||
          currentFixture.match?.status === 'LIVE'
        ) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'LIVE_FIXTURE_LOCKED',
              message: 'A live fixture cannot be cancelled while in progress.',
            },
          });
        }
        if (currentFixture.match?.confirmedResultSubmissionId) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'CONFIRMED_RESULT_LOCKED',
              message: 'A fixture with a confirmed result cannot be cancelled.',
            },
          });
        }

        await tx.fixture.update({
          where: { id: fixture.id },
          data: { status: 'CANCELLED' },
        });

        const updatedMatch = await tx.match.update({
          where: { fixtureId: fixture.id },
          data: {
            status: 'CANCELLED',
            homeReadyAt: null,
            awayReadyAt: null,
          },
          select: { id: true },
        });

        if (tx.matchPrediction?.updateMany) {
          await tx.matchPrediction.updateMany({
            where: { matchId: updatedMatch.id, status: 'PENDING' },
            data: { status: 'VOID', rewardCoins: 0, settledAt: new Date() },
          });
        }

        return updatedMatch.id;
      },
      { isolationLevel: 'Serializable' },
    );

    if (cancelledMatchId) {
      this.realtime.publish(
        cancelledMatchId,
        'fixture_cancelled',
      );
    }

    return {
      success: true,
      data: {
        message:
          'Fixture cancelled successfully.',
      },
      error: null,
    };
  }

  private async assertRoundRobinSchedulingIntegrity(
    fixture: any,
    proposedMatchday: number,
  ) {
    const homeRegistrationId =
      fixture.homeRegistrationId;

    const awayRegistrationId =
      fixture.awayRegistrationId;

    if (
      !homeRegistrationId ||
      !awayRegistrationId
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'FIXTURE_PARTICIPANTS_REQUIRED',

          message:
            'Both participants must be assigned before scheduling this Round Robin fixture.',
        },
      });
    }

    if (
      homeRegistrationId ===
      awayRegistrationId
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'SELF_FIXTURE_NOT_ALLOWED',

          message:
            'A participant cannot play against itself.',
        },
      });
    }

    const registrationCount =
      await this.prisma.tournamentRegistration.count({
        where: {
          tournamentId:
            fixture.tournamentId,

          status:
            'APPROVED',

          ...(fixture.groupId
            ? {
                groupId:
                  fixture.groupId,
              }
            : {}),
        },
      });

    const roundsPerLeg =
      roundRobinRoundsPerLeg(
        registrationCount,
      );

    const homeAway =
      fixture.tournament
        .competitionFormat ===
        'DOUBLE_ROUND_ROBIN' ||
      fixture.tournament
        .legType ===
        'HOME_AWAY';

    const maxMatchday =
      roundsPerLeg *
      (
        homeAway
          ? 2
          : 1
      );

    if (
      roundsPerLeg < 1 ||
      proposedMatchday >
        maxMatchday
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'MATCHDAY_OUT_OF_RANGE',

          message:
            `Matchday must be between 1 and ${maxMatchday} for this Round Robin format.`,
        },
      });
    }

    const participants = [
      homeRegistrationId,
      awayRegistrationId,
    ];

    const participantConflict =
      await this.prisma.fixture.findFirst({
        where: {
          tournamentId:
            fixture.tournamentId,

          id: {
            not:
              fixture.id,
          },

          groupId:
            fixture.groupId,

          matchday:
            proposedMatchday,

          status: {
            not:
              'CANCELLED',
          },

          OR: [
            {
              homeRegistrationId: {
                in:
                  participants,
              },
            },
            {
              awayRegistrationId: {
                in:
                  participants,
              },
            },
          ],
        },

        select: {
          fixtureCode:
            true,
        },
      });

    if (
      participantConflict
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'PARTICIPANT_MATCHDAY_CONFLICT',

          message:
            `A participant already has another fixture in Matchday ${proposedMatchday} (${participantConflict.fixtureCode}).`,
        },
      });
    }

    let legFilter:
      Record<string, unknown> =
      {};

    if (
      homeAway &&
      roundsPerLeg >
        0
    ) {
      legFilter =
        proposedMatchday <=
        roundsPerLeg
          ? {
              matchday: {
                gte: 1,
                lte:
                  roundsPerLeg,
              },
            }
          : {
              matchday: {
                gt:
                  roundsPerLeg,
                lte:
                  roundsPerLeg *
                  2,
              },
            };
    }

    const duplicatePair =
      await this.prisma.fixture.findFirst({
        where: {
          tournamentId:
            fixture.tournamentId,

          id: {
            not:
              fixture.id,
          },

          groupId:
            fixture.groupId,

          status: {
            not:
              'CANCELLED',
          },

          ...legFilter,

          OR: [
            {
              homeRegistrationId,
              awayRegistrationId,
            },
            {
              homeRegistrationId:
                awayRegistrationId,

              awayRegistrationId:
                homeRegistrationId,
            },
          ],
        },

        select: {
          fixtureCode:
            true,
          matchday:
            true,
        },
      });

    if (
      duplicatePair
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'DUPLICATE_PAIRING',

          message:
            homeAway
              ? `This pairing already exists in the same Home/Away leg (${duplicatePair.fixtureCode}).`
              : `This pairing already exists in this Round Robin tournament (${duplicatePair.fixtureCode}).`,
        },
      });
    }
  }


  private async getFixtureForManager(
    userId: string,
    fixtureId: string,
  ) {
    const fixture =
      await this.prisma.fixture.findUnique({
        where: {
          id: fixtureId,
        },
        include: {
          tournament: true,
        },
      });

    if (!fixture) {
      throw this.fixtureNotFound();
    }

    await this.authorization.assertCanManageFixtures(
      userId,
      fixture.tournamentId,
    );

    return fixture;
  }

  private async ensureMatchesExist(
    tournamentId: string,
  ) {
    const fixtures =
      await this.prisma.fixture.findMany({
        where: {
          tournamentId,
        },
        select: {
          id: true,
          match: { select: { id: true, matchCode: true } },
        },
      });

    const missingIds = fixtures
      .filter((fixture) => !fixture.match)
      .map((fixture) => fixture.id);

    if (missingIds.length > 0 && typeof this.prisma.match.createMany === 'function') {
      await this.prisma.match.createMany({
        data: missingIds.map((fixtureId) => ({
          tournamentId,
          fixtureId,
        })),
        skipDuplicates: true,
      });
    } else if (missingIds.length > 0) {
      for (const fixtureId of missingIds) {
        await this.ensureMatchExists(tournamentId, fixtureId);
      }
      return;
    }

    const uncodedIds = new Set(
      fixtures
        .filter((fixture) => fixture.match && !fixture.match.matchCode)
        .map((fixture) => fixture.id),
    );
    if (missingIds.length === 0 && uncodedIds.size === 0) return;

    const needsCode = await this.prisma.match.findMany({
      where: {
        tournamentId,
        matchCode: null,
      },
      select: { id: true, serialNumber: true },
    });
    if (needsCode.length > 0) {
      await Promise.all(
        needsCode.map((match) =>
          this.prisma.match.update({
            where: { id: match.id },
            data: { matchCode: `FCA-M-${String(match.serialNumber).padStart(6, '0')}` },
          }),
        ),
      );
    }
  }

  private async ensureMatchExists(
    tournamentId: string,
    fixtureId: string,
  ) {
    const existing =
      await this.prisma.match.findUnique({
        where: {
          fixtureId,
        },
      });

    if (existing) {
      return existing;
    }

    try {
      return await this.createMatchForFixture(
        this.prisma,
        tournamentId,
        fixtureId,
      );
    } catch (error) {
      if (
        typeof error === 'object' &&
        error !== null &&
        'code' in error &&
        error.code === 'P2002'
      ) {
        return this.prisma.match.findUniqueOrThrow({
          where: {
            fixtureId,
          },
        });
      }

      throw error;
    }
  }

  private async createMatchForFixture(
    client: any,
    tournamentId: string,
    fixtureId: string,
  ) {
    const match =
      await client.match.create({
        data: {
          tournamentId,
          fixtureId,
        },
      });

    const matchCode =
      `FCA-M-${String(
        match.serialNumber,
      ).padStart(6, '0')}`;

    return client.match.update({
      where: {
        id: match.id,
      },
      data: {
        matchCode,
      },
    });
  }

  private async connectUniversalSource(
    tx: any,
    source:
      PlayoffSourceRef |
      null,
    targetFixtureId:
      string,
    targetSlot:
      'HOME' |
      'AWAY',
    fixtureIds:
      Map<
        string,
        string
      >,
  ) {
    if (!source) {
      return;
    }

    const sourceFixtureId =
      fixtureIds.get(
        source.key,
      );

    if (!sourceFixtureId) {
      throw new Error(
        `Missing playoff source fixture: ${source.key}`,
      );
    }

    await tx.fixture.update({
      where: {
        id:
          sourceFixtureId,
      },
      data:
        source.outcome ===
        'WINNER'
          ? {
              nextFixtureId:
                targetFixtureId,
              nextSlot:
                targetSlot,
            }
          : {
              loserNextFixtureId:
                targetFixtureId,
              loserNextSlot:
                targetSlot,
            },
    });
  }


  private shuffle<T>(
    values:
      T[],
  ) {
    const shuffled = [
      ...values,
    ];

    for (
      let index =
        shuffled.length -
        1;
      index >
        0;
      index--
    ) {
      const other =
        randomInt(
          0,
          index +
            1,
        );

      [
        shuffled[
          index
        ],
        shuffled[
          other
        ],
      ] = [
        shuffled[
          other
        ]!,
        shuffled[
          index
        ]!,
      ];
    }

    return shuffled;
  }


  private async connectPreviousFixtures(
    tx: any,
    blueprint: FixtureBlueprint,
    fixtureId: string,
    fixtureIds:
      Map<string, string>,
  ) {
    if (
      blueprint.homeSourceKey
    ) {
      const sourceFixtureId =
        fixtureIds.get(
          blueprint.homeSourceKey,
        );

      if (!sourceFixtureId) {
        throw new Error(
          `Missing source fixture: ${blueprint.homeSourceKey}`,
        );
      }

      await tx.fixture.update({
        where: {
          id: sourceFixtureId,
        },
        data: {
          nextFixtureId:
            fixtureId,
          nextSlot: 'HOME',
        },
      });
    }

    if (
      blueprint.awaySourceKey
    ) {
      const sourceFixtureId =
        fixtureIds.get(
          blueprint.awaySourceKey,
        );

      if (!sourceFixtureId) {
        throw new Error(
          `Missing source fixture: ${blueprint.awaySourceKey}`,
        );
      }

      await tx.fixture.update({
        where: {
          id: sourceFixtureId,
        },
        data: {
          nextFixtureId:
            fixtureId,
          nextSlot: 'AWAY',
        },
      });
    }
  }

  private mapFixture(
    fixture: any,
    adjustmentsByMatch?: ReadonlyMap<string, import('../results/standing-adjustments.js').StandingAdjustmentRecord[]>,
  ) {
    const homeSource =
      fixture.previousFixtures.find(
        (previous: any) =>
          previous.nextSlot ===
          'HOME',
      );

    const awaySource =
      fixture.previousFixtures.find(
        (previous: any) =>
          previous.nextSlot ===
          'AWAY',
      );

    const homeLoserSource =
      fixture.previousLoserFixtures?.find(
        (previous: any) =>
          previous.loserNextSlot ===
          'HOME',
      );

    const awayLoserSource =
      fixture.previousLoserFixtures?.find(
        (previous: any) =>
          previous.loserNextSlot ===
          'AWAY',
      );

    return {
      id: fixture.id,
      fixtureCode:
        fixture.fixtureCode,
      sequence:
        fixture.sequence,
      matchday:
        fixture.matchday,
      roundNumber:
        fixture.roundNumber,
      roundName:
        fixture.roundName,
      bracketPosition:
        fixture.bracketPosition,
      phase:
        fixture.phase,
      status:
        fixture.status,
      scheduledAt:
        fixture.scheduledAt,
      venue:
        fixture.venue,

      group:
        fixture.group
          ? {
              id:
                fixture.group.id,

              name:
                fixture.group.name,

              position:
                fixture.group.position,
            }
          : null,

      match: fixture.match
        ? {
            id:
              fixture.match.id,
            matchCode:
              fixture.match
                .matchCode,
            status:
              fixture.match
                .status,
            confirmedResult: fixture.match.confirmedResult
              ? {
                  homeScore: fixture.match.confirmedResult.homeScore,
                  awayScore: fixture.match.confirmedResult.awayScore,
                  homePenaltyScore: fixture.match.confirmedResult.homePenaltyScore,
                  awayPenaltyScore: fixture.match.confirmedResult.awayPenaltyScore,
                  status: fixture.match.confirmedResult.status,
                }
              : null,
            officialScore: fixture.match.confirmedResult && adjustmentsByMatch
              ? resolveOfficialMatchScore(
                  fixture.match.confirmedResult.homeScore,
                  fixture.match.confirmedResult.awayScore,
                  fixture.homeRegistrationId,
                  fixture.awayRegistrationId,
                  adjustmentsByMatch.get(fixture.match.id),
                )
              : null,
          }
        : null,

      home:
        this.mapRegistration(
          fixture.homeRegistration,
        ),

      away:
        this.mapRegistration(
          fixture.awayRegistration,
        ),

      awaySource:
        awaySource
          ? {
              id:
                awaySource.id,
              fixtureCode:
                awaySource.fixtureCode,
              outcome:
                'WINNER',
            }
          : awayLoserSource
            ? {
                id:
                  awayLoserSource.id,
                fixtureCode:
                  awayLoserSource.fixtureCode,
                outcome:
                  'LOSER',
              }
            : null,

      homeSource:
        homeSource
          ? {
              id:
                homeSource.id,
              fixtureCode:
                homeSource.fixtureCode,
              outcome:
                'WINNER',
            }
          : homeLoserSource
            ? {
                id:
                  homeLoserSource.id,
                fixtureCode:
                  homeLoserSource.fixtureCode,
                outcome:
                  'LOSER',
              }
            : null,
    };
  }

  private mapRegistration(
    registration: any,
  ) {
    if (!registration) {
      return null;
    }

    return {
      id:
        registration.id,

      entryName:
        registration.entryName,

      entryLogoUrl:
        registration.entryLogoUrl,

      members:
        registration.members.map(
          (member: any) => ({
            id:
              member.user.id,

            fullName:
              member.user.fullName,

            playerCode:
              member.user.player
                ?.playerCode ??
              null,

            inGameName:
              member.user.player
                ?.identity
                ?.inGameName ??
              null,
          }),
        ),
    };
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
          code:
            'LEAGUE_MEMBERSHIP_REQUIRED',

          message:
            'You must be a member of this League.',
        },
      });
    }
  }

  private createFixtureCode() {
    return `FCA-F-${randomUUID()
      .replaceAll('-', '')
      .slice(0, 10)
      .toUpperCase()}`;
  }

  private tournamentNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code:
          'TOURNAMENT_NOT_FOUND',

        message:
          'Tournament could not be found.',
      },
    });
  }

  private istDayBounds(date: Date): { dayStart: Date; dayEnd: Date } {
    const istOffsetMs = 330 * 60_000;
    const istShifted = new Date(date.getTime() + istOffsetMs);
    istShifted.setUTCHours(0, 0, 0, 0);
    const dayStart = new Date(istShifted.getTime() - istOffsetMs);
    return { dayStart, dayEnd: new Date(dayStart.getTime() + 86_400_000) };
  }

  private istDayKey(date: Date): string {
    const istOffsetMs = 330 * 60_000;
    return new Date(date.getTime() + istOffsetMs).toISOString().slice(0, 10);
  }

  private roundNameGroupPrefix(fixture: {
    groupId?: string | null;
    group?: { name: string } | null;
    roundName: string;
  }): string {
    if (fixture.group?.name) return `${fixture.group.name} - `;
    const match = fixture.roundName.match(/^(Group .+?\s*-\s*)/i);
    if (match) return match[1];
    return '';
  }

  private fixtureNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code:
          'FIXTURE_NOT_FOUND',

        message:
          'Fixture could not be found.',
      },
    });
  }

  private fixturesAlreadyGenerated() {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code:
          'FIXTURES_ALREADY_GENERATED',

        message:
          'Fixtures have already been generated for this tournament.',
      },
    });
  }
}
