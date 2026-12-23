import { loadTournamentFormatGuide } from '../tournaments/tournament-format-guide.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { FantasyService } from '../fantasy/fantasy.service.js';
import { refreshFantasyAfterResult } from './fantasy-result-hook.js';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma } from '../generated/prisma/client.js';
import { MatchRealtimeService } from '../matches/match-realtime.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import {
  deduplicateFixtureRecords,
  isCanonicalCompletedFixture,
} from '../tournaments/fixture-deduplication.js';
import {
  canonicalizeRoundRobinStandingsFixtures,
  roundRobinRoundsPerLeg,
} from './standings-integrity.js';
import type { RejectResultDto } from './dto/reject-result.dto.js';
import type { SubmitResultDto } from './dto/submit-result.dto.js';
import { calculateResultDelta } from './result-outcome.js';
import {
  applyStandingAdjustment,
  formatStandingAdjustmentSummary,
  groupAdjustmentsByMatch,
  resolveOfficialMatchScore,
  summarizeStandingAdjustments,
} from './standing-adjustments.js';
import type { CreateStandingAdjustmentDto, RevokeStandingAdjustmentDto } from './dto/standing-adjustment.dto.js';
import { aggregateGameCount, duoGamesJson, duoPlayerDelta, duoSideGoals, parseDuoGames } from './duo-aggregate.js';
import { resultPlayerIds } from './result-roster.js';
import { duoProgressSummary, duoFixturePlan, duoReplacementAliases, readDuoProgress, saveDuoGameProgress, validateDuoFixtureResult } from './duo-progress.js';
import type { SaveDuoGameDto } from './dto/save-duo-game.dto.js';
import { uclWinner, mirrorUclReturnLeg, assertUclReturnLegReady } from './ucl-ties.js';
import { rankUclEntries } from '../tournaments/ucl-ranking.js';
import { loadGroupFairPlay, rankBestThirdGroups, usesBestThirdPlayoffs } from '../tournaments/best-third-playoffs.js';
import { orderSquadMembers, squadSlotLabel } from '../tournaments/team-slots.js';

type Outcome = 'W' | 'D' | 'L';

interface SideDelta extends Record<string, string | number> {
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  outcome: Outcome;
}

interface CanonicalAggregate {
  played: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  points: number;
  form: string;
}

@Injectable()
export class ResultsService {
  constructor(
    private readonly prisma: PrismaService,

    private readonly authorization:
      AuthorizationService,

    private readonly realtime:
      MatchRealtimeService,
    @Optional() private readonly fantasy?: FantasyService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  private async duoAliases(db: Pick<Prisma.TransactionClient, 'auditLog'>, fixture: {
    homeRegistration?: { id: string; members: { userId: string }[] } | null;
    awayRegistration?: { id: string; members: { userId: string }[] } | null;
  }, games: ReadonlyArray<{ homePlayerId: string; awayPlayerId: string }>) {
    const side = async (registration: typeof fixture.homeRegistration, ids: string[]) => {
      const current = registration?.members ?? [];
      const historical = ids.filter(id => !current.some(member => member.userId === id));
      if (!historical.length) return new Map<string, string>();
      if (!registration) throw new ConflictException('Duo registration is missing.');
      const history = await db.auditLog.findMany({
        where: { action: 'TOURNAMENT_PLAYER_REPLACED', targetType: 'TournamentRegistration', targetId: registration.id },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], select: { beforeData: true, afterData: true },
      });
      return duoReplacementAliases(current, history, historical);
    };
    return {
      home: await side(fixture.homeRegistration, games.map(game => game.homePlayerId)),
      away: await side(fixture.awayRegistration, games.map(game => game.awayPlayerId)),
    };
  }

  async submitResult(
    userId: string,
    matchId: string,
    dto: SubmitResultDto,
    source: { ocrExtractionId?: string } = {},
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
      throw this.matchNotFound();
    }

    if (
      match.confirmedResultSubmissionId
    ) {
      throw this.resultAlreadyRecorded();
    }

    if (
      match.status !== 'UNSCHEDULED' &&
      match.status !== 'SCHEDULED' &&
      match.status !== 'LIVE'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'MATCH_NOT_OPEN_FOR_RESULT',
          message:
            'Only unscheduled, scheduled or live matches can accept a result submission.',
        },
      });
    }

    const canVerifyResult =
      await this.authorization.canVerifyResult(
        userId,
        matchId,
      );

    const participantUserIds = [
      ...(match.fixture.homeRegistration
        ?.members.map(
          (member) => member.userId,
        ) ?? []),

      ...(match.fixture.awayRegistration
        ?.members.map(
          (member) => member.userId,
        ) ?? []),
    ];

    if (
      !canVerifyResult &&
      !participantUserIds.includes(
        userId,
      )
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'RESULT_SUBMISSION_FORBIDDEN',

          message:
            'Only match participants or an authorized Tournament Match Admin may submit this result.',
        },
      });
    }

    try {
      const submission =
        await this.prisma.$transactionWithRetry(
          async (
            tx,
          ) => {
            const currentMatch =
              await tx.match.findUnique({
                where: {
                  id:
                    matchId,
                },

                include: {
                  tournament:
                    true,

                  fixture: { include: {
                    homeRegistration: { include: { members: true } },
                    awayRegistration: { include: { members: true } },
                  } },
                },
              });

            if (
              !currentMatch
            ) {
              throw this.matchNotFound();
            }

            if (
              currentMatch
                .confirmedResultSubmissionId
            ) {
              throw this.resultAlreadyRecorded();
            }

            if (
              currentMatch.status !==
                'UNSCHEDULED' &&
              currentMatch.status !==
                'SCHEDULED' &&
              currentMatch.status !==
                'LIVE'
            ) {
              throw new ConflictException({
                success:
                  false,
                data:
                  null,
                error: {
                  code:
                    'MATCH_NOT_OPEN_FOR_RESULT',
                  message:
                    'Only unscheduled, scheduled or live matches can accept a result submission.',
                },
              });
            }

            await this.assertPairNotAlreadyCompleted(
              tx,
              currentMatch,
            );
            if (currentMatch.tournament.competitionFormat === 'UCL_CUP' && currentMatch.fixture.phase === 'PLAYOFF') {
              await uclWinner(tx, currentMatch.fixture, dto);
            } else if (dto.homePenaltyScore != null || dto.awayPenaltyScore != null) {
              throw new BadRequestException({ success: false, data: null, error: { code: 'PENALTIES_NOT_APPLICABLE', message: 'Penalty scores are only available for UCL knockout matches.' } });
            }

            await this.assertPairNotAlreadyPending(
              tx,
              currentMatch,
            );

            const existingPending =
              await tx.resultSubmission.findFirst({
                where: {
                  matchId,
                  status:
                    'PENDING_VERIFICATION',
                },
                orderBy: {
                  createdAt:
                    'desc',
                },
              });

            if (
              existingPending
            ) {
              throw this.resultAlreadyPending();
            }

            if (source.ocrExtractionId) {
              const extraction = await tx.ocrExtraction.findUnique({
                where: { id: source.ocrExtractionId }, include: { resultSubmission: true },
              });
              if (!extraction || extraction.matchId !== matchId || extraction.status !== 'COMPLETED') {
                throw new ConflictException({ success: false, data: null, error: {
                  code: 'OCR_NOT_READY', message: 'OCR processing has not completed for this match.',
                } });
              }
              if (extraction.resultSubmission) throw this.resultAlreadyPending();
            }

            const homeMembers = currentMatch.fixture.homeRegistration?.members ?? [];
            const awayMembers = currentMatch.fixture.awayRegistration?.members ?? [];
            if (currentMatch.tournament.mode !== 'TEAM' && (dto.homeScore > 99 || dto.awayScore > 99)) {
              throw new BadRequestException('Scores must be 99 or fewer goals per side.');
            }
            if (currentMatch.tournament.duoAggregateEnabled && !canVerifyResult &&
                ![...homeMembers, ...awayMembers].some(member => member.userId === userId)) {
              throw new ForbiddenException('Only current participants or an authorized result administrator may submit this fixture.');
            }
            const saved = currentMatch.tournament.duoAggregateEnabled ? readDuoProgress(currentMatch.duoGameProgress) : readDuoProgress(null);
            const aliases = await this.duoAliases(tx, currentMatch.fixture, saved.games);
            const duoGames = validateDuoFixtureResult(currentMatch.tournament, homeMembers, awayMembers, dto, saved, aliases);
            if (duoGames && source.ocrExtractionId) {
              throw new BadRequestException('Duo aggregate results require both individual games to be entered and verified.');
            }
            return tx.resultSubmission.create({
              data: {
                matchId,
                submittedByUserId:
                  userId,
                homeScore:
                  dto.homeScore,
                awayScore:
                  dto.awayScore,
                duoGames: duoGamesJson(duoGames),
                homePenaltyScore: dto.homePenaltyScore,
                awayPenaltyScore: dto.awayPenaltyScore,
                source: source.ocrExtractionId ? 'OCR' : 'MANUAL',
                ocrExtractionId: source.ocrExtractionId,
                status: 'PENDING_VERIFICATION',
              },
            });
          },
          {
            isolationLevel:
              'Serializable',
          },
        );

      this.realtime.publish(
        matchId,
        'result_submitted',
        {
          resultSubmissionId:
            submission.id,

          homeScore:
            submission.homeScore,

          awayScore:
            submission.awayScore,
        },
      );

      return {
        success: true,
        data: {
          message:
            'Result submitted and is waiting for verification.',
          submission,
        },
        error: null,
      };
    } catch (
      error
    ) {
      if (source.ocrExtractionId && typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw this.resultAlreadyPending();
      }
      if (
        typeof error ===
          'object' &&
        error !==
          null &&
        'code' in
          error &&
        error.code ===
          'P2034'
      ) {
        const existingPending =
          await this.prisma.resultSubmission.findFirst({
            where: {
              matchId,
              status:
                'PENDING_VERIFICATION',
            },
          });

        if (
          existingPending
        ) {
          throw this.resultAlreadyPending();
        }
      }

      throw error;
    }
  }

  async saveDuoGame(userId: string, matchId: string, dto: SaveDuoGameDto) {
    const canVerify = await this.authorization.canVerifyResult(userId, matchId);
    const progress = await this.prisma.$transactionWithRetry(async tx => {
      const match = await tx.match.findUnique({ where: { id: matchId }, include: { tournament: true, fixture: { include: {
        homeRegistration: { include: { members: { orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }] } } },
        awayRegistration: { include: { members: { orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }] } } },
      } } } });
      if (!match) throw this.matchNotFound();
      const saved = readDuoProgress(match.duoGameProgress);
      const homeReg = match.fixture.homeRegistration;
      const awayReg = match.fixture.awayRegistration;
      const home = homeReg ? orderSquadMembers(homeReg.members, homeReg.createdAt, homeReg.registeredByUserId, match.tournament.teamSize) : [];
      const away = awayReg ? orderSquadMembers(awayReg.members, awayReg.createdAt, awayReg.registeredByUserId, match.tournament.teamSize) : [];
      if (!canVerify && ![...home, ...away].some(member => member.userId === userId)) throw new ForbiddenException('Only participants or an authorized result administrator may save these games.');
      if (match.confirmedResultSubmissionId || !['UNSCHEDULED', 'SCHEDULED', 'LIVE'].includes(match.status)) throw this.resultAlreadyRecorded();
      if (await tx.resultSubmission.findFirst({ where: { matchId, status: 'PENDING_VERIFICATION' } })) throw this.resultAlreadyPending();
      await this.assertPairNotAlreadyCompleted(tx, match);
      if (match.tournament.competitionFormat === 'UCL_CUP') await assertUclReturnLegReady(tx, match.fixture);
      const aliases = await this.duoAliases(tx, match.fixture, saved.games);
      const updated = saveDuoGameProgress(match.tournament, home, away, saved, dto, aliases);
      await tx.match.update({ where: { id: matchId }, data: { duoGameProgress: { ...(updated.homePlayerIds ? { homePlayerIds: updated.homePlayerIds } : {}), ...(updated.awayPlayerIds ? { awayPlayerIds: updated.awayPlayerIds } : {}), revision: updated.revision, games: updated.games.map(game => ({ ...game })) }, status: 'LIVE' } });
      await tx.fixture.update({ where: { id: match.fixtureId }, data: { status: 'LIVE' } });
      return { tournamentId: match.tournamentId, summary: duoProgressSummary(updated, aggregateGameCount(match.tournament, home.length)) };
    }, { isolationLevel: 'Serializable' });
    refreshFantasyAfterResult(this.fantasy, progress.tournamentId);
    this.realtime.publish(matchId, 'duo_game_saved', { completedGames: progress.summary.completedGames });
    return { success: true, data: { message: 'Game saved. Fixture standings update after the complete result is verified.', progress: progress.summary }, error: null };
  }

  async getMatchResults(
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
                  members: {
                    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                    select: {
                      userId:
                        true,
                      createdAt: true,
                      user: { select: { id: true, fullName: true, player: { select: { identity: { select: { inGameName: true } } } } } },
                    },
                  },
                },
              },

              awayRegistration: {
                include: {
                  members: {
                    orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                    select: {
                      userId:
                        true,
                      createdAt: true,
                      user: { select: { id: true, fullName: true, player: { select: { identity: { select: { inGameName: true } } } } } },
                    },
                  },
                },
              },
            },
          },
        },
      });

    if (!match) {
      throw this.matchNotFound();
    }

    await this.assertLeagueMember(
      userId,
      match.tournament.leagueId,
    );

    const savedProgress = match.tournament.duoAggregateEnabled && !match.confirmedResultSubmissionId ? readDuoProgress(match.duoGameProgress) : null;
    const homeReg = match.fixture.homeRegistration;
    const awayReg = match.fixture.awayRegistration;
    const orderedHomeMembers = homeReg
      ? orderSquadMembers(homeReg.members, homeReg.createdAt, homeReg.registeredByUserId, match.tournament.teamSize)
      : [];
    const orderedAwayMembers = awayReg
      ? orderSquadMembers(awayReg.members, awayReg.createdAt, awayReg.registeredByUserId, match.tournament.teamSize)
      : [];
    const expectedGames = aggregateGameCount(match.tournament, orderedHomeMembers.length);
    const duoLineup = savedProgress ? duoFixturePlan(savedProgress, orderedHomeMembers,
      orderedAwayMembers, expectedGames,
      await this.duoAliases(this.prisma, match.fixture, savedProgress.games)) : null;
    const lineupUsers = duoLineup ? await this.prisma.user.findMany({
      where: { id: { in: [...new Set([...duoLineup.home, ...duoLineup.away].map(member => member.userId)
        .concat(duoLineup.pairings.flatMap(pair => [pair.homePlayerId, pair.awayPlayerId])))] } },
      select: { id: true, fullName: true, player: { select: { identity: { select: { inGameName: true } } } } },
    }) : [];
    const slotByHomeId = new Map(orderedHomeMembers.map((member, index) => [member.userId, index]));
    const slotByAwayId = new Map(orderedAwayMembers.map((member, index) => [member.userId, index]));
    const lineupLabels = (members: { userId: string }[], side?: 'home' | 'away') => members.map((member, index) => {
      const user = lineupUsers.find(user => user.id === member.userId);
      const resolvedSlot = side === 'home'
        ? (slotByHomeId.get(member.userId) ?? index)
        : side === 'away'
          ? (slotByAwayId.get(member.userId) ?? index)
          : index;
      return {
        id: member.userId,
        fullName: user?.fullName ?? 'Player',
        inGameName: user?.player?.identity?.inGameName ?? null,
        slotIndex: resolvedSlot,
        roleLabel: squadSlotLabel(resolvedSlot, match.tournament.mode),
      };
    });

    const participantUserIds =
      new Set([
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
      ]);

    const isParticipant =
      participantUserIds.has(
        userId,
      );

    const leagueAdmin =
      await this.prisma.leagueAdmin.findUnique({
        where: {
          leagueId_userId: {
            leagueId:
              match.tournament.leagueId,
            userId,
          },
        },
      });

    const canVerifyResult =
      await this.authorization.canVerifyResult(
        userId,
        matchId,
      );

    const submissions =
      await this.prisma.resultSubmission.findMany({
        where: {
          matchId,

          ...(canVerifyResult
            ? {}
            : isParticipant
              ? {
                  status: {
                    in: [
                      'CONFIRMED',
                      'PENDING_VERIFICATION',
                    ],
                  },
                }
              : {
                  status:
                    'CONFIRMED',
                }),
        },

        orderBy: {
          createdAt: 'desc',
        },

        include: {
          submittedBy: {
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

          reviewedBy: {
            select: {
              id: true,
              fullName: true,
            },
          },
        },
      });

    const activeMatchAdjustments = this.prisma.tournamentStandingAdjustment?.findMany
      ? await this.prisma.tournamentStandingAdjustment.findMany({
          where: { tournamentId: match.tournamentId, matchId, revokedAt: null },
          select: {
            registrationId: true,
            matchId: true,
            pointsDelta: true,
            goalsForDelta: true,
            goalsAgainstDelta: true,
          },
        })
      : [];
    const confirmedSubmission = match.confirmedResultSubmissionId
      ? submissions.find((item) => item.id === match.confirmedResultSubmissionId)
      : undefined;
    const officialScore = confirmedSubmission
      ? resolveOfficialMatchScore(
          confirmedSubmission.homeScore,
          confirmedSubmission.awayScore,
          match.fixture.homeRegistrationId,
          match.fixture.awayRegistrationId,
          activeMatchAdjustments,
        )
      : null;

    return {
      success: true,
      data: {
        isLeagueAdmin:
          Boolean(leagueAdmin),

        canVerifyResult,

        canSubmitResult:
          canVerifyResult ||
          isParticipant,

        isParticipant,

        confirmedResultSubmissionId:
          match.confirmedResultSubmissionId,

        officialScore,

        submissions,
        duoContext: match.tournament.duoAggregateEnabled && !match.confirmedResultSubmissionId ? {
          gameCount: expectedGames,
          penaltiesAllowed: match.tournament.competitionFormat === 'UCL_CUP' && match.fixture.phase === 'PLAYOFF' && !(match.fixture.roundName.startsWith('UCL ') && match.fixture.matchday === 1),
          home: match.fixture.homeRegistration ? { id: match.fixture.homeRegistration.id, members: lineupLabels(duoLineup!.home, 'home') } : null,
          away: match.fixture.awayRegistration ? { id: match.fixture.awayRegistration.id, members: lineupLabels(duoLineup!.away, 'away') } : null,
          pairings: duoLineup!.pairings.map((pair, index) => {
            const player = lineupLabels([{ userId: pair.homePlayerId }], 'home')[0]!;
            const opponent = lineupLabels([{ userId: pair.awayPlayerId }], 'away')[0]!;
            const roleIndex = player.slotIndex ?? index;
            return {
              player,
              opponent,
              slotIndex: roleIndex,
              roleLabel: squadSlotLabel(roleIndex, match.tournament.mode),
            };
          }),
          progress: duoProgressSummary(savedProgress!, expectedGames),
        } : null,
      },
      error: null,
    };
  }

  async confirmResult(
    adminUserId: string,
    resultSubmissionId: string,
  ) {
    const initial =
      await this.prisma.resultSubmission.findUnique({
        where: {
          id: resultSubmissionId,
        },
        include: {
          match: {
            include: {
              tournament: true,
            },
          },
        },
      });

    if (!initial) {
      throw this.resultNotFound();
    }

    await this.authorization.assertCanVerifyResult(
      adminUserId,
      initial.match.id,
    );

    const response =
      await this.prisma.$transactionWithRetry(
      async (tx) => {
        const submission =
          await tx.resultSubmission.findUnique({
            where: {
              id: resultSubmissionId,
            },

            include: {
              match: {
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
              },
            },
          });

        if (!submission) {
          throw this.resultNotFound();
        }

        if (
          submission.match
            .confirmedResultSubmissionId
        ) {
          throw this.resultAlreadyRecorded();
        }

        if (
          submission.status !==
          'PENDING_VERIFICATION'
        ) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code:
                'RESULT_NOT_PENDING',

              message:
                'Only a pending result may be confirmed.',
            },
          });
        }

        const fixture =
          submission.match.fixture;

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
                'Both match participants must be resolved before confirming a result.',
            },
          });
        }

        await this.assertPairNotAlreadyCompleted(
          tx,
          submission.match,
        );
        const saved = submission.match.tournament.duoAggregateEnabled ? readDuoProgress(submission.match.duoGameProgress) : readDuoProgress(null);
        const submittedGames = submission.match.tournament.duoAggregateEnabled ? parseDuoGames(submission.duoGames) : undefined;
        const aliases = await this.duoAliases(tx, fixture, submittedGames ?? saved.games);
        const confirmedGames = validateDuoFixtureResult(submission.match.tournament, home.members, away.members,
          { homeScore: submission.homeScore, awayScore: submission.awayScore, duoGames: submission.duoGames }, saved, aliases, true);

        const isUclKnockout = submission.match.tournament.competitionFormat === 'UCL_CUP' && fixture.phase === 'PLAYOFF';
        const uclWinnerId = isUclKnockout ? await uclWinner(tx, fixture, submission) : null;

        if (
          this.isKnockoutFixture(
            submission.match.tournament.format,
            fixture.groupId,
            submission.match.tournament._count.groups,
            fixture.phase,
          ) &&
          !isUclKnockout && submission.homeScore ===
            submission.awayScore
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

        const homeDelta =
          this.calculateDelta(
            submission.homeScore,
            submission.awayScore,
          );

        const awayDelta =
          this.calculateDelta(
            submission.awayScore,
            submission.homeScore,
          );

        /*
         * The confirmed match is the
         * single source of truth. Do not
         * increment stored tables here:
         * they are rebuilt canonically
         * after the shared match/result
         * state has been committed inside
         * this transaction.
         */
        await tx.resultSubmission.update({
          where: {
            id:
              submission.id,
          },

          data: {
            status:
              'CONFIRMED',

            reviewedByUserId:
              adminUserId,

            reviewedAt:
              new Date(),
          },
        });

        await tx.match.update({
          where: {
            id:
              submission.matchId,
          },

          data: {
            status:
              'COMPLETED',

            confirmedResultSubmissionId:
              submission.id,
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

        await tx.matchResultStatEvent.create({
          data: {
            tournamentId:
              submission.match.tournamentId,

            matchId:
              submission.matchId,

            resultSubmissionId:
              submission.id,

            type:
              'APPLY',

            payload: {
              home: {
                registrationId:
                  home.id,

                score:
                  submission.homeScore,

                delta:
                  homeDelta,

                userIds:
                  confirmedGames ? [...new Set(confirmedGames.map(game => game.homePlayerId))] : home.members.map(member => member.userId),
              },

              away: {
                registrationId:
                  away.id,

                score:
                  submission.awayScore,

                delta:
                  awayDelta,

                userIds:
                  confirmedGames ? [...new Set(confirmedGames.map(game => game.awayPlayerId))] : away.members.map(member => member.userId),
              },
            },
          },
        });

        /*
         * Rebuild from canonical confirmed
         * fixtures so both participants,
         * the points table and player
         * statistics always agree with the
         * exact same result. Historical or
         * accidental duplicate fixture
         * rows cannot double-count here.
         */
        await this.rebuildTournamentStatistics(
          tx,
          submission.match.tournamentId,
        );

        if (
          submission.match.tournament
            .status ===
          'REGISTRATION_CLOSED'
        ) {
          await tx.tournament.update({
            where: {
              id:
                submission.match.tournamentId,
            },

            data: {
              status:
                'ACTIVE',
            },
          });
        }

        if (
          (!isUclKnockout || uclWinnerId !== null) &&
          this.isKnockoutFixture(
            submission.match.tournament.format,
            fixture.groupId,
            submission.match.tournament._count.groups,
            fixture.phase,
          )
        ) {
          const winnerRegistrationId =
            uclWinnerId ?? (submission.homeScore >
            submission.awayScore
              ? home.id
              : away.id);

          const loserRegistrationId =
            winnerRegistrationId ===
            home.id
              ? away.id
              : home.id;

          if (
            fixture.nextFixtureId &&
            fixture.nextSlot
          ) {
            await this.advanceKnockoutParticipant(
              tx,
              fixture.nextFixtureId,
              fixture.nextSlot,
              winnerRegistrationId,
              'winner',
            );
          }

          if (
            fixture.loserNextFixtureId &&
            fixture.loserNextSlot
          ) {
            await this.advanceKnockoutParticipant(
              tx,
              fixture.loserNextFixtureId,
              fixture.loserNextSlot,
              loserRegistrationId,
              'loser',
            );
          }
        }

        return {
          success: true,
          data: {
            message:
              'Result confirmed. Statistics and standings have been updated.',
          },
          error: null,
        };
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    refreshFantasyAfterResult(this.fantasy, initial.match.tournamentId);
    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
      ]).catch(() => {});
    }
    this.realtime.publish(
      initial.match.id,
      'result_confirmed',
      {
        resultSubmissionId,
      },
    );

    return response;
  }

  async rejectResult(
    adminUserId: string,
    resultSubmissionId: string,
    dto: RejectResultDto,
  ) {
    const submission =
      await this.prisma.resultSubmission.findUnique({
        where: {
          id:
            resultSubmissionId,
        },

        include: {
          match: {
            include: {
              tournament: true,
            },
          },
        },
      });

    if (!submission) {
      throw this.resultNotFound();
    }

    await this.authorization.assertCanVerifyResult(
      adminUserId,
      submission.match.id,
    );

    if (
      submission.status !==
      'PENDING_VERIFICATION'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'RESULT_NOT_PENDING',

          message:
            'Only a pending result may be rejected.',
        },
      });
    }

    const rejected = await this.prisma.resultSubmission.updateMany({
      where: {
        id:
          submission.id,
        status: 'PENDING_VERIFICATION',
        match: { is: { confirmedResultSubmissionId: null } },
      },

      data: {
        status:
          'REJECTED',

        reviewedByUserId:
          adminUserId,

        reviewedAt:
          new Date(),

        rejectionReason:
          dto.reason?.trim() ||
          null,
      },
    });

    if (rejected.count !== 1) {
      throw new ConflictException({ success: false, data: null, error: {
        code: 'RESULT_NOT_PENDING', message: 'Only a pending result may be rejected.',
      } });
    }

    this.realtime.publish(
      submission.match.id,
      'result_rejected',
      {
        resultSubmissionId:
          submission.id,

        reason:
          dto.reason?.trim() ||
          null,
      },
    );

    return {
      success: true,
      data: {
        message:
          'Result submission rejected.',
      },
      error: null,
    };
  }

  async getStandings(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id:
            tournamentId,
        },

        include: {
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

    await this.assertLeagueMember(
      userId,
      tournament.leagueId,
    );

    const registrations =
      await this.prisma.tournamentRegistration.findMany({
        where: {
          tournamentId,
          status:
            'APPROVED',
        },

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
      });

    const aggregates =
      new Map<
        string,
        CanonicalAggregate
      >();

    for (
      const registration
      of registrations
    ) {
      aggregates.set(
        registration.id,
        this.emptyAggregate(),
      );
    }

    const fixtures =
      await this.getCanonicalConfirmedFixtures(
        tournamentId,
        tournament.competitionFormat,
        tournament.legType,
      );

    const standingsFixtures =
      canonicalizeRoundRobinStandingsFixtures(
        fixtures,
        registrations.map(
          (registration) => ({
            id:
              registration.id,
            groupId:
              registration.groupId,
          }),
        ),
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
      );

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
    const appliedMatchScoreIds = new Set<string>();
    const officialMatchScores = new Map<string, { homeScore: number; awayScore: number }>();

    for (
      const fixture
      of standingsFixtures
    ) {
      if (
        this.isKnockoutFixture(
          tournament.format,
          fixture.groupId,
          tournament._count.groups,
          fixture.phase,
        )
      ) {
        continue;
      }

      const result =
        fixture.match
          ?.confirmedResult;

      const homeId =
        fixture.homeRegistrationId;

      const awayId =
        fixture.awayRegistrationId;

      if (
        !result ||
        !homeId ||
        !awayId
      ) {
        continue;
      }

      const homeAggregate =
        aggregates.get(
          homeId,
        );

      const awayAggregate =
        aggregates.get(
          awayId,
        );

      if (
        !homeAggregate ||
        !awayAggregate
      ) {
        continue;
      }

      const matchId = (fixture.match as { id?: string } | null)?.id;
      const official = resolveOfficialMatchScore(
        result.homeScore,
        result.awayScore,
        homeId,
        awayId,
        matchId ? adjustmentsByMatch.get(matchId) : undefined,
      );
      if (matchId) {
        appliedMatchScoreIds.add(matchId);
        officialMatchScores.set(matchId, { homeScore: official.homeScore, awayScore: official.awayScore });
      }

      this.applyAggregate(
        homeAggregate,
        this.calculateDelta(
          official.homeScore,
          official.awayScore,
        ),
      );

      this.applyAggregate(
        awayAggregate,
        this.calculateDelta(
          official.awayScore,
          official.homeScore,
        ),
      );
    }

    const displayAdjustmentsByEntry = summarizeStandingAdjustments(adjustmentRows);
    const tableOffsetsByEntry = summarizeStandingAdjustments(adjustmentRows, appliedMatchScoreIds);
    for (const [registrationId, adjustment] of tableOffsetsByEntry) {
      const aggregate = aggregates.get(registrationId);
      if (aggregate) applyStandingAdjustment(aggregate, adjustment);
    }
    const adjustmentsByEntry = tableOffsetsByEntry;
    const canManageAdjustments = await this.authorization.canManageStandings(userId, tournamentId).catch(() => false);

    const rows =
      registrations.map(
        (registration) => {
          const aggregate =
            aggregates.get(
              registration.id,
            ) ??
            this.emptyAggregate();
          const adjustment = displayAdjustmentsByEntry.get(registration.id);

          return {
            registrationId:
              registration.id,

            entryName:
              registration.entryName ||
              registration.members
                .map(
                  (member) =>
                    member.user.player
                      ?.identity
                      ?.inGameName ||
                    member.user.fullName,
                )
                .join(' + '),

            entryLogoUrl:
              registration.entryLogoUrl,

            members:
              registration.members.map(
                (member) => ({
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

            ...aggregate,
            pointsAdjustment: adjustment?.pointsDelta ?? 0,
            goalsForAdjustment: adjustment?.goalsForDelta ?? 0,
            goalsAgainstAdjustment: adjustment?.goalsAgainstDelta ?? 0,
            goalDifferenceAdjustment: adjustment?.goalDifferenceDelta ?? 0,
            adjustmentCount: adjustment?.count ?? 0,
            adjustmentLabels: formatStandingAdjustmentSummary(adjustment),
          };
        },
      );

    const uclPositions = tournament.competitionFormat === 'UCL_CUP' ? new Map(rankUclEntries(
      registrations.map(registration => ({ id: registration.id, seed: registration.sortOrder })),
      standingsFixtures.filter(fixture => fixture.homeRegistrationId && fixture.awayRegistrationId && fixture.match?.confirmedResult)
        .map(fixture => {
          const matchId = (fixture.match as { id?: string } | null)?.id;
          const scored = matchId ? officialMatchScores.get(matchId) : undefined;
          return {
            homeId: fixture.homeRegistrationId!, awayId: fixture.awayRegistrationId!,
            homeScore: scored?.homeScore ?? fixture.match!.confirmedResult!.homeScore,
            awayScore: scored?.awayScore ?? fixture.match!.confirmedResult!.awayScore,
          };
        }),
      adjustmentsByEntry,
    ).map((entry, index) => [entry.id, index])) : null;
    const groupPositions = usesBestThirdPlayoffs(tournament) ? new Map(
      [...rankBestThirdGroups(tournamentId, registrations, standingsFixtures.flatMap(fixture => {
        const result = fixture.match?.confirmedResult;
        if (fixture.phase !== 'STAGE' || !fixture.homeRegistrationId || !fixture.awayRegistrationId || !result) return [];
        const matchId = (fixture.match as { id?: string } | null)?.id;
        const scored = matchId ? officialMatchScores.get(matchId) : undefined;
        return [{
          homeId: fixture.homeRegistrationId, awayId: fixture.awayRegistrationId,
          homeScore: scored?.homeScore ?? result.homeScore,
          awayScore: scored?.awayScore ?? result.awayScore,
        }];
      }), await loadGroupFairPlay(this.prisma, tournament, registrations), adjustmentsByEntry).groups.values()]
        .flatMap(group => group.map((entry, index) => [entry.id, index] as const)),
    ) : null;
    const groupsByEntry = new Map(registrations.map(entry => [entry.id, entry.groupId]));
    rows.sort(
      (a, b) =>
        (uclPositions ? uclPositions.get(a.registrationId)! - uclPositions.get(b.registrationId)! : 0) ||
        b.points -
          a.points ||
        b.goalDifference -
          a.goalDifference ||
        b.goalsFor -
          a.goalsFor ||
        (groupPositions
          ? (groupsByEntry.get(a.registrationId) ?? '').localeCompare(groupsByEntry.get(b.registrationId) ?? '') ||
            (groupPositions.get(a.registrationId) ?? 0) - (groupPositions.get(b.registrationId) ?? 0)
          : 0) ||
        b.wins -
          a.wins ||
        a.entryName.localeCompare(
          b.entryName,
        ),
    );

    return {
      success: true,
      data: {
        tournament: {
          id:
            tournament.id,
          name:
            tournament.name,
          format:
            tournament.format,
          mode:
            tournament.mode,
          status: tournament.status,
          competitionFormat: tournament.competitionFormat,
          legType: tournament.legType,
          formatGuide: await loadTournamentFormatGuide(this.prisma, tournamentId),
        },

        canManageAdjustments,
        standings:
          rows.map(
            (row, index) => ({
              position:
                index + 1,
              ...row,
            }),
          ),
      },
      error: null,
    };
  }

  async getStandingAdjustments(userId: string, tournamentId: string, matchId?: string) {
    const tournament = await this.prisma.tournament.findUnique({
      where: { id: tournamentId },
      select: { id: true, leagueId: true },
    });
    if (!tournament) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: { code: 'TOURNAMENT_NOT_FOUND', message: 'Tournament could not be found.' },
      });
    }
    await this.assertLeagueMember(userId, tournament.leagueId);
    const [canManage, adjustments] = await Promise.all([
      this.authorization.canManageStandings(userId, tournamentId),
      this.prisma.tournamentStandingAdjustment.findMany({
        where: {
          tournamentId,
          ...(matchId ? { matchId } : {}),
        },
        orderBy: [{ issuedAt: 'desc' }, { createdAt: 'desc' }],
        include: {
          registration: {
            select: {
              id: true,
              entryName: true,
              members: {
                select: {
                  user: {
                    select: {
                      fullName: true,
                      player: { select: { identity: { select: { inGameName: true } } } },
                    },
                  },
                },
              },
            },
          },
          match: {
            select: {
              id: true,
              matchCode: true,
              fixture: {
                select: {
                  fixtureCode: true,
                  roundName: true,
                  matchday: true,
                },
              },
            },
          },
          issuedBy: { select: { id: true, fullName: true } },
          revokedBy: { select: { id: true, fullName: true } },
        },
      }),
    ]);
    return {
      success: true,
      data: {
        canManage,
        adjustments: adjustments.map((adj) => ({
          id: adj.id,
          tournamentId: adj.tournamentId,
          registrationId: adj.registrationId,
          matchId: adj.matchId,
          match: adj.match
            ? {
                id: adj.match.id,
                matchCode: adj.match.matchCode,
                fixtureCode: adj.match.fixture.fixtureCode,
                roundName: adj.match.fixture.roundName,
                matchday: adj.match.fixture.matchday,
              }
            : null,
          entryName:
            adj.registration.entryName ||
            adj.registration.members
              .map((m) => m.user.player?.identity?.inGameName || m.user.fullName)
              .join(' + ') ||
            'Tournament Entry',
          pointsDelta: adj.pointsDelta,
          goalsForDelta: adj.goalsForDelta,
          goalsAgainstDelta: adj.goalsAgainstDelta,
          labels: formatStandingAdjustmentSummary(adj),
          reason: adj.reason,
          issuedAt: adj.issuedAt.toISOString(),
          issuedBy: adj.issuedBy,
          revokedAt: adj.revokedAt ? adj.revokedAt.toISOString() : null,
          revokedBy: adj.revokedBy,
          revocationNote: adj.revocationNote,
        })),
      },
      error: null,
    };
  }

  async createStandingAdjustment(
    adminUserId: string,
    tournamentId: string,
    dto: CreateStandingAdjustmentDto,
  ) {
    await this.authorization.assertCanManageStandings(adminUserId, tournamentId);
    const pointsDelta = dto.pointsDelta ?? 0;
    const goalsForDelta = dto.goalsForDelta ?? 0;
    const goalsAgainstDelta = dto.goalsAgainstDelta ?? 0;
    if (pointsDelta === 0 && goalsForDelta === 0 && goalsAgainstDelta === 0) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'EMPTY_ADJUSTMENT',
          message: 'Provide at least one non-zero points, goals for, or goals against adjustment.',
        },
      });
    }
    const reason = dto.reason.trim();
    if (reason.length < 3) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'REASON_REQUIRED', message: 'A short reason is required for any penalty or adjustment.' },
      });
    }

    const created = await this.prisma.$transaction(async (tx) => {
      const tournament = await tx.tournament.findUnique({
        where: { id: tournamentId },
        select: { status: true },
      });
      if (!tournament || ['COMPLETED', 'CANCELLED'].includes(tournament.status)) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'TOURNAMENT_CLOSED',
            message: 'Standing adjustments cannot be added after a tournament is completed or cancelled.',
          },
        });
      }
      const registration = await tx.tournamentRegistration.findFirst({
        where: { id: dto.registrationId, tournamentId, status: 'APPROVED' },
        select: { id: true, entryName: true },
      });
      if (!registration) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: {
            code: 'REGISTRATION_NOT_FOUND',
            message: 'Approved tournament entry could not be found in this tournament.',
          },
        });
      }
      let verifiedMatch: { id: string; matchCode: string | null; fixtureCode: string } | null = null;
      if (dto.matchId) {
        const match = await tx.match.findFirst({
          where: { id: dto.matchId, tournamentId },
          select: {
            id: true,
            matchCode: true,
            confirmedResultSubmissionId: true,
            fixture: {
              select: {
                fixtureCode: true,
                stage: true,
                homeRegistrationId: true,
                awayRegistrationId: true,
              },
            },
          },
        });
        if (!match) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: { code: 'MATCH_NOT_FOUND', message: 'Match could not be found in this tournament.' },
          });
        }
        if ((goalsForDelta !== 0 || goalsAgainstDelta !== 0) && (!match.confirmedResultSubmissionId || match.fixture.stage === 'PLAYOFF')) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'MATCH_GOAL_ADJUSTMENT_INVALID',
              message: 'Goal adjustments can only be attached to confirmed league/group-stage matches.',
            },
          });
        }
        if (
          match.fixture.homeRegistrationId !== dto.registrationId &&
          match.fixture.awayRegistrationId !== dto.registrationId
        ) {
          throw new BadRequestException({
            success: false,
            data: null,
            error: {
              code: 'MATCH_ENTRY_MISMATCH',
              message: 'Select one of the two teams playing in this match.',
            },
          });
        }
        verifiedMatch = {
          id: match.id,
          matchCode: match.matchCode,
          fixtureCode: match.fixture.fixtureCode,
        };
      }
      const adj = await tx.tournamentStandingAdjustment.create({
        data: {
          tournamentId,
          registrationId: dto.registrationId,
          matchId: verifiedMatch?.id ?? null,
          pointsDelta,
          goalsForDelta,
          goalsAgainstDelta,
          reason,
          issuedByUserId: adminUserId,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: 'TOURNAMENT_STANDING_ADJUSTMENT_ISSUED',
          targetType: 'TournamentStandingAdjustment',
          targetId: adj.id,
          scopeType: 'TOURNAMENT',
          scopeId: tournamentId,
          afterData: {
            registrationId: dto.registrationId,
            entryName: registration.entryName,
            matchId: verifiedMatch?.id ?? null,
            matchCode: verifiedMatch?.matchCode ?? verifiedMatch?.fixtureCode ?? null,
            pointsDelta,
            goalsForDelta,
            goalsAgainstDelta,
            reason,
          },
        },
      });
      await this.rebuildTournamentStatistics(tx, tournamentId);
      return adj;
    });

    if (this.cache) {
      await Promise.allSettled([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
      ]);
    }
    return {
      success: true,
      data: {
        id: created.id,
        registrationId: created.registrationId,
        matchId: created.matchId,
        pointsDelta: created.pointsDelta,
        goalsForDelta: created.goalsForDelta,
        goalsAgainstDelta: created.goalsAgainstDelta,
        labels: formatStandingAdjustmentSummary(created),
        reason: created.reason,
        issuedAt: created.issuedAt.toISOString(),
      },
      error: null,
    };
  }

  async revokeStandingAdjustment(
    adminUserId: string,
    tournamentId: string,
    adjustmentId: string,
    dto: RevokeStandingAdjustmentDto,
  ) {
    await this.authorization.assertCanManageStandings(adminUserId, tournamentId);
    const note = dto.note.trim();
    if (note.length < 3) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: { code: 'REVOCATION_NOTE_REQUIRED', message: 'Provide a short note explaining why this adjustment is revoked.' },
      });
    }

    const updated = await this.prisma.$transaction(async (tx) => {
      const tournament = await tx.tournament.findUnique({
        where: { id: tournamentId },
        select: { status: true },
      });
      if (!tournament || ['COMPLETED', 'CANCELLED'].includes(tournament.status)) {
        throw new ConflictException({
          success: false,
          data: null,
          error: {
            code: 'TOURNAMENT_CLOSED',
            message: 'Standing adjustments cannot be revoked after a tournament is completed or cancelled.',
          },
        });
      }
      const existing = await tx.tournamentStandingAdjustment.findFirst({
        where: { id: adjustmentId, tournamentId },
      });
      if (!existing) {
        throw new NotFoundException({
          success: false,
          data: null,
          error: { code: 'ADJUSTMENT_NOT_FOUND', message: 'Standing adjustment could not be found.' },
        });
      }
      if (existing.revokedAt) {
        throw new ConflictException({
          success: false,
          data: null,
          error: { code: 'ADJUSTMENT_ALREADY_REVOKED', message: 'This standing adjustment has already been revoked.' },
        });
      }
      const next = await tx.tournamentStandingAdjustment.update({
        where: { id: adjustmentId },
        data: {
          revokedAt: new Date(),
          revokedByUserId: adminUserId,
          revocationNote: note,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: adminUserId,
          action: 'TOURNAMENT_STANDING_ADJUSTMENT_REVOKED',
          targetType: 'TournamentStandingAdjustment',
          targetId: adjustmentId,
          scopeType: 'TOURNAMENT',
          scopeId: tournamentId,
          beforeData: {
            registrationId: existing.registrationId,
            pointsDelta: existing.pointsDelta,
            goalsForDelta: existing.goalsForDelta,
            goalsAgainstDelta: existing.goalsAgainstDelta,
            reason: existing.reason,
          },
          afterData: {
            revokedAt: next.revokedAt?.toISOString() ?? null,
            revocationNote: note,
          },
        },
      });
      await this.rebuildTournamentStatistics(tx, tournamentId);
      return next;
    });

    if (this.cache) {
      await Promise.allSettled([
        this.cache.delByPrefix('league-rankings:v1:'),
        this.cache.delByPrefix('discover:featured:v1:'),
        this.cache.delByPrefix('ballon:v1:'),
        this.cache.delByPrefix('dashboard:v1:'),
      ]);
    }
    return {
      success: true,
      data: {
        id: updated.id,
        revokedAt: updated.revokedAt?.toISOString() ?? null,
        revocationNote: updated.revocationNote,
      },
      error: null,
    };
  }

  async getMyStatistics(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id:
            tournamentId,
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

    await this.assertLeagueMember(
      userId,
      tournament.leagueId,
    );

    const membership =
      await this.prisma.tournamentRegistrationMember.findUnique({
        where: {
          tournamentId_userId: {
            tournamentId,
            userId,
          },
        },

        select: {
          registrationId: true,
        },
      });

    const aggregate =
      this.emptyAggregate();

    const fixtures =
      await this.getCanonicalConfirmedFixtures(
        tournamentId,
        tournament.competitionFormat,
        tournament.legType,
      );

    for (
      const fixture
      of fixtures
    ) {
      const result =
        fixture.match
          ?.confirmedResult;

      if (!result) {
        continue;
      }

      if (tournament.duoAggregateEnabled) {
        const games = parseDuoGames(result.duoGames);
        if (!games) throw new ConflictException('This verified Duo result is missing its individual games.');
        const homeGoals = duoSideGoals(games, true).get(userId);
        const awayGoals = duoSideGoals(games, false).get(userId);
        if (homeGoals) this.applyAggregate(aggregate, duoPlayerDelta(this.calculateDelta(result.homeScore, result.awayScore), homeGoals.scored, homeGoals.conceded));
        if (awayGoals) this.applyAggregate(aggregate, duoPlayerDelta(this.calculateDelta(result.awayScore, result.homeScore), awayGoals.scored, awayGoals.conceded));
        continue;
      }
      if (
        resultPlayerIds(result, 'home', fixture.homeRegistrationId === membership?.registrationId ? [{ userId }] : []).includes(userId)
      ) {
        this.applyAggregate(
          aggregate,
          this.calculateDelta(
            result.homeScore,
            result.awayScore,
          ),
        );

        continue;
      }

      if (
        resultPlayerIds(result, 'away', fixture.awayRegistrationId === membership?.registrationId ? [{ userId }] : []).includes(userId)
      ) {
        this.applyAggregate(
          aggregate,
          this.calculateDelta(
            result.awayScore,
            result.homeScore,
          ),
        );
      }
    }

    return {
      success: true,
      data: {
        statistic: !membership && aggregate.played === 0 ? null : {
          tournamentId,
          userId,

          matches:
            aggregate.played,

          wins:
            aggregate.wins,

          draws:
            aggregate.draws,

          losses:
            aggregate.losses,

          goalsFor:
            aggregate.goalsFor,

          goalsAgainst:
            aggregate.goalsAgainst,

          goalDifference:
            aggregate.goalDifference,

          form:
            aggregate.form,
        },
      },
      error: null,
    };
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
      const match of
      orderedCanonicalMatches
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

      if (
        standingFixtureIds.has(
          match.fixture.id,
        )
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
  }


  private async getCanonicalConfirmedFixtures(
    tournamentId: string,
    competitionFormat: string,
    legType: string,
  ) {
    const fixtures =
      await this.prisma.fixture.findMany({
        where: {
          tournamentId,
        },

        orderBy: {
          sequence:
            'asc',
        },

        select: {
          id: true,
          groupId: true,
          phase: true,
          sequence: true,
          matchday: true,
          roundNumber: true,
          homeRegistrationId: true,
          awayRegistrationId: true,
          status: true,

          match: {
            select: {
              id: true,
              status: true,
              confirmedResultSubmissionId:
                true,

              confirmedResult: {
                select: {
                  id: true,
                  status: true,
                  homeScore: true,
                  awayScore: true,
                  duoGames: true,
                  statEvents: { where: { type: 'APPLY' }, select: { payload: true } },
                },
              },
            },
          },
        },
      });

    /*
     * Filter integrity first, then
     * deduplicate. This prevents a stale
     * legacy result pointer from winning
     * deduplication and becoming a
     * phantom Played match in standings.
     */
    const completedFixtures =
      fixtures.filter(
        isCanonicalCompletedFixture,
      );

    return deduplicateFixtureRecords(
      completedFixtures,
      competitionFormat,
      legType,
    );
  }

  private emptyAggregate():
    CanonicalAggregate {
    return {
      played: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      goalsFor: 0,
      goalsAgainst: 0,
      goalDifference: 0,
      points: 0,
      form: '',
    };
  }

  private applyAggregate(
    aggregate:
      CanonicalAggregate,
    delta:
      SideDelta,
  ) {
    aggregate.played += 1;
    aggregate.wins +=
      delta.wins;
    aggregate.draws +=
      delta.draws;
    aggregate.losses +=
      delta.losses;
    aggregate.goalsFor +=
      delta.goalsFor;
    aggregate.goalsAgainst +=
      delta.goalsAgainst;
    aggregate.goalDifference +=
      delta.goalDifference;
    aggregate.points +=
      delta.points;
    aggregate.form =
      this.nextForm(
        aggregate.form,
        delta.outcome,
      );
  }


  private async advanceKnockoutParticipant(
    tx: any,
    targetFixtureId: string,
    targetSlot: 'HOME' | 'AWAY',
    registrationId: string,
    outcomeLabel: 'winner' | 'loser',
  ) {
    const target =
      await tx.fixture.findUnique({
        where: {
          id:
            targetFixtureId,
        },
      });

    if (!target) {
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

    const existing =
      targetSlot ===
      'HOME'
        ? target.homeRegistrationId
        : target.awayRegistrationId;

    if (
      existing &&
      existing !==
      registrationId
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'KNOCKOUT_SLOT_ALREADY_FILLED',
          message:
            `The next Knockout fixture already contains another participant in the ${targetSlot.toLowerCase()} slot.`,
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
                registrationId,
            }
          : {
              awayRegistrationId:
                registrationId,
            },
    });
    await mirrorUclReturnLeg(tx, target, targetSlot, registrationId);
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
  private calculateDelta(
    goalsFor: number,
    goalsAgainst: number,
  ): SideDelta {
    return calculateResultDelta(goalsFor, goalsAgainst);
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

  private async assertPairNotAlreadyPending(
    client: any,
    match: any,
  ) {
    const fixture =
      match.fixture;

    const homeRegistrationId =
      fixture?.homeRegistrationId;

    const awayRegistrationId =
      fixture?.awayRegistrationId;

    if (
      !fixture ||
      !homeRegistrationId ||
      !awayRegistrationId
    ) {
      return;
    }

    const competitionFormat =
      match.tournament
        ?.competitionFormat;

    const legType =
      match.tournament
        ?.legType;

    if (
      competitionFormat ===
      'CUSTOM_MANUAL'
    ) {
      return;
    }

    const matchday =
      typeof fixture.matchday ===
        'number'
        ? fixture.matchday
        : fixture.roundNumber;

    if (
      typeof matchday ===
        'number'
    ) {
      const participantPending =
        await client.fixture.findFirst({
          where: {
            tournamentId:
              match.tournamentId,

            id: {
              not:
                fixture.id,
            },

            groupId:
              fixture.groupId,

            matchday,
            phase: fixture.phase,
            ...(fixture.phase === 'PLAYOFF' ? { roundNumber: fixture.roundNumber } : {}),

            OR: [
              {
                homeRegistrationId: {
                  in: [
                    homeRegistrationId,
                    awayRegistrationId,
                  ],
                },
              },
              {
                awayRegistrationId: {
                  in: [
                    homeRegistrationId,
                    awayRegistrationId,
                  ],
                },
              },
            ],

            match: {
              is: {
                resultSubmissions: {
                  some: {
                    status:
                      'PENDING_VERIFICATION',
                  },
                },
              },
            },
          },

          select: {
            fixtureCode:
              true,
          },
        });

      if (
        participantPending
      ) {
        throw new ConflictException({
          success: false,
          data: null,

          error: {
            code:
              'PARTICIPANT_MATCHDAY_RESULT_PENDING',

            message:
              'A participant already has a pending shared result in this Matchday. Resolve it before submitting another result.',
          },
        });
      }
    }

    const homeAway =
      competitionFormat ===
        'DOUBLE_ROUND_ROBIN' ||
      legType ===
        'HOME_AWAY';

    let matchdayFilter:
      Record<string, unknown> =
      {};

    if (
      homeAway &&
      typeof matchday ===
        'number'
    ) {
      const participantCount =
        await client.tournamentRegistration.count({
          where: {
            tournamentId:
              match.tournamentId,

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
          participantCount,
        );

      if (
        roundsPerLeg >
        0
      ) {
        matchdayFilter =
          matchday <=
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
    }

    const duplicatePending =
      await client.fixture.findFirst({
        where: {
          tournamentId:
            match.tournamentId,

          id: {
            not:
              fixture.id,
          },

          groupId:
            fixture.groupId,

          ...matchdayFilter,
          phase: fixture.phase,
          ...(competitionFormat === 'UCL_CUP' && fixture.phase === 'PLAYOFF'
            ? { roundNumber: fixture.roundNumber, matchday: fixture.matchday } : {}),

          ...(homeAway &&
          Object.keys(
            matchdayFilter,
          ).length ===
            0
            ? {
                homeRegistrationId,
                awayRegistrationId,
              }
            : {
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
              }),

          match: {
            is: {
              resultSubmissions: {
                some: {
                  status:
                    'PENDING_VERIFICATION',
                },
              },
            },
          },
        },

        select: {
          fixtureCode:
            true,
        },
      });

    if (
      duplicatePending
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'DUPLICATE_PAIR_RESULT_PENDING',

          message:
            homeAway
              ? 'This pairing already has a pending shared result in the same Home/Away leg.'
              : 'This pairing already has a pending shared result. Duplicate result submissions are blocked.',
        },
      });
    }
  }


  private async assertPairNotAlreadyCompleted(
    client: any,
    match: any,
  ) {
    const fixture =
      match.fixture;

    const homeRegistrationId =
      fixture?.homeRegistrationId;

    const awayRegistrationId =
      fixture?.awayRegistrationId;

    if (
      !fixture ||
      !homeRegistrationId ||
      !awayRegistrationId
    ) {
      return;
    }

    const competitionFormat =
      match.tournament
        ?.competitionFormat;

    const legType =
      match.tournament
        ?.legType;

    if (
      competitionFormat ===
      'CUSTOM_MANUAL'
    ) {
      return;
    }

    const matchday =
      typeof fixture.matchday ===
        'number'
        ? fixture.matchday
        : fixture.roundNumber;

    if (
      typeof matchday ===
      'number'
    ) {
      const participantConflict =
        await client.fixture.findFirst({
          where: {
            tournamentId:
              match.tournamentId,

            id: {
              not:
                fixture.id,
            },

            groupId:
              fixture.groupId,

            matchday,

            phase: fixture.phase,
            ...(fixture.phase === 'PLAYOFF' ? { roundNumber: fixture.roundNumber } : {}),

            OR: [
              {
                homeRegistrationId: {
                  in: [
                    homeRegistrationId,
                    awayRegistrationId,
                  ],
                },
              },
              {
                awayRegistrationId: {
                  in: [
                    homeRegistrationId,
                    awayRegistrationId,
                  ],
                },
              },
            ],

            match: {
              is: {
                confirmedResultSubmissionId: {
                  not: null,
                },
              },
            },
          },

          select: {
            id: true,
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
              'PARTICIPANT_MATCHDAY_ALREADY_COMPLETED',

            message:
              'A participant already has a confirmed result in this Matchday. Duplicate Matchday results are blocked.',
          },
        });
      }
    }

    const homeAway =
      competitionFormat ===
        'DOUBLE_ROUND_ROBIN' ||
      legType ===
        'HOME_AWAY';

    let matchdayFilter:
      Record<string, unknown> =
      {};

    if (
      homeAway &&
      typeof matchday ===
        'number'
    ) {
      const participantCount =
        await client.tournamentRegistration.count({
          where: {
            tournamentId:
              match.tournamentId,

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
          participantCount,
        );

      if (
        roundsPerLeg > 0
      ) {
        matchdayFilter =
          matchday <=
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
    }

    const duplicate =
      await client.fixture.findFirst({
        where: {
          tournamentId:
            match.tournamentId,

          id: {
            not:
              fixture.id,
          },

          groupId:
            fixture.groupId,

          ...matchdayFilter,

          phase: fixture.phase,
          ...(competitionFormat === 'UCL_CUP' && fixture.phase === 'PLAYOFF'
            ? { roundNumber: fixture.roundNumber, matchday: fixture.matchday } : {}),

          ...(homeAway &&
          Object.keys(
            matchdayFilter,
          ).length === 0
            ? {
                homeRegistrationId,
                awayRegistrationId,
              }
            : {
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
              }),

          match: {
            is: {
              confirmedResultSubmissionId: {
                not: null,
              },
            },
          },
        },

        select: {
          id: true,
          fixtureCode: true,

          match: {
            select: {
              id: true,
              matchCode: true,
            },
          },
        },
      });

    if (
      duplicate
    ) {
      throw new ConflictException({
        success: false,
        data: null,

        error: {
          code:
            'DUPLICATE_FIXTURE_ALREADY_COMPLETED',

          message:
            homeAway
              ? 'This pairing already has a confirmed result in the same Home/Away leg. Duplicate leg results are blocked.'
              : 'This pairing already has a confirmed result. Duplicate fixture result submission is blocked.',
        },
      });
    }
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

  private resultNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code:
          'RESULT_NOT_FOUND',

        message:
          'Result submission could not be found.',
      },
    });
  }

  private resultAlreadyPending() {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code:
          'RESULT_ALREADY_PENDING',

        message:
          'A result is already waiting for verification for this match. Review the shared pending result instead of creating a duplicate.',
      },
    });
  }


  private resultAlreadyRecorded() {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code:
          'RESULT_ALREADY_RECORDED',

        message:
          'This match result has already been confirmed.',
      },
    });
  }
}
