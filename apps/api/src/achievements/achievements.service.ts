import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import { assertRoundRobinComplete } from './completion-integrity.js';
import { completionPlacementPolicy } from './competition-winner-policy.js';
import { officialDuoIndividualAwards } from './duo-official-awards.js';
import { calculateTeamHonours } from './team-honours.js';
import { rankVerifiedScores } from './verified-score-races.js';
import { duoSideGoals, parseDuoGames } from '../results/duo-aggregate.js';
import { resultPlayerIds } from '../results/result-roster.js';
import { isUclLeg, resolveAggregateWinner } from '../results/ucl-ties.js';
import {
  deduplicateFixtureRecords,
  isCanonicalCompletedFixture,
} from '../tournaments/fixture-deduplication.js';
import {
  countMissingRequiredFixtureResults,
} from './competition-completion.js';
import {
  calculatePerformanceRatings,
  rankGoldenBootRace,
  rankGoldenGloveRace,
  tiedGoldenBootWinners,
  tiedGoldenGloveWinners,
  type AwardMetricRow,
} from './award-scoring.js';
import { awardAchievementCoins } from '../experience/coin-economy.js';

@Injectable()
export class AchievementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authorization: AuthorizationService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  async getLiveAwardRaces(userId: string, offset = 0, limit = 6) {
    const cacheKey = `awards:live-races:v1:${userId}:${offset}:${limit}`;
    const load = async () => {
      const memberships = await this.prisma.leagueMember.findMany({ where: { userId }, select: { leagueId: true } });
      const where = { leagueId: { in: memberships.map(row => row.leagueId) },
        visibility: { not: 'PRIVATE' as const },
        mode: { in: ['SOLO','DUO','TEAM'] as Array<'SOLO'|'DUO'|'TEAM'> },
        status: { in: ['REGISTRATION_CLOSED','ACTIVE'] as Array<'REGISTRATION_CLOSED'|'ACTIVE'> },
      };
      const [tournaments,total] = memberships.length ? await Promise.all([
        this.prisma.tournament.findMany({ where, skip: offset, take: limit, orderBy: { id: 'asc' },
          select:{ id:true,name:true,code:true,mode:true,status:true,league:{select:{id:true,name:true}} },
        }), this.prisma.tournament.count({where}),
      ]) : [[],0] as const;
      const races: Array<{ tournament: typeof tournaments[number]; data: Awaited<ReturnType<AchievementsService['getTournamentAwardRaces']>>['data'] }> = [];
      const failed: Array<{ tournamentId: string }> = [];
      // Bound database fanout even when a client requests the maximum page size.
      for (let index=0; index<tournaments.length; index+=3) {
        const page=tournaments.slice(index,index+3);
        const results=await Promise.allSettled(page.map(tournament => this.getTournamentAwardRaces(userId,tournament.id)));
        for (const [slot,result] of results.entries()) {
          if(result.status==='fulfilled') races.push({tournament:page[slot],data:result.value.data});
          else failed.push({tournamentId:page[slot].id});
        }
      }
      return { success:true, data:{races,failed,pagination:{offset,limit,total,
        nextOffset: offset+tournaments.length<total ? offset+tournaments.length : null}}, error:null };
    };
    if (!this.cache) return load();
    // Never cache partial failures so retry always re-fetches failed tournaments.
    const cached = await this.cache.getOrSetJson(cacheKey, 20, load);
    if (cached.data.failed.length > 0) {
      await this.cache.del(cacheKey).catch(() => {});
    }
    return cached;
  }

  async completeTournament(
    adminUserId: string,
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

    await this.authorization.assertCanManageTournament(adminUserId, tournamentId);

    if (
      tournament.status ===
      'CANCELLED'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'TOURNAMENT_CANCELLED',

          message:
            'A cancelled Tournament cannot be completed.',
        },
      });
    }

    if (
      tournament.status ===
      'COMPLETED'
    ) {
      return this.getTournamentAchievements(
        adminUserId,
        tournamentId,
      );
    }

    const matches =
      await this.prisma.match.findMany({
        where: {
          tournamentId,
        },

        select: {
          id: true,
          status: true,
          confirmedResultSubmissionId:
            true,
        },
      });

    if (
      matches.length === 0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'NO_TOURNAMENT_MATCHES',

          message:
            'Tournament has no Matches to complete.',
        },
      });
    }

    const unfinished =
      matches.filter(
        (match) =>
          match.status !==
            'COMPLETED' &&
          match.status !==
            'CANCELLED',
      );

    if (
      unfinished.length > 0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'TOURNAMENT_MATCHES_INCOMPLETE',

          message:
            `${unfinished.length} Tournament Match(es) are not completed or cancelled.`,
        },
      });
    }

    const missingRequiredResults =
      countMissingRequiredFixtureResults(
        matches,
        tournament.competitionFormat,
        tournament.legType,
      );

    if (
      missingRequiredResults >
      0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'DOUBLE_LEG_RESULTS_INCOMPLETE',

          message:
            `Double Leg tournaments require a confirmed score for every fixture. ${missingRequiredResults} match(es) are still missing a confirmed result.`,
        },
      });
    }


    const verifiedCount =
      matches.filter(
        (match) =>
          Boolean(
            match.confirmedResultSubmissionId,
          ),
      ).length;

    if (
      verifiedCount === 0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'NO_VERIFIED_RESULTS',

          message:
            'Tournament cannot complete without confirmed results.',
        },
      });
    }

    await this.prisma.$transactionWithRetry(
      async (tx) => {
        const currentTournament =
          await tx.tournament.findUnique({
            where: {
              id: tournamentId,
            },
          });

        if (!currentTournament) {
          throw this.tournamentNotFound();
        }

        if (
          currentTournament.status ===
          'COMPLETED'
        ) {
          return;
        }
        if (currentTournament.status === 'CANCELLED') {
          throw new ConflictException({ success: false, data: null, error: {
            code: 'TOURNAMENT_CANCELLED', message: 'A cancelled Tournament cannot be completed.',
          } });
        }

        const currentMatches = await tx.match.findMany({
          where: { tournamentId }, include: { confirmedResult: true },
        });
        if (currentMatches.some((match) => match.status !== 'CANCELLED' &&
          (match.status !== 'COMPLETED' || !match.confirmedResult || match.confirmedResult.status !== 'CONFIRMED'))) {
          throw new ConflictException({ success: false, data: null, error: {
            code: 'TOURNAMENT_MATCHES_INCOMPLETE', message: 'Every played match must have a confirmed result.',
          } });
        }

        const registrations =
          await tx.tournamentRegistration.findMany({
            where: {
              tournamentId,
              status: 'APPROVED',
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

        if (
          registrations.length <
          2
        ) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code:
                'NOT_ENOUGH_PARTICIPANTS',

              message:
                'At least two approved participants are required.',
            },
          });
        }

        const groupCount =
          await tx.tournamentGroup.count({
            where: {
              tournamentId,
            },
          });

        // A single-table league converted to GROUP_STAGE_KNOCKOUT has
        // groupCount=0, but is still a knockout championship. Count only
        // PLAYOFF fixtures, never the 190 groupId=null league matches.
        const playoffFixtureCount = await tx.fixture.count({
          where: { tournamentId, phase: 'PLAYOFF' },
        });
        const placementPolicy = completionPlacementPolicy(
          currentTournament,
          groupCount,
          playoffFixtureCount,
        );
        if (placementPolicy.errorCode) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: placementPolicy.errorCode,
              message: 'Generate and complete the knockout bracket before finalising this Tournament. League first place alone is not champion.',
            },
          });
        }

        const completionFixtures = await tx.fixture.findMany({
          where: { tournamentId }, include: { match: { include: { confirmedResult: true } } },
        });
        assertRoundRobinComplete(currentTournament, registrations, completionFixtures);

        const placement = placementPolicy.source === 'KNOCKOUT'
          ? await this.getKnockoutPlacement(tx, tournamentId, placementPolicy.filterToPlayoffs)
          : await this.getRoundRobinPlacement(tx, tournamentId);

        for (
          const registration
          of registrations
        ) {
          for (
            const member
            of registration.members
          ) {
            await this.award(
              tx,
              member.user.id,
              tournamentId,
              'TOURNAMENT_PARTICIPATION',
              'Tournament Participation',
              `Participated in ${currentTournament.name}.`,
              {
                tournament:
                  currentTournament.name,
                registrationId:
                  registration.id,
              },
            );
          }
        }

        if (
          placement.champion
        ) {
          for (
            const member
            of placement.champion
              .members
          ) {
            await this.award(
              tx,
              member.userId,
              tournamentId,
              'TOURNAMENT_CHAMPION',
              `${currentTournament.name} Champion`,
              `Champion of ${currentTournament.name}.`,
              {
                registrationId:
                  placement.champion.id,
              },
            );
          }
        }

        if (
          placement.runnerUp
        ) {
          for (
            const member
            of placement.runnerUp
              .members
          ) {
            await this.award(
              tx,
              member.userId,
              tournamentId,
              'TOURNAMENT_RUNNER_UP',
              `${currentTournament.name} Runner-Up`,
              `Runner-up in ${currentTournament.name}.`,
              {
                registrationId:
                  placement.runnerUp.id,
              },
            );
          }
        }

        const statistics =
          await tx.playerTournamentStatistic.findMany({
            where: {
              tournamentId,

              matches: {
                gt: 0,
              },
            },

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
          });

        if (
          statistics.length > 0 &&
          currentTournament.mode ===
            'SOLO'
        ) {
          const awardMetrics =
            await this.buildTournamentAwardMetrics(
              tx,
              tournamentId,
              statistics,
              placement,
            );

          const rated =
            calculatePerformanceRatings(
              awardMetrics,
            );

          const best =
            rated[0];

          if (best) {
            await this.award(
              tx,
              best.userId,
              tournamentId,
              'BEST_PLAYER',
              '⭐ Player of the Tournament',
              `Player of the Tournament in ${currentTournament.name} with a ${best.rating.toFixed(1)} FC Arena rating.`,
              {
                rating:
                  best.rating,
                matches:
                  best.matches,
                wins:
                  best.wins,
                draws:
                  best.draws,
                losses:
                  best.losses,
                goalsFor:
                  best.goalsFor,
                goalsAgainst:
                  best.goalsAgainst,
                cleanSheets:
                  best.cleanSheets,
                goalDifference:
                  best.goalDifference,
                ratingBreakdown:
                  JSON.stringify(
                    best.ratingBreakdown,
                  ),
              },
            );
          }

          const goldenBootPlayers =
            tiedGoldenBootWinners(
              awardMetrics,
            );

          for (
            const player
            of goldenBootPlayers
          ) {
            const goalsPerMatch =
              player.matches > 0
                ? player.goalsFor /
                  player.matches
                : 0;

            await this.award(
              tx,
              player.userId,
              tournamentId,
              'GOLDEN_BOOT',
              '⚽ Golden Boot',
              `Top scorer in ${currentTournament.name} with ${player.goalsFor} verified goals.`,
              {
                goals:
                  player.goalsFor,
                matches:
                  player.matches,
                goalsPerMatch:
                  Number(
                    goalsPerMatch.toFixed(
                      2,
                    ),
                  ),
                goalDifference:
                  player.goalDifference,
                wins:
                  player.wins,
              },
            );
          }

          const goldenGlovePlayers =
            tiedGoldenGloveWinners(
              awardMetrics,
            );

          for (
            const player
            of goldenGlovePlayers
          ) {
            const cleanSheetRate =
              player.matches > 0
                ? (
                    player.cleanSheets /
                    player.matches
                  ) *
                  100
                : 0;

            const goalsAgainstPerMatch =
              player.matches > 0
                ? player.goalsAgainst /
                  player.matches
                : 0;

            await this.award(
              tx,
              player.userId,
              tournamentId,
              'GOLDEN_GLOVE',
              '🧤 Golden Glove',
              `Best defensive record in ${currentTournament.name} with ${player.cleanSheets} clean sheet(s).`,
              {
                cleanSheets:
                  player.cleanSheets,
                cleanSheetRate:
                  Number(
                    cleanSheetRate.toFixed(
                      1,
                    ),
                  ),
                goalsAgainst:
                  player.goalsAgainst,
                goalsAgainstPerMatch:
                  Number(
                    goalsAgainstPerMatch.toFixed(
                      2,
                    ),
                  ),
                matches:
                  player.matches,
              },
            );
          }
        }

        // Verified per-player DUO and aggregate TEAM goals are distinct from the team
        // score. Never award individual Golden Boot or Glove from team totals.
        // Existing legacy DUO/TEAM tournaments without duoGames are safely skipped.
        if (['DUO', 'TEAM'].includes(currentTournament.mode) && currentTournament.duoAggregateEnabled) {
          const modeWord = currentTournament.mode === 'DUO' ? 'Duo' : 'Team';
          const verified = rankVerifiedScores(completionFixtures, currentTournament);
          const approvedPlayers = new Set<string>(
            registrations.flatMap(registration => registration.members.map(member => member.userId)),
          );
          const winners = officialDuoIndividualAwards(verified.metrics, approvedPlayers);
          for (const player of winners.goldenBoot) {
            await this.award(
              tx, player.userId, tournamentId, 'GOLDEN_BOOT',
              '⚽ Individual Golden Boot',
              `Most verified individual ${modeWord} goals in ${currentTournament.name}: ${player.goalsFor} goals.`,
              { scope: 'PLAYER', verifiedGoals: player.goalsFor, verifiedGames: player.matches },
            );
          }
          for (const player of winners.goldenGlove) {
            await this.award(
              tx, player.userId, tournamentId, 'GOLDEN_GLOVE',
              '🧤 Individual Defensive Honour',
              `Best verified individual ${modeWord} clean-sheet record in ${currentTournament.name}: ${player.cleanSheets}.`,
              { scope: 'PLAYER', cleanSheets: player.cleanSheets, verifiedGames: player.matches },
            );
          }
          if (winners.playerOfTournament) {
            const player = winners.playerOfTournament;
            await this.award(
              tx, player.userId, tournamentId, 'BEST_PLAYER',
              '⭐ Player of the Tournament',
              `Highest verified individual ${modeWord} performance rating in ${currentTournament.name}: ${player.rating}/100.`,
              { scope: 'PLAYER', rating: player.rating, verifiedGames: player.matches },
            );
          }
        }

        const streaks =
          await this.calculateWinningStreaks(
            tx,
            tournamentId,
          );

        for (
          const [
            userId,
            streak,
          ] of streaks.entries()
        ) {
          if (
            streak < 3
          ) {
            continue;
          }

          await this.award(
            tx,
            userId,
            tournamentId,
            'WINNING_STREAK',
            'Winning Streak',
            `Recorded a ${streak}-match winning streak in ${currentTournament.name}.`,
            {
              winningStreak:
                streak,
            },
          );
        }

        const completedAt =
          new Date();

        const summarySnapshot =
          await this.buildTournamentSummarySnapshot(
            tx,
            tournamentId,
            currentTournament,
            placement,
            completedAt,
          );

        await tx.tournamentSummary.upsert({
          where: {
            tournamentId,
          },
          create: {
            tournamentId,
            snapshot:
              summarySnapshot,
            publishedByUserId:
              adminUserId,
            publishedAt:
              completedAt,
          },
          update: {
            snapshot:
              summarySnapshot,
            publishedByUserId:
              adminUserId,
            publishedAt:
              completedAt,
          },
        });

        await tx.tournament.update({
          where: {
            id: tournamentId,
          },

          data: {
            status:
              'COMPLETED',

            completedAt,
          },
        });
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    if (this.cache) {
      void Promise.all([
        this.cache.delByPrefix('awards:live-races:v1:'),
        this.cache.delByPrefix('experience:v1:me:'),
        this.cache.delByPrefix('ballon:v1:'),
      ]).catch(() => {});
    }
    return this.getTournamentAchievements(
      adminUserId,
      tournamentId,
    );
  }

  async getTournamentAwardRaces(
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
          name: true,
          code: true,
          mode: true,
          format: true,
          status: true,
          competitionFormat: true,
          legType: true,
          duoAggregateEnabled: true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    if (!(await this.authorization.isSuperAdmin(userId))) {
      await this.assertLeagueMember(
        userId,
        tournament.leagueId,
      );
    }
    await this.authorization.assertCanAccessTournamentVisibility(
      userId,
      tournament,
    );

    if (
      tournament.mode !==
      'SOLO'
    ) {
      return {
        success: true,

        data: {
          tournament,
          available: false,
          reason: 'Verified score races are shown below.',
          verifiedScoreRaces: await this.getVerifiedScoreRaces(tournament),
          goldenBoot: [],
          goldenGlove: [],
          playerOfTournament:
            [],
        },

        error: null,
      };
    }

    const statistics =
      await this.prisma.playerTournamentStatistic.findMany({
        where: {
          tournamentId,

          matches: {
            gt: 0,
          },
        },

        include: {
          user: {
            select: {
              id: true,
              fullName: true,

              player: {
                select: {
                  playerCode: true,
                  profileImageUrl:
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
      });

    const metrics =
      await this.buildTournamentAwardMetrics(
        this.prisma,
        tournamentId,
        statistics,
      );

    const statisticByUser =
      new Map(
        statistics.map(
          (statistic) => [
            statistic.userId,
            statistic,
          ],
        ),
      );

    const decorate = (
      row: AwardMetricRow,
      position: number,
      rating?: number,
      ratingBreakdown?: unknown,
    ) => {
      const statistic =
        statisticByUser.get(
          row.userId,
        );

      const matches =
        Math.max(
          0,
          row.matches,
        );

      return {
        position,
        userId:
          row.userId,
        fullName:
          statistic?.user
            .fullName ??
          'Player',
        inGameName:
          statistic?.user
            .player
            ?.identity
            ?.inGameName ??
          null,
        playerCode:
          statistic?.user
            .player
            ?.playerCode ??
          null,
        profileImageUrl:
          statistic?.user
            .player
            ?.profileImageUrl ??
          null,
        matches:
          row.matches,
        wins:
          row.wins,
        draws:
          row.draws,
        losses:
          row.losses,
        goals:
          row.goalsFor,
        goalsAgainst:
          row.goalsAgainst,
        goalDifference:
          row.goalDifference,
        goalsPerMatch:
          matches > 0
            ? Number(
                (
                  row.goalsFor /
                  matches
                ).toFixed(2),
              )
            : 0,
        cleanSheets:
          row.cleanSheets,
        cleanSheetRate:
          matches > 0
            ? Number(
                (
                  (
                    row.cleanSheets /
                    matches
                  ) *
                  100
                ).toFixed(1),
              )
            : 0,
        goalsAgainstPerMatch:
          matches > 0
            ? Number(
                (
                  row.goalsAgainst /
                  matches
                ).toFixed(2),
              )
            : 0,
        rating:
          rating ??
          null,
        ratingBreakdown:
          ratingBreakdown ??
          null,
      };
    };

    const goldenBoot = rankGoldenBootRace(metrics, { includeGoalless: true })
      .map(row => decorate(row, row.position));

    const goldenGlove = rankGoldenGloveRace(metrics)
      .map(row => decorate(row, row.position));

    const playerOfTournament =
      calculatePerformanceRatings(
        metrics,
      )
        .map(
          (row, index) =>
            decorate(
              row,
              index + 1,
              row.rating,
              row.ratingBreakdown,
            ),
        );

    return {
      success: true,

      data: {
        tournament,
        available: true,
        reason: null,
        goldenBoot,
        goldenGlove,
        playerOfTournament,
      },

      error: null,
    };
  }

  private async getVerifiedScoreRaces(tournament: {
    id: string;
    competitionFormat: string;
    legType: string;
    duoAggregateEnabled: boolean;
  }) {
    const fixtures = await this.prisma.fixture.findMany({
      where: {
        tournamentId: tournament.id,
        status: 'COMPLETED',
        match: { status: 'COMPLETED', confirmedResult: { status: 'CONFIRMED' } },
      },
      include: {
        match: {
          select: {
            status: true,
            confirmedResultSubmissionId: true,
            confirmedResult: {
              select: { id: true, status: true, homeScore: true, awayScore: true, duoGames: true },
            },
          },
        },
      },
    });
    const races = rankVerifiedScores(fixtures, tournament);
    const individual = tournament.duoAggregateEnabled;
    const names = new Map<string, string>();
    const images = new Map<string, string | null>();
    const playerCodes = new Map<string, string | null>();
    if (individual) {
      const players = await this.prisma.user.findMany({
        where: { id: { in: races.ids } },
        select: {
          id: true,
          fullName: true,
          player: { select: { playerCode: true, profileImageUrl: true, identity: { select: { inGameName: true } } } },
        },
      });
      for (const player of players) {
        names.set(player.id, player.player?.identity?.inGameName || player.fullName);
        images.set(player.id, player.player?.profileImageUrl ?? null);
        playerCodes.set(player.id, player.player?.playerCode ?? null);
      }
    } else {
      const entries = await this.prisma.tournamentRegistration.findMany({
        where: { tournamentId: tournament.id, id: { in: races.ids } },
        select: {
          id: true,
          entryName: true,
          entryLogoUrl: true,
          members: { select: { user: { select: { fullName: true } } } },
        },
      });
      for (const entry of entries) {
        names.set(entry.id, entry.entryName || entry.members.map(({ user }) => user.fullName).join(' / '));
        images.set(entry.id, entry.entryLogoUrl ?? null);
      }
    }
    const decorate = (row: AwardMetricRow & { position: number }) => ({
      id: row.userId,
      name: names.get(row.userId) || (individual ? 'Player' : 'Team'),
      ...(individual
        ? { profileImageUrl: images.get(row.userId) ?? null, playerCode: playerCodes.get(row.userId) ?? null }
        : { logoUrl: images.get(row.userId) ?? null }),
      position: row.position,
      matches: races.fixtureMatches.get(row.userId) ?? 0,
      goals: row.goalsFor,
      goalsPerMatch: Number((row.goalsFor / (races.fixtureMatches.get(row.userId) || 1)).toFixed(2)),
      cleanSheets: row.cleanSheets,
      cleanSheetRate: Number((row.cleanSheets / row.matches * 100).toFixed(1)),
      goalsAgainstPerMatch: Number((row.goalsAgainst / (races.fixtureMatches.get(row.userId) || 1)).toFixed(2)),
      ...(individual ? {
        games: row.matches,
        goalsPerGame: Number((row.goalsFor / row.matches).toFixed(2)),
        goalsAgainstPerGame: Number((row.goalsAgainst / row.matches).toFixed(2)),
      } : {}),
    });
    return {
      scope: individual ? 'PLAYER' as const : 'TEAM' as const,
      goldenBoot: races.goldenBoot.map(decorate),
      goldenGlove: races.goldenGlove.map(decorate),
    };
  }

  async getTournamentAchievements(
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
          name: true,
          code: true,
          leagueId: true,
          visibility: true,
          createdByUserId: true,
          mode: true,
          format: true,
          status: true,
          completedAt: true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    if (!(await this.authorization.isSuperAdmin(userId))) {
      await this.assertLeagueMember(
        userId,
        tournament.leagueId,
      );
    }
    await this.authorization.assertCanAccessTournamentVisibility(
      userId,
      tournament,
    );

    const admin =
      await this.prisma.leagueAdmin.findUnique({
        where: {
          leagueId_userId: {
            leagueId:
              tournament.leagueId,

            userId,
          },
        },
      });

    const achievements =
      await this.prisma.achievement.findMany({
        where: {
          tournamentId,
        },

        include: {
          user: {
            select: {
              id: true,
              fullName: true,

              player: {
                select: {
                  playerCode: true,
                  profileImageUrl: true,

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

        orderBy: [
          {
            awardedAt:
              'asc',
          },
          {
            type:
              'asc',
          },
        ],
      });

    return {
      success: true,

      data: {
        tournament,

        isLeagueAdmin:
          Boolean(admin),

        achievements,
      },

      error: null,
    };
  }

  async getTournamentSummary(
    userId: string,
    tournamentId: string,
  ) {
    const tournament =
      await this.prisma.tournament.findUnique({
        where: {
          id: tournamentId,
        },
        include: {
          summary:
            true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    if (!(await this.authorization.isSuperAdmin(userId))) {
      await this.assertLeagueMember(
        userId,
        tournament.leagueId,
      );
    }
    await this.authorization.assertCanAccessTournamentVisibility(
      userId,
      tournament,
    );

    if (
      tournament.status !==
      'COMPLETED'
    ) {
      return {
        success: true,
        data: {
          available:
            false,
          tournament: {
            id:
              tournament.id,
            name:
              tournament.name,
            code:
              tournament.code,
            status:
              tournament.status,
            logoUrl:
              tournament.logoUrl,
          },
          summary:
            null,
          publishedAt:
            null,
          legacyDerived:
            false,
        },
        error: null,
      };
    }

    if (
      tournament.summary
    ) {
      return {
        success: true,
        data: {
          available:
            true,
          tournament: {
            id:
              tournament.id,
            name:
              tournament.name,
            code:
              tournament.code,
            status:
              tournament.status,
            logoUrl:
              tournament.logoUrl,
          },
          summary:
            tournament.summary
              .snapshot,
          publishedAt:
            tournament.summary
              .publishedAt,
          legacyDerived:
            false,
        },
        error: null,
      };
    }

    const groupCount =
      await this.prisma.tournamentGroup.count({
        where: {
          tournamentId,
        },
      });

    const playoffFixtureCount =
      await this.prisma.fixture.count({
        where: {
          tournamentId,
          phase: 'PLAYOFF',
        },
      });

    const policy = completionPlacementPolicy(
      tournament,
      groupCount,
      playoffFixtureCount,
    );

    const placement =
      policy.source === 'KNOCKOUT'
        ? await this.getKnockoutPlacement(
            this.prisma,
            tournamentId,
            policy.filterToPlayoffs,
          )
        : await this.getRoundRobinPlacement(
            this.prisma,
            tournamentId,
          );

    const snapshot =
      await this.buildTournamentSummarySnapshot(
        this.prisma,
        tournamentId,
        tournament,
        placement,
        tournament.completedAt,
      );

    return {
      success: true,
      data: {
        available:
          true,
        tournament: {
          id:
            tournament.id,
          name:
            tournament.name,
          code:
            tournament.code,
          status:
            tournament.status,
          logoUrl:
            tournament.logoUrl,
        },
        summary:
          snapshot,
        publishedAt:
          tournament.completedAt,
        legacyDerived:
          true,
      },
      error: null,
    };
  }

  async getTournamentSummaryHistory(
    userId: string,
  ) {
    const memberships = await this.prisma.leagueMember.findMany({
      where: { userId },
      select: { leagueId: true },
    });
    const leagueIds = memberships.map((membership) => membership.leagueId);
    if (leagueIds.length === 0) {
      return { success: true, data: { summaries: [] }, error: null };
    }
    const visibilityWhere = typeof this.authorization?.visibleTournamentWhere === 'function'
      ? await this.authorization.visibleTournamentWhere(userId, leagueIds)
      : { visibility: { not: 'PRIVATE' as const } };
    const tournaments =
      await this.prisma.tournament.findMany({
        where: {
          status:
            'COMPLETED',
          AND: [
            { leagueId: { in: leagueIds } },
            visibilityWhere,
          ],
        },
        include: {
          league: {
            select: {
              id: true,
              name: true,
            },
          },
          summary:
            true,
        },
        orderBy: [
          {
            completedAt:
              'desc',
          },
          {
            updatedAt:
              'desc',
          },
        ],
        take: 50,
      });

    return {
      success: true,
      data: {
        summaries:
          tournaments.map(
            (
              tournament,
            ) => ({
              tournament: {
                id:
                  tournament.id,
                name:
                  tournament.name,
                code:
                  tournament.code,
                logoUrl:
                  tournament.logoUrl,
                mode:
                  tournament.mode,
                competitionFormat:
                  tournament.competitionFormat,
                completedAt:
                  tournament.completedAt,
                league:
                  tournament.league,
              },
              summary:
                tournament.summary
                  ?.snapshot ??
                null,
              publishedAt:
                tournament.summary
                  ?.publishedAt ??
                tournament.completedAt,
              legacyDerived:
                !tournament.summary,
            }),
          ),
      },
      error: null,
    };
  }

  async getMyAchievements(
    userId: string,
  ) {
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
              code: true,
              mode: true,
              format: true,
              completedAt: true,
            },
          },
        },

        orderBy: {
          awardedAt:
            'desc',
        },
      });

    return {
      success: true,

      data: {
        achievements,
      },

      error: null,
    };
  }

  private async getRoundRobinPlacement(
    tx: any,
    tournamentId: string,
  ) {
    const standings =
      await tx.tournamentStanding.findMany({
        where: {
          tournamentId,
        },

        orderBy: [
          {
            points:
              'desc',
          },
          {
            goalDifference:
              'desc',
          },
          {
            goalsFor:
              'desc',
          },
          {
            wins:
              'desc',
          },
        ],

        include: {
          registration: {
            include: {
              members: true,
            },
          },
        },
      });

    if (
      standings.length <
      2
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'STANDINGS_INCOMPLETE',

          message:
            'Tournament standings are not sufficient to determine Champion and Runner-Up.',
        },
      });
    }

    return {
      champion:
        standings[0]
          .registration,

      runnerUp:
        standings[1]
          .registration,

      thirdPlace:
        standings[2]
          ? [
              standings[2]
                .registration,
            ]
          : [],
    };
  }

  private async getKnockoutPlacement(
    tx: any,
    tournamentId: string,
    onlyPublishedPlayoffs = false,
  ) {
    const fixtures =
      await tx.fixture.findMany({
        where: {
          tournamentId,
          groupId: null,
          ...(onlyPublishedPlayoffs ? { phase: 'PLAYOFF' as const } : {}),
        },

        orderBy: [
          {
            roundNumber:
              'desc',
          },
          {
            bracketPosition:
              'asc',
          },
        ],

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

          match: {
            include: {
              confirmedResult:
                true,
            },
          },
        },
      });

    const isPlacementFinalName = (
      value: string,
    ) => {
      const normalized =
        value.toLowerCase();

      return (
        normalized.includes(
          'third',
        ) ||
        normalized.includes(
          '3rd',
        ) ||
        normalized.includes(
          'bronze',
        )
      );
    };

    const finalFixture =
      fixtures.find(
        (fixture: any) =>
          fixture.roundName
            ?.toLowerCase()
            .includes(
              'final',
            ) &&
          !isPlacementFinalName(
            fixture.roundName ??
              '',
          ) &&
          fixture.nextFixtureId ===
            null &&
          isCanonicalCompletedFixture(
            fixture,
          ) &&
          fixture.homeRegistration &&
          fixture.awayRegistration,
      ) ??
      fixtures.find(
        (fixture: any) =>
          fixture.roundNumber ===
            fixtures[0]
              ?.roundNumber &&
          fixture.nextFixtureId ===
            null &&
          !isPlacementFinalName(
            fixture.roundName ??
              '',
          ) &&
          isCanonicalCompletedFixture(
            fixture,
          ) &&
          fixture.homeRegistration &&
          fixture.awayRegistration,
      );

    if (
      !finalFixture ||
      !finalFixture.match
        ?.confirmedResult ||
      !finalFixture
        .homeRegistration ||
      !finalFixture
        .awayRegistration
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'FINAL_RESULT_REQUIRED',

          message:
            'A confirmed Knockout Final result is required before completing the Tournament.',
        },
      });
    }

    const result =
      finalFixture.match
        .confirmedResult;

    const finalFirstLeg =
      isUclLeg(finalFixture) && finalFixture.matchday === 2
        ? fixtures.find((first: any) =>
            first.phase === finalFixture.phase &&
            first.roundNumber === finalFixture.roundNumber &&
            first.bracketPosition === finalFixture.bracketPosition &&
            first.matchday === 1,
          )?.match?.confirmedResult
        : undefined;

    let winnerId: string;
    try {
      winnerId = resolveAggregateWinner(
        finalFixture.homeRegistration.id,
        finalFixture.awayRegistration.id,
        result,
        finalFirstLeg,
      );
    } catch {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'FINAL_WINNER_REQUIRED',

          message:
            'Knockout Final cannot end in a draw.',
        },
      });
    }
    const champion =
      winnerId === finalFixture.homeRegistration.id
        ? finalFixture
            .homeRegistration
        : finalFixture
            .awayRegistration;

    const runnerUp =
      winnerId === finalFixture.homeRegistration.id
        ? finalFixture
            .awayRegistration
        : finalFixture
            .homeRegistration;

    const resolveFixtureWinnerLoser = (
      fixture: any,
    ) => {
      const fixtureResult =
        fixture.match
          ?.confirmedResult;

      if (
        !fixtureResult ||
        !fixture.homeRegistration ||
        !fixture.awayRegistration
      ) {
        return null;
      }

      if (isUclLeg(fixture) && fixture.matchday === 1) return null;
      const firstLeg = isUclLeg(fixture) && fixture.matchday === 2 ? fixtures.find((first: any) =>
        first.phase === 'PLAYOFF' && first.roundNumber === fixture.roundNumber && first.bracketPosition === fixture.bracketPosition && first.matchday === 1,
      )?.match?.confirmedResult : undefined;
      let winnerId: string;
      try { winnerId = resolveAggregateWinner(fixture.homeRegistration.id, fixture.awayRegistration.id, fixtureResult, firstLeg); }
      catch { return null; }
      return winnerId === fixture.homeRegistration.id
        ? {
            winner:
              fixture.homeRegistration,
            loser:
              fixture.awayRegistration,
          }
        : {
            winner:
              fixture.awayRegistration,
            loser:
              fixture.homeRegistration,
          };
    };

    const explicitThirdPlace =
      fixtures.find(
        (fixture: any) =>
          fixture.id !==
            finalFixture.id &&
          isPlacementFinalName(
            fixture.roundName ??
              '',
          ) &&
          isCanonicalCompletedFixture(
            fixture,
          ),
      );

    const explicitThirdOutcome =
      explicitThirdPlace
        ? resolveFixtureWinnerLoser(
            explicitThirdPlace,
          )
        : null;

    const semifinalLosers =
      explicitThirdOutcome
        ? []
        : fixtures
            .filter(
              (fixture: any) =>
                fixture.nextFixtureId ===
                  finalFixture.id &&
                isCanonicalCompletedFixture(
                  fixture,
                ),
            )
            .map(
              resolveFixtureWinnerLoser,
            )
            .filter(
              (
                outcome: any,
              ) =>
                Boolean(
                  outcome?.loser,
                ),
            )
            .map(
              (
                outcome: any,
              ) =>
                outcome.loser,
            );

    return {
      champion,
      runnerUp,
      thirdPlace:
        explicitThirdOutcome
          ? [
              explicitThirdOutcome.winner,
            ]
          : semifinalLosers.slice(
              0,
              2,
            ),
    };
  }

  private async buildTournamentSummarySnapshot(
    tx: any,
    tournamentId: string,
    tournament: any,
    placement: {
      champion?: any | null;
      runnerUp?: any | null;
      thirdPlace?: any[];
    },
    completedAt:
      Date | string | null,
  ) {
    const registrations =
      await tx.tournamentRegistration.findMany({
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
                      playerCode:
                        true,
                      profileImageUrl:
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

    const registrationById =
      new Map(
        registrations.map(
          (
            registration: any,
          ) => [
            registration.id,
            registration,
          ],
        ),
      );

    const entrySnapshot = (
      registration:
        any | null | undefined,
    ) => {
      if (!registration) {
        return null;
      }

      const full =
        registrationById.get(
          registration.id,
        ) ??
        registration;

      const firstMember =
        full.members?.[0]
          ?.user;

      return {
        registrationId:
          full.id,
        name:
          full.entryName ||
          firstMember?.player
            ?.identity
            ?.inGameName ||
          firstMember?.fullName ||
          'Tournament Entry',
        logoUrl:
          full.entryLogoUrl ??
          null,
        members:
          (
            full.members ??
            []
          ).map(
            (
              member: any,
            ) => ({
              userId:
                member.userId ??
                member.user?.id,
              name:
                member.user?.player
                  ?.identity
                  ?.inGameName ||
                member.user
                  ?.fullName ||
                'Player',
              playerCode:
                member.user?.player
                  ?.playerCode ??
                null,
              profileImageUrl:
                member.user?.player
                  ?.profileImageUrl ??
                null,
            }),
          ),
      };
    };

    const achievements =
      await tx.achievement.findMany({
        where: {
          tournamentId,
          type: {
            in: [
              'GOLDEN_BOOT',
              'GOLDEN_GLOVE',
              'BEST_PLAYER',
            ],
          },
        },
        include: {
          user: {
            select: {
              id: true,
              fullName: true,
              player: {
                select: {
                  playerCode:
                    true,
                  profileImageUrl:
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
        orderBy: {
          awardedAt:
            'asc',
        },
      });

    const awardWinners = (
      type: string,
    ) =>
      achievements
        .filter(
          (
            achievement: any,
          ) =>
            achievement.type ===
            type,
        )
        .map(
          (
            achievement: any,
          ) => ({
            userId:
              achievement.user.id,
            name:
              achievement.user.player
                ?.identity
                ?.inGameName ||
              achievement.user
                .fullName,
            playerCode:
              achievement.user.player
                ?.playerCode ??
              null,
            profileImageUrl:
              achievement.user.player
                ?.profileImageUrl ??
              null,
            description:
              achievement.description ??
              null,
            metadata:
              achievement.metadata ??
              null,
          }),
        );

    const standings =
      await tx.tournamentStanding.findMany({
        where: {
          tournamentId,
        },
        include: {
          registration:
            true,
        },
        orderBy: [
          {
            points:
              'desc',
          },
          {
            goalDifference:
              'desc',
          },
          {
            goalsFor:
              'desc',
          },
        ],
      });

    const rawCompletedMatches =
      await tx.match.findMany({
        where: {
          tournamentId,
          status:
            'COMPLETED',
          confirmedResultSubmissionId: {
            not: null,
          },
        },
        include: {
          confirmedResult:
            true,
          fixture: {
            select: {
              id: true,
              status: true,
              sequence: true,
              groupId: true,
              phase: true,
              matchday: true,
              roundNumber: true,
              roundName:
                true,
              homeRegistrationId:
                true,
              awayRegistrationId:
                true,
            },
          },
        },
      });

    const completedMatches = deduplicateFixtureRecords(
      rawCompletedMatches
        .map((match: any) => ({
          ...match.fixture,
          match: {
            status: match.status,
            confirmedResultSubmissionId: match.confirmedResultSubmissionId,
            confirmedResult: match.confirmedResult
              ? { id: match.confirmedResult.id, status: match.confirmedResult.status }
              : null,
          },
          sourceMatch: match,
        }))
        .filter(isCanonicalCompletedFixture),
      tournament.competitionFormat,
      tournament.legType,
    ).map((fixture: any) => fixture.sourceMatch);

    let totalGoals = 0;
    let biggestWin:
      any | null = null;

    for (
      const match
      of completedMatches
    ) {
      const result =
        match.confirmedResult;

      if (!result) {
        continue;
      }

      totalGoals +=
        result.homeScore +
        result.awayScore;

      const margin =
        Math.abs(
          result.homeScore -
            result.awayScore,
        );

      if (
        !biggestWin ||
        margin >
          biggestWin.margin
      ) {
        const home =
          registrationById.get(
            match.fixture
              .homeRegistrationId,
          );
        const away =
          registrationById.get(
            match.fixture
              .awayRegistrationId,
          );

        biggestWin = {
          margin,
          roundName:
            match.fixture
              .roundName,
          home:
            entrySnapshot(
              home,
            ),
          away:
            entrySnapshot(
              away,
            ),
          homeScore:
            result.homeScore,
          awayScore:
            result.awayScore,
        };
      }
    }

    const scoringLeader =
      [
        ...standings,
      ].sort(
        (
          first: any,
          second: any,
        ) =>
          second.goalsFor -
            first.goalsFor ||
          second.points -
            first.points,
      )[0] ??
      null;

    const defenceLeader =
      [
        ...standings,
      ]
        .filter(
          (
            row: any,
          ) =>
            row.played >
            0,
        )
        .sort(
          (
            first: any,
            second: any,
          ) =>
            first.goalsAgainst -
              second.goalsAgainst ||
            second.points -
              first.points,
        )[0] ??
      null;

    // Immutable scoped Team/DUO trophies live in the already-persisted
    // TournamentSummary JSON snapshot. They are never written to an individual
    // player's achievement record or inferred from individual game data.
    const teamRecords = ['DUO', 'TEAM'].includes(tournament.mode)
      ? calculateTeamHonours(completedMatches, new Set<string>(registrations.map((row: any) => row.id)))
      : null;
    const officialTeamHonours = teamRecords ? {
      scope: teamRecords.scope,
      source: teamRecords.source,
      goldenBoot: teamRecords.goldenBoot.map(row => ({
        entry: entrySnapshot(registrationById.get(row.registrationId)),
        goals: row.value,
        matches: row.matches,
      })),
      defensiveRecord: teamRecords.defensiveRecord.map(row => ({
        entry: entrySnapshot(registrationById.get(row.registrationId)),
        cleanSheets: row.value,
        matches: row.matches,
      })),
    } : null;

    return {
      version: 2,
      teamHonours: officialTeamHonours,
      tournament: {
        id:
          tournament.id,
        name:
          tournament.name,
        code:
          tournament.code,
        mode:
          tournament.mode,
        format:
          tournament.format,
        competitionFormat:
          tournament.competitionFormat,
        logoUrl:
          tournament.logoUrl ??
          null,
        completedAt:
          completedAt
            ? new Date(
                completedAt,
              ).toISOString()
            : null,
      },
      placements: {
        champion:
          entrySnapshot(
            placement.champion,
          ),
        runnerUp:
          entrySnapshot(
            placement.runnerUp,
          ),
        thirdPlace:
          (
            placement.thirdPlace ??
            []
          )
            .map(
              entrySnapshot,
            )
            .filter(
              Boolean,
            ),
      },
      awards: {
        goldenBoot:
          awardWinners(
            'GOLDEN_BOOT',
          ),
        goldenGlove:
          awardWinners(
            'GOLDEN_GLOVE',
          ),
        playerOfTournament:
          awardWinners(
            'BEST_PLAYER',
          ),
      },
      stats: {
        entries:
          registrations.length,
        completedMatches:
          completedMatches.length,
        totalGoals,
        averageGoalsPerMatch:
          completedMatches.length >
          0
            ? Number(
                (
                  totalGoals /
                  completedMatches.length
                ).toFixed(2),
              )
            : 0,
        highestScoringTeam:
          scoringLeader
            ? {
                entry:
                  entrySnapshot(
                    scoringLeader
                      .registration,
                  ),
                goals:
                  scoringLeader
                    .goalsFor,
              }
            : null,
        bestDefence:
          defenceLeader
            ? {
                entry:
                  entrySnapshot(
                    defenceLeader
                      .registration,
                  ),
                goalsAgainst:
                  defenceLeader
                    .goalsAgainst,
              }
            : null,
        biggestWin,
      },
    };
  }

  private async buildTournamentAwardMetrics(
    tx: any,
    tournamentId: string,
    statistics: any[],
    placement?: {
      champion?: {
        members: {
          userId: string;
        }[];
      } | null;

      runnerUp?: {
        members: {
          userId: string;
        }[];
      } | null;
    },
  ): Promise<AwardMetricRow[]> {
    const tournament =
      await tx.tournament.findUnique({
        where: {
          id: tournamentId,
        },

        select: {
          competitionFormat:
            true,
          legType:
            true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    const matches =
      await tx.match.findMany({
        where: {
          tournamentId,

          confirmedResultSubmissionId: {
            not: null,
          },
        },

        include: {
          confirmedResult: {
            include: {
              statEvents: {
                where: { type: 'APPLY' },
                select: { payload: true },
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
      });

    const canonicalMatches =
      deduplicateFixtureRecords(
        matches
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
      )
        .map(
          (fixture: any) =>
            fixture.sourceMatch,
        )
        .sort(
          (
            first: any,
            second: any,
          ) =>
            first.fixture
              .sequence -
            second.fixture
              .sequence,
        );

    const metrics =
      new Map<
        string,
        AwardMetricRow
      >(
        statistics.map(
          (statistic) => [
            statistic.userId,
            {
              userId:
                statistic.userId,
              matches:
                statistic.matches,
              wins:
                statistic.wins,
              draws:
                statistic.draws,
              losses:
                statistic.losses,
              goalsFor:
                statistic.goalsFor,
              goalsAgainst:
                statistic.goalsAgainst,
              goalDifference:
                statistic.goalDifference,
              cleanSheets: 0,
              bigMatchPoints: 0,
              longestWinStreak: 0,
            },
          ],
        ),
      );

    const currentStreak =
      new Map<string, number>();

    const applySide = (
      userIds: string[],
      won: boolean,
      cleanSheet: boolean,
      roundName: string,
    ) => {
      const normalizedRound =
        roundName.toLowerCase();

      const knockoutWinBonus =
        !won
          ? 0
          : normalizedRound.includes(
                'quarter',
              ) ||
              normalizedRound ===
                'qf'
            ? 0.5
            : normalizedRound.includes(
                  'semi',
                ) ||
                normalizedRound ===
                  'sf'
              ? 1
              : normalizedRound.includes(
                    'final',
                  ) &&
                  !/(3rd|third|bronze|placement|group|consolation|5th|7th|9th)/.test(
                    normalizedRound,
                  )
                ? 2
                : 0;

      for (
        const userId
        of userIds
      ) {
        const metric =
          metrics.get(
            userId,
          );

        if (!metric) {
          continue;
        }

        if (cleanSheet) {
          metric.cleanSheets +=
            1;
        }

        metric.bigMatchPoints +=
          knockoutWinBonus;

        const streak =
          won
            ? (
                currentStreak.get(
                  userId,
                ) ?? 0
              ) + 1
            : 0;

        currentStreak.set(
          userId,
          streak,
        );

        metric.longestWinStreak =
          Math.max(
            metric.longestWinStreak,
            streak,
          );
      }
    };

    for (
      const match
      of canonicalMatches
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

      applySide(
        resultPlayerIds(result, 'home', home.members),
        result.homeScore >
          result.awayScore,
        result.awayScore ===
          0,
        match.fixture
          .roundName ??
          '',
      );

      applySide(
        resultPlayerIds(result, 'away', away.members),
        result.awayScore >
          result.homeScore,
        result.homeScore ===
          0,
        match.fixture
          .roundName ??
          '',
      );
    }

    for (
      const member
      of placement?.champion
        ?.members ??
      []
    ) {
      const metric =
        metrics.get(
          member.userId,
        );

      if (metric) {
        metric.bigMatchPoints +=
          3;
      }
    }

    for (
      const member
      of placement?.runnerUp
        ?.members ??
      []
    ) {
      const metric =
        metrics.get(
          member.userId,
        );

      if (metric) {
        metric.bigMatchPoints +=
          1;
      }
    }

    return [
      ...metrics.values(),
    ];
  }

  private async calculateWinningStreaks(
    tx: any,
    tournamentId: string,
  ) {
    const tournament = await tx.tournament.findUnique({
      where: { id: tournamentId },
      select: { competitionFormat: true, legType: true, duoAggregateEnabled: true },
    });

    const rawMatches =
      await tx.match.findMany({
        where: {
          tournamentId,
          status: 'COMPLETED',
          confirmedResultSubmissionId: {
            not: null,
          },
        },

        include: {
          tournament: {
            select: {
              duoAggregateEnabled: true,
            },
          },

          confirmedResult: {
            include: {
              statEvents: {
                where: { type: 'APPLY' },
                select: { payload: true },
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
      });

    const orderTime = (match: any) => {
      const candidate =
        match.fixture?.scheduledAt ??
        match.fixture?.createdAt ??
        match.createdAt ??
        match.confirmedResult?.reviewedAt ??
        match.confirmedResult?.updatedAt ??
        match.updatedAt;
      return candidate instanceof Date ? candidate.getTime() : 0;
    };

    const matches = deduplicateFixtureRecords(
      rawMatches
        .map((match: any) => ({
          ...match.fixture,
          match: {
            status: match.status,
            confirmedResultSubmissionId: match.confirmedResultSubmissionId,
            confirmedResult: match.confirmedResult
              ? { id: match.confirmedResult.id, status: match.confirmedResult.status }
              : null,
          },
          sourceMatch: match,
        }))
        .filter(isCanonicalCompletedFixture),
      tournament?.competitionFormat,
      tournament?.legType,
    )
      .map((fixture: any) => fixture.sourceMatch)
      .sort(
        (first: any, second: any) =>
          orderTime(first) - orderTime(second) ||
          (first.fixture?.sequence ?? 0) - (second.fixture?.sequence ?? 0) ||
          String(first.id ?? '').localeCompare(String(second.id ?? '')),
      );

    const current =
      new Map<string, number>();

    const maximum =
      new Map<string, number>();

    const applyOutcome = (
      userId: string,
      won: boolean,
    ) => {
      const next =
        won
          ? (current.get(
              userId,
            ) ?? 0) + 1
          : 0;

      current.set(
        userId,
        next,
      );

      maximum.set(
        userId,
        Math.max(
          maximum.get(
            userId,
          ) ?? 0,
          next,
        ),
      );
    };

    for (
      const match
      of matches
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

      const homeWon =
        result.homeScore >
        result.awayScore;

      const awayWon =
        result.awayScore >
        result.homeScore;

      if (match.tournament?.duoAggregateEnabled) {
        const games = parseDuoGames(result.duoGames);
        if (games) {
          for (const [playerId, goals] of duoSideGoals(games, true)) {
            applyOutcome(playerId, goals.scored > goals.conceded);
          }
          for (const [playerId, goals] of duoSideGoals(games, false)) {
            applyOutcome(playerId, goals.scored > goals.conceded);
          }
          continue;
        }
      }

      for (
        const userId
        of resultPlayerIds(result, 'home', home.members)
      ) {
        applyOutcome(
          userId,
          homeWon,
        );
      }

      for (
        const userId
        of resultPlayerIds(result, 'away', away.members)
      ) {
        applyOutcome(
          userId,
          awayWon,
        );
      }
    }

    return maximum;
  }

  private async award(
    tx: any,
    userId: string,
    tournamentId: string,
    type:
      | 'TOURNAMENT_CHAMPION'
      | 'TOURNAMENT_RUNNER_UP'
      | 'GOLDEN_BOOT'
      | 'GOLDEN_GLOVE'
      | 'BEST_PLAYER'
      | 'WINNING_STREAK'
      | 'TOURNAMENT_PARTICIPATION',
    title: string,
    description: string,
    metadata: Record<
      string,
      string | number
    >,
  ) {
    await tx.achievement.upsert({
      where: {
        userId_tournamentId_type: {
          userId,
          tournamentId,
          type,
        },
      },

      create: {
        userId,
        tournamentId,
        type,
        title,
        description,
        metadata,
      },

      update: {
        title,
        description,
        metadata,
      },
    });
    if (
      type === 'TOURNAMENT_CHAMPION' ||
      type === 'GOLDEN_BOOT' ||
      type === 'GOLDEN_GLOVE' ||
      type === 'BEST_PLAYER'
    ) {
      await awardAchievementCoins(tx, tournamentId, userId, type);
    }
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

  private async assertLeagueAdmin(
    userId: string,
    leagueId: string,
  ) {
    const admin =
      await this.prisma.leagueAdmin.findUnique({
        where: {
          leagueId_userId: {
            leagueId,
            userId,
          },
        },
      });

    if (!admin) {
      throw new ForbiddenException({
        success: false,
        data: null,

        error: {
          code:
            'LEAGUE_ADMIN_REQUIRED',

          message:
            'League Admin permission is required.',
        },
      });
    }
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
}
