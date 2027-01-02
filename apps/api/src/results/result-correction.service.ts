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
import type { CorrectResultDto } from './dto/correct-result.dto.js';
import type { ReverseResultDto } from './dto/reverse-result.dto.js';
import { calculateResultDelta } from './result-outcome.js';
import { rebuildTournamentStatisticsInTransaction } from './rebuild-tournament-statistics.js';
import { duoGamesJson, validateDuoAggregate } from './duo-aggregate.js';
import { duoReplacementAliases, validateDuoFixtureResult } from './duo-progress.js';
import { resultPlayerIds } from './result-roster.js';
import { isUclLeg, uclWinner, mirrorUclReturnLeg, assertUclFirstLegMutable } from './ucl-ties.js';
import { COIN_ECONOMY, creditArenaCoinsIdempotent } from '../experience/coin-economy.js';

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

        await this.resettlePredictions(tx, match.id, dto.homeScore, dto.awayScore);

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
        timeout: 30000,
      },
    );

    refreshFantasyAfterResult(this.fantasy, initialMatch.tournamentId);
    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
        this.cache.delByPrefix('experience:v1:me:'),
        this.cache.delByPrefix('awards:live-races:v1:'),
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
            // Intentionally cleared so reversing returns the match to a clean state
            // for fresh submission; assertSavedDuoGamesMatch rejects stale saved games.
            // Use correctResult to amend individual game scores in place.
            duoGameProgress: Prisma.DbNull,

            status:
              restoredMatchStatus,
          },
        });

        if (tx.matchPrediction?.findMany) {
          const wonPredictions = await tx.matchPrediction.findMany({
            where: { matchId: match.id, status: 'WON' },
            select: { id: true, userId: true, rewardCoins: true },
          });
          for (const pred of wonPredictions) {
            await this.reversePredictionWinInTx(
              tx,
              pred.userId,
              match.id,
              pred.rewardCoins || COIN_ECONOMY.predictionWin,
            );
          }
        }

        await tx.matchPrediction.updateMany({
          where: {
            matchId: match.id,
            status: { in: ['WON', 'LOST'] },
          },
          data: {
            status: 'PENDING',
            rewardCoins: 0,
            settledAt: null,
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
        timeout: 30000,
      },
    );

    refreshFantasyAfterResult(this.fantasy, initialMatch.tournamentId);
    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
        this.cache.delByPrefix('experience:v1:me:'),
        this.cache.delByPrefix('awards:live-races:v1:'),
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
    return rebuildTournamentStatisticsInTransaction(tx, tournamentId);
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

    if (
      isUclLeg(targetFixture) &&
      (targetFixture.match?.homeReadyAt || targetFixture.match?.awayReadyAt)
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'DOWNSTREAM_MATCH_LOCKED',
          message: `This result cannot be changed because the downstream ${outcomeLabel} tie already has ready confirmations.`,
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

  private async reversePredictionWinInTx(
    tx: any,
    userId: string,
    matchId: string,
    fallbackAmount: number,
  ): Promise<void> {
    if (
      !userId ||
      !tx.arenaCoinEntry?.findUnique ||
      !tx.arenaCoinEntry?.create ||
      !tx.playerRewardWallet?.findUnique ||
      !tx.playerRewardWallet?.update
    ) {
      return;
    }
    const creditRef = `prediction:${matchId}`;
    const reversalRef = `prediction-reversal:${matchId}`;
    const [paidEntry, existingReversal, wallet] = await Promise.all([
      tx.arenaCoinEntry.findUnique({
        where: { userId_reference: { userId, reference: creditRef } },
        select: { id: true, delta: true },
      }),
      tx.arenaCoinEntry.findUnique({
        where: { userId_reference: { userId, reference: reversalRef } },
        select: { id: true },
      }),
      tx.playerRewardWallet.findUnique({
        where: { userId },
        select: { balance: true },
      }),
    ]);
    if (!paidEntry || existingReversal || !wallet) return;
    const paidAmount = paidEntry.delta > 0 ? paidEntry.delta : fallbackAmount;
    if (paidAmount <= 0) return;
    const nextBalance = Math.max(0, wallet.balance - paidAmount);
    const actualDelta = nextBalance - wallet.balance;
    await tx.playerRewardWallet.update({
      where: { userId },
      data: { balance: nextBalance },
      select: { balance: true },
    });
    await tx.arenaCoinEntry.create({
      data: {
        userId,
        kind: 'PREDICTION_REVERSAL',
        reference: reversalRef,
        delta: actualDelta,
        balanceAfter: nextBalance,
      },
    });
  }

  private async resettlePredictions(
    tx: any,
    matchId: string,
    homeScore: number,
    awayScore: number,
  ) {
    if (!tx.matchPrediction?.findMany) return;
    const winningPick =
      homeScore > awayScore ? 'HOME' : awayScore > homeScore ? 'AWAY' : 'DRAW';
    const predictions = await tx.matchPrediction.findMany({
      where: {
        matchId,
        status: { in: ['PENDING', 'WON', 'LOST'] },
      },
      select: { id: true, userId: true, pick: true, status: true, rewardCoins: true },
    });
    const now = new Date();
    for (const pred of predictions) {
      const won = pred.pick === winningPick;
      const nextStatus = won ? 'WON' : 'LOST';
      await tx.matchPrediction.updateMany({
        where: { id: pred.id, status: pred.status },
        data: {
          status: nextStatus,
          rewardCoins: won ? COIN_ECONOMY.predictionWin : 0,
          settledAt: now,
        },
      });
      if (won && pred.status !== 'WON') {
        await creditArenaCoinsIdempotent(
          tx,
          pred.userId,
          'PREDICTION_WIN',
          `prediction:${matchId}`,
          COIN_ECONOMY.predictionWin,
        );
      } else if (!won && pred.status === 'WON') {
        await this.reversePredictionWinInTx(
          tx,
          pred.userId,
          matchId,
          pred.rewardCoins || COIN_ECONOMY.predictionWin,
        );
      }
    }
  }

  private async reopenCompletedTournament(tx: any, tournamentId: string, status: string) {
    if (status !== 'COMPLETED') return;
    // Completion awards and published summaries are derived from confirmed results.
    // A correction must not leave old champions/awards/summaries visible as final.
    await tx.achievement.deleteMany({ where: { tournamentId } });
    await tx.tournamentSummary.deleteMany({ where: { tournamentId } });
    await tx.tournament.update({
      where: { id: tournamentId }, data: { status: 'ACTIVE', completedAt: null },
    });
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
