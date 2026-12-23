import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FantasyService } from '../fantasy/fantasy.service.js';
import { refreshFantasyAfterResult } from './fantasy-result-hook.js';
import { PrismaService } from '../database/prisma.service.js';
import { Prisma } from '../generated/prisma/client.js';
import { MatchRealtimeService } from '../matches/match-realtime.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import {
  deduplicateFixtureRecords,
  isCanonicalCompletedFixture,
} from '../tournaments/fixture-deduplication.js';
import {
  canonicalizeRoundRobinStandingsFixtures,
} from './standings-integrity.js';
import type { CorrectResultDto } from './dto/correct-result.dto.js';
import type { ReverseResultDto } from './dto/reverse-result.dto.js';
import { calculateResultDelta } from './result-outcome.js';
import {
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
  summarizeStandingAdjustments,
} from './standing-adjustments.js';
import { duoGamesJson, duoPlayerDelta, duoSideGoals, parseDuoGames, validateDuoAggregate } from './duo-aggregate.js';
import { duoReplacementAliases, validateDuoFixtureResult } from './duo-progress.js';
import { resultPlayerIds } from './result-roster.js';
import { uclWinner, mirrorUclReturnLeg, assertUclFirstLegMutable } from './ucl-ties.js';

type Outcome = 'W' | 'D' | 'L';

interface SideDelta {
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  outcome: Outcome;
}

@Injectable()
export class ResultCorrectionService {
  constructor(
    private readonly prisma: PrismaService,

    private readonly authorization:
      AuthorizationService,

    private readonly realtime:
      MatchRealtimeService,
    @Optional() private readonly fantasy?: FantasyService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  async correctResult(
    adminUserId: string,
    matchId: string,
    dto: CorrectResultDto,
  ) {
    const initialMatch =
      await this.prisma.match.findUnique({
        where: {
          id: matchId,
        },
        include: {
          tournament: {
            include: {
              _count: {
                select: {
                  groups: true,
                },
              },
            },
          },
        },
      });

    if (!initialMatch) {
      throw this.matchNotFound();
    }

    await this.authorization.assertCanVerifyResult(
      adminUserId,
      matchId,
    );

    const response =
      await this.prisma.$transactionWithRetry(
      async (tx) => {
        const match =
          await tx.match.findUnique({
            where: {
              id: matchId,
            },

            include: {
              tournament: {
            include: {
              _count: {
                select: {
                  groups: true,
                },
              },
            },
          },

              confirmedResult: { include: { statEvents: { where: { type: 'APPLY' }, select: { payload: true } } } },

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

                  nextFixture: {
                    include: {
                      match: true,
                    },
                  },

                  loserNextFixture: {
                    include: {
                      match: true,
                    },
                  },
                },
              },
            },
          });

        if (!match) {
          throw this.matchNotFound();
        }

        if (!match.confirmedResult) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'NO_CONFIRMED_RESULT',
              message:
                'This match does not have a confirmed result to correct.',
            },
          });
        }

        const fixture = match.fixture;

        const home =
          fixture.homeRegistration;

        const away =
          fixture.awayRegistration;

        if (!home || !away) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code:
                'MATCH_PARTICIPANTS_NOT_READY',

              message:
                'Both participants must be resolved before correcting the result.',
            },
          });
        }

        if (match.tournament.mode !== 'TEAM' && (dto.homeScore > 99 || dto.awayScore > 99)) {
          throw new BadRequestException('Scores must be 99 or fewer goals per side.');
        }
        const rawDuoGames = dto.duoGames ?? [];
        const sideAliases = async (registration: typeof home, ids: string[]) => {
          const historical = ids.filter(id => !registration.members.some(member => member.userId === id));
          if (!historical.length) return new Map<string, string>();
          const history = await tx.auditLog.findMany({
            where: { action: 'TOURNAMENT_PLAYER_REPLACED', targetType: 'TournamentRegistration', targetId: registration.id },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { beforeData: true, afterData: true },
          });
          return duoReplacementAliases(registration.members, history, historical);
        };
        const duoGames = rawDuoGames.length && ['DUO', 'TEAM'].includes(match.tournament.mode) && match.tournament.duoAggregateEnabled
          ? validateDuoFixtureResult(match.tournament, home.members, away.members, dto, { revision: 0, games: [] }, {
              home: await sideAliases(home, rawDuoGames.map(game => game.homePlayerId)),
              away: await sideAliases(away, rawDuoGames.map(game => game.awayPlayerId)),
            }, true)
          : validateDuoAggregate(match.tournament, home.members, away.members, dto);

        const isUclKnockout = match.tournament.competitionFormat === 'UCL_CUP' && fixture.phase === 'PLAYOFF';
        if (isUclKnockout) await assertUclFirstLegMutable(tx, fixture);
        if (!isUclKnockout && (dto.homePenaltyScore != null || dto.awayPenaltyScore != null)) {
          throw new BadRequestException({ success: false, data: null, error: { code: 'PENALTIES_NOT_APPLICABLE', message: 'Penalty scores are only available for UCL knockout matches.' } });
        }
        if (
          !isUclKnockout && this.isKnockoutFixture(
            match.tournament.format,
            match.fixture.groupId,
            match.tournament._count.groups,
            match.fixture.phase,
          ) &&
          dto.homeScore ===
            dto.awayScore
        ) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code:
                'KNOCKOUT_DRAW_NOT_ALLOWED',

              message:
                'A Knockout result must have a winner.',
            },
          });
        }

        const oldResult =
          match.confirmedResult;

        const oldWinner =
          isUclKnockout ? await uclWinner(tx, fixture, oldResult) : this.getWinnerRegistrationId(
            home.id,
            away.id,
            oldResult.homeScore,
            oldResult.awayScore,
          );

        const newWinner =
          isUclKnockout ? await uclWinner(tx, fixture, dto) : this.getWinnerRegistrationId(
            home.id,
            away.id,
            dto.homeScore,
            dto.awayScore,
          );

        if (
          this.isKnockoutFixture(
            match.tournament.format,
            match.fixture.groupId,
            match.tournament._count.groups,
            match.fixture.phase,
          ) &&
          oldWinner !== newWinner
        ) {
          await this.updateKnockoutProgression(
            tx,
            fixture,
            oldWinner,
            newWinner,
          );
        }

        const existingReverse =
          await tx.matchResultStatEvent.findUnique({
            where: {
              resultSubmissionId_type: {
                resultSubmissionId:
                  oldResult.id,
                type: 'REVERSE',
              },
            },
          });

        if (!existingReverse) {
          await tx.matchResultStatEvent.create({
            data: {
              tournamentId:
                match.tournamentId,

              matchId:
                match.id,

              resultSubmissionId:
                oldResult.id,

              type: 'REVERSE',

              payload: {
                reason:
                  dto.reason,

                previousResult: {
                  homeScore:
                    oldResult.homeScore,

                  awayScore:
                    oldResult.awayScore,
                },

                correctedByUserId:
                  adminUserId,
              },
            },
          });
        }

        await tx.resultSubmission.update({
          where: {
            id:
              oldResult.id,
          },

          data: {
            status:
              'REJECTED',

            rejectionReason:
              `Corrected by admin: ${dto.reason}`,

            reviewedByUserId:
              adminUserId,

            reviewedAt:
              new Date(),
          },
        });

        const correctedResult =
          await tx.resultSubmission.create({
            data: {
              matchId:
                match.id,

              submittedByUserId:
                adminUserId,

              homeScore:
                dto.homeScore,

              awayScore:
                dto.awayScore,
              duoGames: duoGamesJson(duoGames),
              homePenaltyScore: dto.homePenaltyScore ?? null,
              awayPenaltyScore: dto.awayPenaltyScore ?? null,

              status:
                'CONFIRMED',

              reviewedByUserId:
                adminUserId,

              reviewedAt:
                new Date(),
            },
          });

        const homeDelta =
          this.calculateDelta(
            dto.homeScore,
            dto.awayScore,
          );

        const awayDelta =
          this.calculateDelta(
            dto.awayScore,
            dto.homeScore,
          );

        await tx.matchResultStatEvent.create({
          data: {
            tournamentId:
              match.tournamentId,

            matchId:
              match.id,

            resultSubmissionId:
              correctedResult.id,

            type: 'APPLY',

            payload: {
              correctionReason:
                dto.reason,

              home: {
                registrationId:
                  home.id,

                score:
                  dto.homeScore,

                delta: {
                  wins:
                    homeDelta.wins,

                  draws:
                    homeDelta.draws,

                  losses:
                    homeDelta.losses,

                  goalsFor:
                    homeDelta.goalsFor,

                  goalsAgainst:
                    homeDelta.goalsAgainst,

                  goalDifference:
                    homeDelta.goalDifference,

                  points:
                    homeDelta.points,

                  outcome:
                    homeDelta.outcome,
                },

                userIds:
                  duoGames
                    ? [...new Set(duoGames.map((game) => game.homePlayerId))]
                    : resultPlayerIds(oldResult, 'home', home.members),
              },

              away: {
                registrationId:
                  away.id,

                score:
                  dto.awayScore,

                delta: {
                  wins:
                    awayDelta.wins,

                  draws:
                    awayDelta.draws,

                  losses:
                    awayDelta.losses,

                  goalsFor:
                    awayDelta.goalsFor,

                  goalsAgainst:
                    awayDelta.goalsAgainst,

                  goalDifference:
                    awayDelta.goalDifference,

                  points:
                    awayDelta.points,

                  outcome:
                    awayDelta.outcome,
                },

                userIds:
                  duoGames
                    ? [...new Set(duoGames.map((game) => game.awayPlayerId))]
                    : resultPlayerIds(oldResult, 'away', away.members),
              },
            },
          },
        });

        await tx.match.update({
          where: {
            id:
              match.id,
          },

          data: {
            confirmedResultSubmissionId:
              correctedResult.id,

            status:
              'COMPLETED',
          },
        });

        await tx.fixture.update({
          where: {
            id:
              fixture.id,
          },

          data: {
            status:
              'COMPLETED',
          },
        });

        await this.rebuildTournamentStatistics(
          tx,
          match.tournamentId,
        );

        await this.reopenCompletedTournament(tx, match.tournamentId, match.tournament.status);

        return {
          success: true,

          data: {
            message:
              'Result corrected successfully. Old statistics were reversed and standings were recalculated.',

            result: {
              id:
                correctedResult.id,

              homeScore:
                correctedResult.homeScore,

              awayScore:
                correctedResult.awayScore,
            },
          },

          error: null,
        };
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    refreshFantasyAfterResult(this.fantasy, initialMatch.tournamentId);
    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
      ]).catch(() => {});
    }
    this.realtime.publish(
      matchId,
      'result_corrected',
      {
        homeScore:
          dto.homeScore,
        awayScore:
          dto.awayScore,
      },
    );

    return response;
  }

  async reverseResult(
    adminUserId: string,
    matchId: string,
    dto: ReverseResultDto,
  ) {
    const initialMatch =
      await this.prisma.match.findUnique({
        where: {
          id:
            matchId,
        },

        include: {
          tournament: {
            include: {
              _count: {
                select: {
                  groups: true,
                },
              },
            },
          },
        },
      });

    if (!initialMatch) {
      throw this.matchNotFound();
    }

    await this.authorization.assertCanVerifyResult(
      adminUserId,
      matchId,
    );

    const response =
      await this.prisma.$transactionWithRetry(
      async (tx) => {
        const match =
          await tx.match.findUnique({
            where: {
              id:
                matchId,
            },

            include: {
              tournament: {
            include: {
              _count: {
                select: {
                  groups: true,
                },
              },
            },
          },

              confirmedResult: true,

              fixture: {
                include: {
                  homeRegistration: true,
                  awayRegistration: true,

                  nextFixture: {
                    include: {
                      match: true,
                    },
                  },

                  loserNextFixture: {
                    include: {
                      match: true,
                    },
                  },
                },
              },
            },
          });

        if (!match) {
          throw this.matchNotFound();
        }

        if (!match.confirmedResult) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code:
                'NO_CONFIRMED_RESULT',

              message:
                'There is no confirmed result to reverse.',
            },
          });
        }

        const home =
          match.fixture
            .homeRegistration;

        const away =
          match.fixture
            .awayRegistration;

        if (!home || !away) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code:
                'MATCH_PARTICIPANTS_NOT_READY',

              message:
                'Match participants are not available.',
            },
          });
        }

        const oldResult =
          match.confirmedResult;

        const isUclKnockout = match.tournament.competitionFormat === 'UCL_CUP' && match.fixture.phase === 'PLAYOFF';
        if (isUclKnockout) await assertUclFirstLegMutable(tx, match.fixture);
        const oldWinner =
          isUclKnockout ? await uclWinner(tx, match.fixture, oldResult) : this.getWinnerRegistrationId(
            home.id,
            away.id,
            oldResult.homeScore,
            oldResult.awayScore,
          );

        if (
          this.isKnockoutFixture(
            match.tournament.format,
            match.fixture.groupId,
            match.tournament._count.groups,
            match.fixture.phase,
          ) &&
          oldWinner
        ) {
          await this.updateKnockoutProgression(
            tx,
            match.fixture,
            oldWinner,
            null,
          );
        }

        const existingReverse =
          await tx.matchResultStatEvent.findUnique({
            where: {
              resultSubmissionId_type: {
                resultSubmissionId:
                  oldResult.id,

                type:
                  'REVERSE',
              },
            },
          });

        if (!existingReverse) {
          await tx.matchResultStatEvent.create({
            data: {
              tournamentId:
                match.tournamentId,

              matchId:
                match.id,

              resultSubmissionId:
                oldResult.id,

              type:
                'REVERSE',

              payload: {
                reason:
                  dto.reason,

                removedResult: {
                  homeScore:
                    oldResult.homeScore,

                  awayScore:
                    oldResult.awayScore,
                },

                reversedByUserId:
                  adminUserId,
              },
            },
          });
        }

        await tx.resultSubmission.update({
          where: {
            id:
              oldResult.id,
          },

          data: {
            status:
              'REJECTED',

            rejectionReason:
              `Result reversed by admin: ${dto.reason}`,

            reviewedByUserId:
              adminUserId,

            reviewedAt:
              new Date(),
          },
        });

        const restoredMatchStatus =
          match.fixture.scheduledAt
            ? 'SCHEDULED'
            : 'UNSCHEDULED';

        const restoredFixtureStatus =
          match.fixture.scheduledAt
            ? 'SCHEDULED'
            : 'UNSCHEDULED';

        await tx.match.update({
          where: {
            id:
              match.id,
          },

          data: {
            confirmedResultSubmissionId:
              null,
            duoGameProgress: Prisma.DbNull,

            status:
              restoredMatchStatus,
          },
        });

        await tx.fixture.update({
          where: {
            id:
              match.fixture.id,
          },

          data: {
            status:
              restoredFixtureStatus,
          },
        });

        const activeResultCount =
          await this.rebuildTournamentStatistics(
            tx,
            match.tournamentId,
          );

        await this.reopenCompletedTournament(tx, match.tournamentId, match.tournament.status);

        if (
          activeResultCount === 0 &&
          match.tournament.status ===
            'ACTIVE'
        ) {
          await tx.tournament.update({
            where: {
              id:
                match.tournamentId,
            },

            data: {
              status:
                'REGISTRATION_CLOSED',
            },
          });
        }

        return {
          success: true,

          data: {
            message:
              'Confirmed result reversed successfully. Statistics and standings were rebuilt.',
          },

          error: null,
        };
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    refreshFantasyAfterResult(this.fantasy, initialMatch.tournamentId);
    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
      ]).catch(() => {});
    }
    this.realtime.publish(
      matchId,
      'result_reversed',
      {
        reason:
          dto.reason,
      },
    );

    return response;
  }

  private async rebuildTournamentStatistics(
    tx: any,
    tournamentId: string,
  ) {
    const tournament =
      await tx.tournament.findUnique({
        where: {
          id: tournamentId,
        },

        select: {
          format: true,
          duoAggregateEnabled: true,
          competitionFormat:
            true,
          legType:
            true,

          _count: {
            select: {
              groups: true,
            },
          },
        },
      });

    if (!tournament) {
      throw new NotFoundException({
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

    const registrations =
      await tx.tournamentRegistration.findMany({
        where: {
          tournamentId,
          status:
            'APPROVED',
        },

        select: {
          id: true,
          groupId: true,
        },
      });

    const activeMatches =
      await tx.match.findMany({
        where: {
          tournamentId,

          confirmedResultSubmissionId: {
            not: null,
          },
        },

        orderBy: {
          updatedAt:
            'asc',
        },

        include: {
          confirmedResult: {
            include: { statEvents: { where: { type: 'APPLY' }, select: { payload: true } } },
          },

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

    const canonicalMatches =
      deduplicateFixtureRecords(
        activeMatches
          .map(
            (match: any) => ({
              ...match.fixture,

              match: {
                status:
                  match.status,

                confirmedResultSubmissionId:
                  match.confirmedResultSubmissionId,

                confirmedResult:
                  match.confirmedResult
                    ? {
                        id:
                          match.confirmedResult.id,

                        status:
                          match.confirmedResult.status,
                      }
                    : null,
              },

              sourceMatch:
                match,
            }),
          )
          .filter(
            isCanonicalCompletedFixture,
          ),
        tournament.competitionFormat,
        tournament.legType,
      ).map(
        (fixture: any) =>
          fixture.sourceMatch,
      );

    const standingFixtureIds =
      new Set(
        canonicalizeRoundRobinStandingsFixtures(
          canonicalMatches.map(
            (match: any) =>
              match.fixture,
          ),
          registrations,
          {
            competitionFormat:
              tournament.competitionFormat,
            legType:
              tournament.legType,
            tournamentFormat:
              tournament.format,
            hasGroups:
              tournament._count.groups >
              0,
          },
        ).map(
          (fixture) =>
            fixture.id,
        ),
      );

    await tx.tournamentStanding.deleteMany({
      where: {
        tournamentId,
      },
    });

    await tx.playerTournamentStatistic.deleteMany({
      where: {
        tournamentId,
      },
    });

    const adjustmentRows = tx.tournamentStandingAdjustment?.findMany
      ? await tx.tournamentStandingAdjustment.findMany({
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
    const appliedMatchScoreIds = new Set<string>();

    const orderedCanonicalMatches = [...canonicalMatches].sort(
      (a: any, b: any) =>
        (a.fixture?.sequence ?? 0) - (b.fixture?.sequence ?? 0) ||
        String(a.fixture?.id ?? a.id).localeCompare(String(b.fixture?.id ?? b.id)),
    );

    for (
      const match of orderedCanonicalMatches
    ) {
      const result =
        match.confirmedResult;

      const home =
        match.fixture
          .homeRegistration;

      const away =
        match.fixture
          .awayRegistration;

      if (
        !result ||
        !home ||
        !away
      ) {
        continue;
      }

      const homeDelta =
        this.calculateDelta(
          result.homeScore,
          result.awayScore,
        );

      const awayDelta =
        this.calculateDelta(
          result.awayScore,
          result.homeScore,
        );

      const countsForStandings =
        standingFixtureIds.has(
          match.fixture.id,
        );

      if (
        countsForStandings
      ) {
        const official = resolveOfficialMatchScore(
          result.homeScore,
          result.awayScore,
          home.id,
          away.id,
          adjustmentsByMatch.get(match.id),
        );
        appliedMatchScoreIds.add(match.id);
        await this.applyStanding(
          tx,
          tournamentId,
          home.id,
          this.calculateDelta(official.homeScore, official.awayScore),
        );

        await this.applyStanding(
          tx,
          tournamentId,
          away.id,
          this.calculateDelta(official.awayScore, official.homeScore),
        );
      }

      if (tournament.duoAggregateEnabled) {
        const games = parseDuoGames(result.duoGames);
        if (!games) throw new ConflictException('A confirmed Duo result has no valid individual-game breakdown.');
        for (const [playerId, goals] of duoSideGoals(games, true)) {
          await this.applyPlayerStatistic(tx, tournamentId, playerId, duoPlayerDelta(homeDelta, goals.scored, goals.conceded));
        }
        for (const [playerId, goals] of duoSideGoals(games, false)) {
          await this.applyPlayerStatistic(tx, tournamentId, playerId, duoPlayerDelta(awayDelta, goals.scored, goals.conceded));
        }
        continue;
      }

      for (
        const playerId of
        resultPlayerIds(result, 'home', home.members)
      ) {
        await this.applyPlayerStatistic(
          tx,
          tournamentId,
          playerId,
          homeDelta,
        );
      }

      for (
        const playerId of
        resultPlayerIds(result, 'away', away.members)
      ) {
        await this.applyPlayerStatistic(
          tx,
          tournamentId,
          playerId,
          awayDelta,
        );
      }
    }

    for (const [registrationId, adj] of summarizeStandingAdjustments(adjustmentRows, appliedMatchScoreIds)) {
      const existing = await tx.tournamentStanding.findUnique({
        where: { tournamentId_registrationId: { tournamentId, registrationId } },
      });
      if (existing) {
        const nextGF = existing.goalsFor + adj.goalsForDelta;
        const nextGA = existing.goalsAgainst + adj.goalsAgainstDelta;
        await tx.tournamentStanding.update({
          where: { tournamentId_registrationId: { tournamentId, registrationId } },
          data: {
            points: existing.points + adj.pointsDelta,
            goalsFor: nextGF,
            goalsAgainst: nextGA,
            goalDifference: nextGF - nextGA,
          },
        });
      } else {
        await tx.tournamentStanding.create({
          data: {
            tournamentId,
            registrationId,
            played: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            goalsFor: adj.goalsForDelta,
            goalsAgainst: adj.goalsAgainstDelta,
            goalDifference: adj.goalsForDelta - adj.goalsAgainstDelta,
            points: adj.pointsDelta,
            form: '',
          },
        });
      }
    }

    return canonicalMatches.length;
  }

  private async updateKnockoutProgression(
    tx: any,
    fixture: any,
    oldWinnerRegistrationId:
      string | null,
    newWinnerRegistrationId:
      string | null,
  ) {
    const homeId =
      fixture.homeRegistrationId;
    const awayId =
      fixture.awayRegistrationId;

    const oldLoserRegistrationId =
      oldWinnerRegistrationId &&
      homeId &&
      awayId
        ? oldWinnerRegistrationId ===
            homeId
          ? awayId
          : homeId
        : null;

    const newLoserRegistrationId =
      newWinnerRegistrationId &&
      homeId &&
      awayId
        ? newWinnerRegistrationId ===
            homeId
          ? awayId
          : homeId
        : null;

    await this.updateProgressionTarget(
      tx,
      fixture.nextFixtureId,
      fixture.nextSlot,
      fixture.nextFixture,
      oldWinnerRegistrationId,
      newWinnerRegistrationId,
      'winner',
    );

    await this.updateProgressionTarget(
      tx,
      fixture.loserNextFixtureId,
      fixture.loserNextSlot,
      fixture.loserNextFixture,
      oldLoserRegistrationId,
      newLoserRegistrationId,
      'loser',
    );
  }


  private async updateProgressionTarget(
    tx: any,
    targetFixtureId:
      string | null,
    targetSlot:
      'HOME' |
      'AWAY' |
      null,
    targetFixture:
      any,
    oldRegistrationId:
      string | null,
    newRegistrationId:
      string | null,
    outcomeLabel:
      'winner' |
      'loser',
  ) {
    if (
      !targetFixtureId ||
      !targetSlot
    ) {
      return;
    }

    if (!targetFixture) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'NEXT_FIXTURE_NOT_FOUND',
          message:
            `Knockout progression fixture for the ${outcomeLabel} could not be found.`,
        },
      });
    }

    if (
      targetFixture.status ===
        'LIVE' ||
      targetFixture.status ===
        'COMPLETED' ||
      targetFixture.match
        ?.confirmedResultSubmissionId
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'DOWNSTREAM_MATCH_LOCKED',
          message:
            `This result cannot be changed because the downstream ${outcomeLabel} path has already started or been completed.`,
        },
      });
    }

    const existing =
      targetSlot ===
        'HOME'
        ? targetFixture
            .homeRegistrationId
        : targetFixture
            .awayRegistrationId;

    if (
      oldRegistrationId &&
      existing &&
      existing !==
        oldRegistrationId
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'KNOCKOUT_SLOT_MISMATCH',
          message:
            `The downstream ${targetSlot} slot no longer matches the previous ${outcomeLabel}.`,
        },
      });
    }

    await tx.fixture.update({
      where: {
        id:
          targetFixtureId,
      },
      data:
        targetSlot ===
        'HOME'
          ? {
              homeRegistrationId:
                newRegistrationId,
            }
          : {
              awayRegistrationId:
                newRegistrationId,
            },
    });
    await mirrorUclReturnLeg(tx, targetFixture, targetSlot, newRegistrationId);
  }


  private isKnockoutFixture(
    tournamentFormat: string,
    fixtureGroupId: string | null,
    tournamentGroupCount: number,
    fixturePhase?: string | null,
  ) {
    if (
      fixturePhase ===
      'PLAYOFF'
    ) {
      return true;
    }

    if (
      fixturePhase ===
      'STAGE'
    ) {
      return false;
    }

    if (
      tournamentFormat ===
      'KNOCKOUT'
    ) {
      return true;
    }

    return (
      tournamentGroupCount > 0 &&
      fixtureGroupId === null
    );
  }
  private getWinnerRegistrationId(
    homeRegistrationId: string,
    awayRegistrationId: string,
    homeScore: number,
    awayScore: number,
  ) {
    if (
      homeScore ===
      awayScore
    ) {
      return null;
    }

    return homeScore >
      awayScore
      ? homeRegistrationId
      : awayRegistrationId;
  }

  private calculateDelta(
    goalsFor: number,
    goalsAgainst: number,
  ): SideDelta {
    return calculateResultDelta(goalsFor, goalsAgainst);
  }

  private async reopenCompletedTournament(tx: any, tournamentId: string, status: string) {
    if (status !== 'COMPLETED') return;
    // Completion awards are derived from confirmed results. A correction must
    // not leave the old champion/boot/glove visible as if they were still final.
    await tx.achievement.deleteMany({ where: { tournamentId } });
    await tx.tournament.update({
      where: { id: tournamentId }, data: { status: 'ACTIVE', completedAt: null },
    });
  }

  private async applyStanding(
    tx: any,
    tournamentId: string,
    registrationId: string,
    delta: SideDelta,
  ) {
    const current =
      await tx.tournamentStanding.findUnique({
        where: {
          tournamentId_registrationId: {
            tournamentId,
            registrationId,
          },
        },
      });

    await tx.tournamentStanding.upsert({
      where: {
        tournamentId_registrationId: {
          tournamentId,
          registrationId,
        },
      },

      create: {
        tournamentId,
        registrationId,
        played: 1,
        wins:
          delta.wins,
        draws:
          delta.draws,
        losses:
          delta.losses,
        goalsFor:
          delta.goalsFor,
        goalsAgainst:
          delta.goalsAgainst,
        goalDifference:
          delta.goalDifference,
        points:
          delta.points,
        form:
          delta.outcome,
      },

      update: {
        played: {
          increment: 1,
        },

        wins: {
          increment:
            delta.wins,
        },

        draws: {
          increment:
            delta.draws,
        },

        losses: {
          increment:
            delta.losses,
        },

        goalsFor: {
          increment:
            delta.goalsFor,
        },

        goalsAgainst: {
          increment:
            delta.goalsAgainst,
        },

        goalDifference: {
          increment:
            delta.goalDifference,
        },

        points: {
          increment:
            delta.points,
        },

        form:
          this.nextForm(
            current?.form ?? '',
            delta.outcome,
          ),
      },
    });
  }

  private async applyPlayerStatistic(
    tx: any,
    tournamentId: string,
    userId: string,
    delta: SideDelta,
  ) {
    const current =
      await tx.playerTournamentStatistic.findUnique({
        where: {
          tournamentId_userId: {
            tournamentId,
            userId,
          },
        },
      });

    await tx.playerTournamentStatistic.upsert({
      where: {
        tournamentId_userId: {
          tournamentId,
          userId,
        },
      },

      create: {
        tournamentId,
        userId,
        matches: 1,
        wins:
          delta.wins,
        draws:
          delta.draws,
        losses:
          delta.losses,
        goalsFor:
          delta.goalsFor,
        goalsAgainst:
          delta.goalsAgainst,
        goalDifference:
          delta.goalDifference,
        form:
          delta.outcome,
      },

      update: {
        matches: {
          increment: 1,
        },

        wins: {
          increment:
            delta.wins,
        },

        draws: {
          increment:
            delta.draws,
        },

        losses: {
          increment:
            delta.losses,
        },

        goalsFor: {
          increment:
            delta.goalsFor,
        },

        goalsAgainst: {
          increment:
            delta.goalsAgainst,
        },

        goalDifference: {
          increment:
            delta.goalDifference,
        },

        form:
          this.nextForm(
            current?.form ?? '',
            delta.outcome,
          ),
      },
    });
  }

  private nextForm(
    current: string,
    outcome: Outcome,
  ) {
    return `${current}${outcome}`
      .slice(-5);
  }

  private matchNotFound() {
    return new NotFoundException({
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
}
