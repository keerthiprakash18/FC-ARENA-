import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';

import {
  PrismaService,
} from '../database/prisma.service.js';
import { AuthorizationService } from '../security/authorization.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import { awardBallonPodiumCoins } from '../experience/coin-economy.js';

import {
  calculatePerformanceRatings,
  DEFAULT_BALLON_RATING_WEIGHTS,
  DEFAULT_RATING_WEIGHTS,
  type AwardMetricRow,
  type RatingWeights,
} from '../achievements/award-scoring.js';

import {
  deduplicateFixtureRecords,
  isCanonicalCompletedFixture,
} from '../tournaments/fixture-deduplication.js';

import {
  duoSideGoals,
  validateDuoAggregate,
} from '../results/duo-aggregate.js';
import { resultPlayerIds } from '../results/result-roster.js';

import type {
  CreateBallonSeasonDto,
} from './dto/create-ballon-season.dto.js';

import type {
  UpdateBallonSeasonDto,
} from './dto/update-ballon-season.dto.js';

interface SeasonStats
  extends AwardMetricRow {
  fantasyPoints: number;
  tournamentsPlayed: number;
  soloTournamentsPlayed: number;
  duoTournamentsPlayed: number;
  teamTournamentsPlayed: number;
  tournamentTitles: number;
  firstCompetitiveAt:
    string | null;
}

type TournamentRequirements = {
  SOLO: number;
  DUO: number;
  TEAM: number;
};

interface PlayerIdentity {
  fullName: string;
  inGameName: string | null;
  playerCode: string | null;
  profileImageUrl: string | null;
}

export interface LiveRankingRow
  extends SeasonStats,
    PlayerIdentity {
  position: number;
  previousPosition:
    number | null;
  rankChange:
    number | null;
  eligible: boolean;
  rating: number;
  ratingBreakdown:
    Record<
      string,
      number
    >;
  eligibilityReasons: string[];
}

@Injectable()
export class BallonService {
  private readonly logger = new Logger(BallonService.name);

  constructor(
    private readonly prisma:
      PrismaService,
    @Optional() private readonly cache?: RedisCacheService,
    @Optional() private readonly authorization?: AuthorizationService,
  ) {}

  private isMissingTableError(error: unknown): boolean {
    if (!error || typeof error !== 'object') return false;
    const record = error as { code?: unknown; meta?: { code?: unknown } };
    return record.code === 'P2021' || record.meta?.code === '42P01';
  }

  private async invalidateBallonCache() {
    if (!this.cache) return;
    try {
      await this.cache.delByPrefix('ballon:v1:');
    } catch (error) {
      this.logger.warn(
        `Failed to invalidate Ballon cache: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  async createSeason(
    userId: string,
    dto:
      CreateBallonSeasonDto,
  ) {
    const startAt =
      new Date(
        dto.startAt,
      );

    const endAt =
      new Date(
        dto.endAt,
      );

    this.assertValidPeriod(
      startAt,
      endAt,
    );

    const eligibleLeagueIds =
      this.uniqueIds(
        dto.eligibleLeagueIds,
      );

    const eligibleTournamentIds =
      this.uniqueIds(
        dto.eligibleTournamentIds,
      );

    await this.assertCanManageScope(
      userId,
      eligibleLeagueIds,
      eligibleTournamentIds,
    );

    await this.assertScopeExists(
      eligibleLeagueIds,
      eligibleTournamentIds,
    );

    const scoringConfig =
      this.normalizeScoringConfig(
        dto.scoringConfig,
      );

    const minimumMatches =
      dto.minimumMatches ??
      10;

    const maximumMatches =
      dto.maximumMatches ??
      40;

    this.assertMatchBounds(
      minimumMatches,
      maximumMatches,
    );

    const tournamentRequirements =
      this.normalizeTournamentRequirements(
        dto.tournamentRequirements ?? {
          SOLO: 0,
          DUO: 0,
          TEAM: 0,
        },
      );

    const season =
      await this.prisma.ballonSeason.create({
        data: {
          name:
            dto.name.trim(),
          startAt,
          endAt,
          minimumMatches,
          maximumMatches,
          rankingLimit:
            dto.rankingLimit ??
            20,
          eligibleLeagueIds,
          eligibleTournamentIds,
          tournamentRequirements:
            tournamentRequirements as any,
          scoringConfig:
            scoringConfig as any,
          createdByUserId:
            userId,
        },
      });

    return {
      success: true,
      data: {
        season,
      },
      error: null,
    };
  }

  async updateSeason(
    userId: string,
    seasonId: string,
    dto:
      UpdateBallonSeasonDto,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status !==
      'DRAFT'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_SEASON_CONFIG_LOCKED',
          message:
            'Ballon season rules are frozen after the season starts.',
        },
      });
    }

    const startAt =
      dto.startAt
        ? new Date(
            dto.startAt,
          )
        : season.startAt;

    const endAt =
      dto.endAt
        ? new Date(
            dto.endAt,
          )
        : season.endAt;

    this.assertValidPeriod(
      startAt,
      endAt,
    );

    const eligibleLeagueIds =
      dto.eligibleLeagueIds
        ? this.uniqueIds(
            dto.eligibleLeagueIds,
          )
        : this.jsonStringArray(
            season.eligibleLeagueIds,
          );

    const eligibleTournamentIds =
      dto.eligibleTournamentIds
        ? this.uniqueIds(
            dto.eligibleTournamentIds,
          )
        : this.jsonStringArray(
            season.eligibleTournamentIds,
          );

    await this.assertCanManageScope(
      userId,
      eligibleLeagueIds,
      eligibleTournamentIds,
    );

    await this.assertScopeExists(
      eligibleLeagueIds,
      eligibleTournamentIds,
    );

    const scoringConfig =
      dto.scoringConfig
        ? this.normalizeScoringConfig(
            dto.scoringConfig,
          )
        : this.normalizeScoringConfig(
            season.scoringConfig as
              Record<string, number>,
          );

    const minimumMatches =
      dto.minimumMatches ??
      season.minimumMatches;

    const maximumMatches =
      dto.maximumMatches ??
      season.maximumMatches;

    this.assertMatchBounds(
      minimumMatches,
      maximumMatches,
    );

    const tournamentRequirements =
      dto.tournamentRequirements
        ? this.normalizeTournamentRequirements(
            dto.tournamentRequirements,
          )
        : this.normalizeTournamentRequirements(
            season.tournamentRequirements as
              Record<string, number>,
          );

    const updated =
      await this.prisma.ballonSeason.update({
        where: {
          id: seasonId,
        },

        data: {
          name:
            dto.name?.trim(),
          startAt,
          endAt,
          minimumMatches,
          maximumMatches,
          rankingLimit:
            dto.rankingLimit,
          eligibleLeagueIds,
          eligibleTournamentIds,
          tournamentRequirements:
            tournamentRequirements as any,
          scoringConfig:
            scoringConfig as any,
        },
      });

    await this.invalidateBallonCache();

    return {
      success: true,
      data: {
        season:
          updated,
      },
      error: null,
    };
  }

  async startSeason(
    userId: string,
    seasonId: string,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status ===
      'LIVE'
    ) {
      return {
        success: true,
        data: {
          season,
        },
        error: null,
      };
    }

    if (
      season.status !==
      'DRAFT'
    ) {
      throw this.invalidTransition(
        season.status,
        'LIVE',
      );
    }

    const updated =
      await this.prisma.ballonSeason.update({
        where: {
          id: season.id,
        },

        data: {
          status:
            'LIVE',
          liveAt:
            new Date(),
        },
      });

    await this.invalidateBallonCache();

    return {
      success: true,
      data: {
        season:
          updated,
      },
      error: null,
    };
  }

  async finalizeSeason(
    userId: string,
    seasonId: string,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status ===
      'FINALIZING'
    ) {
      return {
        success: true,
        data: {
          season,
        },
        error: null,
      };
    }

    if (
      season.status !==
      'LIVE'
    ) {
      throw this.invalidTransition(
        season.status,
        'FINALIZING',
      );
    }

    if (
      new Date() <
      season.endAt
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_SEASON_NOT_ENDED',
          message:
            'The Ballon period must end before finalization.',
        },
      });
    }

    const updated =
      await this.prisma.ballonSeason.update({
        where: {
          id:
            season.id,
        },

        data: {
          status:
            'FINALIZING',
        },
      });

    await this.invalidateBallonCache();

    return {
      success: true,
      data: {
        season:
          updated,
      },
      error: null,
    };
  }

  async lockSeason(
    userId: string,
    seasonId: string,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status ===
        'LOCKED' ||
      season.status ===
        'ARCHIVED'
    ) {
      return this.getSeason(
        userId,
        seasonId,
      );
    }

    if (
      season.status !==
      'FINALIZING'
    ) {
      throw this.invalidTransition(
        season.status,
        'LOCKED',
      );
    }

    /*
     * Recalculate immediately before
     * locking. Final rows are then
     * stored as an immutable snapshot.
     */
    const computed =
      await this.computeRankings(
        season,
      );

    const eligible =
      computed.rows.filter(
        (row) =>
          row.eligible,
      );

    if (
      eligible.length ===
      0
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code:
            'NO_ELIGIBLE_BALLON_PLAYERS',
          message:
            'No player meets the Ballon minimum-match requirement.',
        },
      });
    }

    const winner =
      eligible[0];

    const risingStar =
      await this.findRisingStar(
        season,
        eligible,
      );

    await this.prisma.$transaction(
      async (tx) => {
        const latest =
          await tx.ballonSeason.findUnique({
            where: {
              id:
                season.id,
            },
          });

        if (!latest) {
          throw this.seasonNotFound();
        }

        if (
          latest.status ===
            'LOCKED' ||
          latest.status ===
            'ARCHIVED'
        ) {
          return;
        }

        if (
          latest.status !==
          'FINALIZING'
        ) {
          throw this.invalidTransition(
            latest.status,
            'LOCKED',
          );
        }

        await tx.ballonFinalRanking.deleteMany({
          where: {
            seasonId:
              season.id,
          },
        });

        await tx.ballonFinalRanking.createMany({
          data:
            eligible.map(
              (row) => ({
                seasonId:
                  season.id,
                userId:
                  row.userId,
                rank:
                  row.position,
                rating:
                  row.rating,
                breakdown:
                  row.ratingBreakdown as any,
                statistics:
                  this.statisticsSnapshot(
                    row,
                  ) as any,
              }),
            ),
        });

        await tx.seasonalAward.upsert({
          where: {
            userId_seasonId_type: {
              userId:
                winner.userId,
              seasonId:
                season.id,
              type:
                'FC_ARENA_BALLON',
            },
          },

          create: {
            userId:
              winner.userId,
            seasonId:
              season.id,
            type:
              'FC_ARENA_BALLON',
            title:
              'FC Arena Ballon',
            description:
              `${season.name} winner with a ${winner.rating.toFixed(1)} rating.`,
            metadata: {
              rank: 1,
              rating:
                winner.rating,
              breakdown:
                winner.ratingBreakdown,
            } as any,
          },

          update: {
            title:
              'FC Arena Ballon',
            description:
              `${season.name} winner with a ${winner.rating.toFixed(1)} rating.`,
            metadata: {
              rank: 1,
              rating:
                winner.rating,
              breakdown:
                winner.ratingBreakdown,
            } as any,
          },
        });

        if (
          risingStar
        ) {
          await tx.seasonalAward.upsert({
            where: {
              userId_seasonId_type: {
                userId:
                  risingStar.userId,
                seasonId:
                  season.id,
                type:
                  'RISING_STAR',
              },
            },

            create: {
              userId:
                risingStar.userId,
              seasonId:
                season.id,
              type:
                'RISING_STAR',
              title:
                'Rising Star',
              description:
                `Top eligible newcomer in ${season.name} with a ${risingStar.rating.toFixed(1)} rating.`,
              metadata: {
                rank:
                  risingStar.position,
                rating:
                  risingStar.rating,
              } as any,
            },

            update: {
              title:
                'Rising Star',
              description:
                `Top eligible newcomer in ${season.name} with a ${risingStar.rating.toFixed(1)} rating.`,
              metadata: {
                rank:
                  risingStar.position,
                rating:
                  risingStar.rating,
              } as any,
            },
          });
        }

        await tx.ballonSeason.update({
          where: {
            id:
              season.id,
          },

          data: {
            status:
              'LOCKED',
            finalWinnerUserId:
              winner.userId,
            risingStarUserId:
              risingStar
                ?.userId ??
              null,
            lockedAt:
              new Date(),
          },
        });

        await awardBallonPodiumCoins(
          tx,
          season.id,
          eligible.slice(0, 3).map((row) => ({ userId: row.userId, position: row.position })),
        );
      },
      {
        isolationLevel:
          'Serializable',
      },
    );

    await this.invalidateBallonCache();

    return this.getSeason(
      userId,
      seasonId,
    );
  }

  async archiveSeason(
    userId: string,
    seasonId: string,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status ===
      'ARCHIVED'
    ) {
      return {
        success: true,
        data: {
          season,
        },
        error: null,
      };
    }

    if (
      season.status !==
      'LOCKED'
    ) {
      throw this.invalidTransition(
        season.status,
        'ARCHIVED',
      );
    }

    const updated =
      await this.prisma.ballonSeason.update({
        where: {
          id:
            season.id,
        },

        data: {
          status:
            'ARCHIVED',
          archivedAt:
            new Date(),
        },
      });

    await this.invalidateBallonCache();

    return {
      success: true,
      data: {
        season:
          updated,
      },
      error: null,
    };
  }

  async deleteSeason(
    userId: string,
    seasonId: string,
  ) {
    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertCanManageSeason(
      userId,
      season,
    );

    if (
      season.status === 'LOCKED' ||
      season.status === 'ARCHIVED'
    ) {
      throw new ConflictException({
        success: false,
        data: null,
        error: {
          code: 'BALLON_SEASON_DELETE_LOCKED',
          message:
            'Locked or archived Ballon seasons are immutable. Create a new season instead.',
        },
      });
    }

    await this.prisma.ballonSeason.delete({
      where: {
        id: season.id,
      },
    });

    await this.invalidateBallonCache();

    return {
      success: true,
      data: {
        seasonId: season.id,
        deleted: true,
      },
      error: null,
    };
  }

  async getSeasons(
    userId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const seasons =
      await this.prisma.ballonSeason.findMany({
        where: {
          status: {
            in: [
              'LIVE',
              'FINALIZING',
              'LOCKED',
              'ARCHIVED',
            ],
          },
        },

        orderBy: [
          {
            startAt:
              'desc',
          },
          {
            createdAt:
              'desc',
          },
        ],

        take: 50,
      });

    const winnerIds =
      [
        ...new Set(
          seasons
            .flatMap(
              (season) => [
                season.finalWinnerUserId,
                season.risingStarUserId,
              ],
            )
            .filter(
              (
                value,
              ): value is string =>
                typeof value ===
                'string',
            ),
        ),
      ];

    const users =
      await this.usersForIds(
        winnerIds,
      );

    return {
      success: true,
      data: {
        seasons:
          seasons.map(
            (season) => ({
              ...this.presentSeason(season),
              winner:
                season.finalWinnerUserId
                  ? {
                      userId:
                        season.finalWinnerUserId,
                      ...this.identityFor(
                        users,
                        season.finalWinnerUserId,
                      ),
                    }
                  : null,
              risingStar:
                season.risingStarUserId
                  ? {
                      userId:
                        season.risingStarUserId,
                      ...this.identityFor(
                        users,
                        season.risingStarUserId,
                      ),
                    }
                  : null,
            }),
          ),
      },
      error: null,
    };
  }

  async getAdminSeasons(
    userId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const user =
      await this.prisma.user.findUnique({
        where: {
          id: userId,
        },

        select: {
          role: true,
        },
      });

    if (!user) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'ADMIN_PERMISSION_REQUIRED',
          message:
            'FC Arena admin permission is required.',
        },
      });
    }

    const seasons =
      await this.prisma.ballonSeason.findMany({
        orderBy: [
          {
            startAt:
              'desc',
          },
          {
            createdAt:
              'desc',
          },
        ],

        take: 50,
      });

    if (
      user.role ===
      'SUPER_ADMIN'
    ) {
      return {
        success: true,
        data: {
          seasons: seasons.map(
            (season) =>
              this.presentSeason(season),
          ),
        },
        error: null,
      };
    }

    const canManageLeague = (
      leagueId: string,
      admin: { role?: string | null; permissions?: unknown } | undefined,
      creatorId: string | undefined,
    ) => {
      if (creatorId && creatorId === userId) return true;
      if (admin?.role === 'OWNER') return true;
      const perms = Array.isArray(admin?.permissions) ? admin.permissions : [];
      return perms.includes('MANAGE_SETTINGS') || perms.includes('MANAGE_TOURNAMENTS');
    };

    const adminRoles =
      await this.prisma.leagueAdmin.findMany({
        where: {
          userId,
        },

        select: {
          leagueId: true,
          role: true,
          permissions: true,
        },
      });

    const adminByLeague = new Map(
      adminRoles.map((role) => [role.leagueId, role]),
    );

    const tournamentIds =
      [
        ...new Set(
          seasons.flatMap(
            (season) =>
              this.jsonStringArray(
                season.eligibleTournamentIds,
              ),
          ),
        ),
      ];

    const tournamentScopes =
      tournamentIds.length > 0
        ? await this.prisma.tournament.findMany({
            where: {
              id: {
                in:
                  tournamentIds,
              },
            },

            select: {
              id: true,
              leagueId: true,
            },
          })
        : [];

    const tournamentLeague =
      new Map(
        tournamentScopes.map(
          (tournament) => [
            tournament.id,
            tournament.leagueId,
          ],
        ),
      );

    const allRequiredLeagueIds = [
      ...new Set(
        seasons.flatMap((season) => [
          ...this.jsonStringArray(season.eligibleLeagueIds),
          ...this.jsonStringArray(season.eligibleTournamentIds)
            .map((tid) => tournamentLeague.get(tid))
            .filter((lid): lid is string => Boolean(lid)),
        ]),
      ),
    ];

    const leaguesForCreatorCheck =
      allRequiredLeagueIds.length > 0 && typeof this.prisma.league?.findMany === 'function'
        ? await this.prisma.league.findMany({
            where: { id: { in: allRequiredLeagueIds } },
            select: { id: true, creatorUserId: true },
          })
        : [];
    const creatorByLeague = new Map(
      leaguesForCreatorCheck.map((league) => [league.id, league.creatorUserId]),
    );

    const manageable =
      seasons.filter(
        (season) => {
          const required =
            new Set([
              ...this.jsonStringArray(
                season.eligibleLeagueIds,
              ),
              ...this.jsonStringArray(
                season.eligibleTournamentIds,
              )
                .map(
                  (tournamentId) =>
                    tournamentLeague.get(
                      tournamentId,
                    ),
                )
                .filter(
                  (
                    leagueId,
                  ): leagueId is string =>
                    Boolean(
                      leagueId,
                    ),
                ),
            ]);

          return (
            required.size >
              0 &&
            [
              ...required,
            ].every(
              (leagueId) =>
                canManageLeague(
                  leagueId,
                  adminByLeague.get(leagueId),
                  creatorByLeague.get(leagueId),
                ),
            )
          );
        },
      );

    return {
      success: true,
      data: {
        seasons:
          manageable.map(
            (season) =>
              this.presentSeason(season),
          ),
      },
      error: null,
    };
  }

  async getCurrentSeason(
    userId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const season =
      await this.findCurrentSeason();

    if (!season) {
      return {
        success: true,
        data: {
          season: null,
        },
        error: null,
      };
    }

    const canView = await this.assertSeasonVisible(userId, season).then(() => true).catch((error) => {
      if (error instanceof ForbiddenException) return false;
      throw error;
    });
    if (!canView) {
      return {
        success: true,
        data: {
          season: null,
        },
        error: null,
      };
    }

    const rankings =
      await this.getRankingsData(
        season,
        season.rankingLimit,
        undefined,
        userId,
      );

    return {
      success: true,
      data: {
        season: this.presentSeason(season),
        rankings,
      },
      error: null,
    };
  }

  async getSeason(
    userId: string,
    seasonId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertSeasonVisible(
      userId,
      season,
    );

    const rankings =
      await this.getRankingsData(
        season,
        season.rankingLimit,
        undefined,
        userId,
      );

    return {
      success: true,
      data: {
        season: this.presentSeason(season),
        rankings,
      },
      error: null,
    };
  }

  async getRankings(
    userId: string,
    seasonId: string,
    rawLimit?: string,
    tournamentId?: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertSeasonVisible(
      userId,
      season,
    );

    const requested =
      Number(
        rawLimit,
      );

    const limit:
      number | undefined =
      rawLimit ===
      'all'
        ? undefined
        : [10, 20, 50].includes(
              requested,
            )
          ? requested
          : season.rankingLimit;

    const rankings =
      await this.getRankingsData(
        season,
        limit,
        tournamentId,
        userId,
      );

    return {
      success: true,
      data: {
        season: this.presentSeason(season),
        ...rankings,
      },
      error: null,
    };
  }

  async getMyRanking(
    userId: string,
    seasonId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertSeasonVisible(
      userId,
      season,
    );

    const rankings =
      await this.getRankingsData(
        season,
        undefined,
        undefined,
        userId,
      );

    return {
      success: true,
      data: {
        season: this.presentSeason(season),
        ranking:
          rankings.rows.find(
            (row: any) =>
              row.userId ===
              userId,
          ) ??
          null,
      },
      error: null,
    };
  }

  async getPlayerRanking(
    requesterUserId: string,
    seasonId: string,
    playerUserId: string,
  ) {
    await this.assertActiveUser(
      requesterUserId,
    );

    const season =
      await this.requireSeason(
        seasonId,
      );

    await this.assertSeasonVisible(
      requesterUserId,
      season,
    );

    const rankings =
      await this.getRankingsData(
        season,
        undefined,
        undefined,
        requesterUserId,
      );

    const ranking =
      rankings.rows.find(
        (row: any) =>
          row.userId ===
          playerUserId,
      ) ??
      null;

    if (!ranking) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_PLAYER_NOT_RANKED',
          message:
            'This player is not ranked in the selected Ballon season.',
        },
      });
    }

    return {
      success: true,
      data: {
        season: this.presentSeason(season),
        ranking,
      },
      error: null,
    };
  }

  async getAwardsOverview(
    userId: string,
  ) {
    await this.assertActiveUser(
      userId,
    );

    const [
      season,
      achievements,
      seasonalAwards,
      recentSeasonalAwards,
    ] =
      await Promise.all([
        this.findCurrentSeason(),

        this.prisma.achievement.findMany({
          where: {
            userId,
          },

          orderBy: {
            awardedAt:
              'desc',
          },

          take: 100,
        }),

        this.prisma.seasonalAward.findMany({
          where: {
            userId,
          },

          orderBy: {
            awardedAt:
              'desc',
          },

          take: 100,
        }),

        this.prisma.seasonalAward.findMany({
          include: {
            season: {
              select: {
                id: true,
                status: true,
                eligibleLeagueIds: true,
                eligibleTournamentIds: true,
              },
            },
          },
          orderBy: {
            awardedAt:
              'desc',
          },

          take: 40,
        }),
      ]);

    const seasonVisibilityCache = new Map<string, boolean>();
    const visibleRecentSeasonalAwards = [];
    for (const award of recentSeasonalAwards) {
      if (visibleRecentSeasonalAwards.length >= 12) break;
      const awardSeason = (award as { season?: any }).season;
      if (!awardSeason) {
        visibleRecentSeasonalAwards.push(award);
        continue;
      }
      if (!seasonVisibilityCache.has(awardSeason.id)) {
        const visible = await this.assertSeasonVisible(userId, awardSeason)
          .then(() => true)
          .catch((error) => {
            if (error instanceof ForbiddenException) return false;
            throw error;
          });
        seasonVisibilityCache.set(awardSeason.id, visible);
      }
      if (seasonVisibilityCache.get(awardSeason.id)) {
        const { season: _omitSeason, ...rest } = award as typeof award & { season?: unknown };
        visibleRecentSeasonalAwards.push(rest);
      }
    }

    const recentUserIds =
      [
        ...new Set(
          visibleRecentSeasonalAwards.map(
            (award) =>
              award.userId,
          ),
        ),
      ];

    const recentUsers =
      recentUserIds.length > 0
        ? await this.prisma.user.findMany({
            where: {
              id: {
                in:
                  recentUserIds,
              },
            },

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
          })
        : [];

    const recentUserMap =
      new Map(
        recentUsers.map(
          (user) => [
            user.id,
            user,
          ],
        ),
      );

    const tournamentCounts =
      achievements.reduce(
        (
          counts:
            Record<
              string,
              number
            >,
          achievement,
        ) => {
          const publicType =
            achievement.type ===
            'BEST_PLAYER'
              ? 'PLAYER_OF_TOURNAMENT'
              : achievement.type;

          counts[publicType] =
            (
              counts[
                publicType
              ] ??
              0
            ) + 1;

          return counts;
        },
        {},
      );

    const seasonalCounts =
      seasonalAwards.reduce(
        (
          counts:
            Record<
              string,
              number
            >,
          award,
        ) => {
          counts[award.type] =
            (
              counts[
                award.type
              ] ??
              0
            ) + 1;

          return counts;
        },
        {},
      );

    const visibleCurrentSeason = season
      ? await this.assertSeasonVisible(userId, season).then(() => season).catch((error) => {
          if (error instanceof ForbiddenException) return null;
          throw error;
        })
      : null;

    const currentRankings =
      visibleCurrentSeason
        ? await this.getRankingsData(
            visibleCurrentSeason,
            Math.min(
              10,
              visibleCurrentSeason.rankingLimit,
            ),
            undefined,
            userId,
          )
        : null;

    const memberships =
      await this.prisma.leagueMember.findMany({
        where: {
          userId,
        },

        select: {
          leagueId: true,
        },
      });

    const memberLeagueIds =
      memberships.map(
        (membership) =>
          membership.leagueId,
      );

    const visibilityWhere = memberLeagueIds.length > 0
      ? this.authorization
        ? await this.authorization.visibleTournamentWhere(userId, memberLeagueIds)
        : { visibility: { not: 'PRIVATE' as const } }
      : null;

    const activeAwardTournaments =
      memberLeagueIds.length >
      0
        ? await this.prisma.tournament.findMany({
            where: {
              AND: [
                { leagueId: { in: memberLeagueIds } },
                ...(visibilityWhere ? [visibilityWhere] : []),
                { mode: { in: ['SOLO', 'DUO', 'TEAM'] } },
                { status: { in: ['REGISTRATION_CLOSED', 'ACTIVE'] } },
              ],
            },

            select: {
              id: true,
              name: true,
              code: true,
              mode: true,
              status: true,
              startAt: true,

              league: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },

            orderBy: {
              updatedAt:
                'desc',
            },

          })
        : [];

    return {
      success: true,

      data: {
        currentBallon:
          visibleCurrentSeason
            ? {
                season: this.presentSeason(visibleCurrentSeason),
                rankings:
                  currentRankings,
              }
            : null,

        trophyCabinet: {
          ...tournamentCounts,
          ...seasonalCounts,
        },

        myTournamentAwards:
          achievements,

        mySeasonalAwards:
          seasonalAwards,

        activeAwardTournaments,

        recentSeasonalWinners:
          visibleRecentSeasonalAwards.map(
            (award) => {
              const user =
                recentUserMap.get(
                  award.userId,
                );

              return {
                ...award,
                player: {
                  fullName:
                    user
                      ?.fullName ??
                    'Player',
                  inGameName:
                    user
                      ?.player
                      ?.identity
                      ?.inGameName ??
                    null,
                  playerCode:
                    user
                      ?.player
                      ?.playerCode ??
                    null,
                  profileImageUrl:
                    user
                      ?.player
                      ?.profileImageUrl ??
                    null,
                },
              };
            },
          ),
      },

      error: null,
    };
  }

  /** Season scope is authoritative with explicit precedence; fails closed when empty. */
  private async ballonTournaments(season: any, viewerUserId?: string) {
    const leagues = this.jsonStringArray(season.eligibleLeagueIds);
    const tournaments = this.jsonStringArray(season.eligibleTournamentIds);
    let scopeWhere: Record<string, unknown>;
    if (tournaments.length > 0) {
      scopeWhere = { id: { in: tournaments } };
    } else if (leagues.length > 0) {
      scopeWhere = { leagueId: { in: leagues } };
    } else {
      return [];
    }

    const rows = await this.prisma.tournament.findMany({
      where: {
        mode: { in: ['SOLO', 'DUO', 'TEAM'] },
        status: { not: 'CANCELLED' },
        ...scopeWhere,
      },
      select: {
        id: true,
        name: true,
        leagueId: true,
        visibility: true,
        createdByUserId: true,
        mode: true,
        teamSize: true,
        competitionFormat: true,
        legType: true,
        duoAggregateEnabled: true,
        duoGamesPerFixture: true,
      },
    });

    if (!viewerUserId) return rows;
    const auth = this.authorization ?? new AuthorizationService(this.prisma);
    const visibilityChecks = await Promise.all(
      rows.map(async (row) =>
        row.visibility !== 'PRIVATE' || (await auth.canAccessTournamentVisibility(viewerUserId, row)),
      ),
    );
    return rows.filter((_, index) => visibilityChecks[index]);
  }

  private async getRankingsData(
    season: any,
    limit?: number,
    tournamentId?: string,
    viewerUserId?: string,
  ) {
    if (viewerUserId && tournamentId && typeof this.prisma.tournament?.findUnique === 'function') {
      const target = await this.prisma.tournament.findUnique({
        where: { id: tournamentId },
        select: { id: true, leagueId: true, visibility: true, createdByUserId: true },
      });
      if (target?.visibility === 'PRIVATE') {
        const auth = this.authorization ?? new AuthorizationService(this.prisma);
        await auth.assertCanAccessTournamentVisibility(viewerUserId, target);
      }
    }
    const scoped = await this.ballonTournaments(season);
    const hasPrivate = scoped.some((row) => row.visibility === 'PRIVATE');
    if (this.cache) {
      const cacheKey = hasPrivate && viewerUserId
        ? `ballon:v1:${season.id}:${limit ?? 'all'}:${tournamentId ?? 'all'}:u:${viewerUserId}`
        : `ballon:v1:${season.id}:${limit ?? 'all'}:${tournamentId ?? 'all'}`;
      return this.cache.getOrSetJson(cacheKey, 45, () =>
        this.computeRankingsData(season, limit, tournamentId, viewerUserId, !hasPrivate),
      );
    }
    return this.computeRankingsData(season, limit, tournamentId, viewerUserId, !hasPrivate);
  }

  private async computeRankingsData(
    season: any,
    limit?: number,
    tournamentId?: string,
    viewerUserId?: string,
    allowSnapshotWrite = true,
  ) {
    if (
      !tournamentId &&
      (season.status === 'LOCKED' || season.status === 'ARCHIVED')
    ) {
      const availableTournaments = await this.ballonTournaments(season, viewerUserId);
      const finalRows =
        await this.prisma.ballonFinalRanking.findMany({
          where: {
            seasonId:
              season.id,
          },

          orderBy: {
            rank:
              'asc',
          },

          ...(typeof limit ===
          'number'
            ? {
                take:
                  limit,
              }
            : {}),
        });

      const users =
        await this.usersForIds(
          finalRows.map(
            (row) =>
              row.userId,
          ),
        );

      return {
        locked: true,
        tournamentView: false,
        tournaments: availableTournaments.map(({ id, name, mode }) => ({ id, name, mode })),
        rows:
          finalRows.map(
            (row) => ({
              position:
                row.rank,
              userId:
                row.userId,
              ...this.identityFor(
                users,
                row.userId,
              ),
              rating:
                row.rating,
              ratingBreakdown:
                row.breakdown,
              statistics:
                row.statistics,
              previousPosition:
                null,
              rankChange:
                null,
              eligible: true,
            }),
          ),
      };
    }

    const computed =
      await this.computeRankings(
        season,
        tournamentId,
        viewerUserId,
      );

    // Tournament drill-down is informational; it must never alter the
    // season's official snapshots, positions or locked winner.
    // Never write global snapshots from a viewer-filtered calculation involving PRIVATE tournaments.
    if (!tournamentId && allowSnapshotWrite) {
      await this.captureDailySnapshot(season, computed.rows);
    }

    const movement = tournamentId
      ? new Map<string, number>()
      : await this.previousPositions(season.id);

    return {
      locked: false,
      tournamentView: Boolean(tournamentId),
      tournaments: computed.tournaments,
      rows:
        (
          typeof limit ===
          'number'
            ? computed.rows.slice(
                0,
                limit,
              )
            : computed.rows
        )
          .map(
            (row) => {
              const previous =
                movement.get(
                  row.userId,
                );

              return {
                ...row,
                previousPosition:
                  row.eligible && typeof previous === 'number'
                    ? previous : null,
                rankChange:
                  row.eligible && typeof previous === 'number'
                    ? previous - row.position : null,
              };
            },
          ),
    };
  }

  private async computeRankings(
    season: any,
    tournamentId?: string,
    viewerUserId?: string,
  ) {
    const allTournaments = await this.ballonTournaments(season, viewerUserId);
    if (tournamentId && !allTournaments.some((tournament) => tournament.id === tournamentId)) {
      throw new NotFoundException({
        success: false,
        data: null,
        error: {
          code: 'BALLON_TOURNAMENT_OUT_OF_SCOPE',
          message: 'This tournament is not included in the selected Ballon season.',
        },
      });
    }
    const tournaments = tournamentId
      ? allTournaments.filter((tournament) => tournament.id === tournamentId)
      : allTournaments;
    const tournamentOptions = allTournaments.map(({ id, name, mode }) => ({
      id, name, mode,
    }));

    const allowedTournamentIds =
      tournaments.map(
        (tournament) =>
          tournament.id,
      );

    if (
      allowedTournamentIds.length ===
      0
    ) {
      return {
        rows: [] as LiveRankingRow[],
        tournaments: tournamentOptions,
      };
    }

    const tournamentMap =
      new Map(
        tournaments.map(
          (tournament) => [
            tournament.id,
            tournament,
          ],
        ),
      );

    const rawMatches =
      await this.prisma.match.findMany({
        where: {
          tournamentId: {
            in:
              allowedTournamentIds,
          },

          confirmedResultSubmissionId: {
            not: null,
          },
        },

        include: {
          confirmedResult: {
            include: {
              statEvents: {
                where: { type: 'APPLY' },
                orderBy: { id: 'asc' },
              },
            },
          },

          fixture: {
            include: {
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
              },
            },
          },
        },
      });

    const endBoundary =
      season.status ===
        'LIVE'
        ? new Date(
            Math.min(
              Date.now(),
              season.endAt.getTime(),
            ),
          )
        : season.endAt;

    const rawInWindow =
      rawMatches.filter(
        (match) => {
          const result =
            match.confirmedResult;

          if (!result) {
            return false;
          }

          const eventAt =
            result.reviewedAt ??
            result.updatedAt;

          return (
            eventAt >=
              season.startAt &&
            eventAt <=
              endBoundary
          );
        },
      );

    // Exclude Event Cup no-show walkovers / double forfeits so only real matches affect Ballon d'Or.
    let walkoverMatchIds = new Set<string>();
    const candidateIds = rawInWindow.map((match) => match.id).filter(Boolean);
    if (candidateIds.length > 0 && typeof this.prisma.eventCampaignWalkoverClaim?.findMany === 'function') {
      try {
        const claims = await this.prisma.eventCampaignWalkoverClaim.findMany({
          where: {
            matchId: { in: candidateIds },
            status: { in: ['AWARDED_WALKOVER', 'DOUBLE_FORFEIT'] },
          },
          select: { matchId: true },
        });
        walkoverMatchIds = new Set(claims.map((c) => c.matchId));
      } catch (error) {
        if (!this.isMissingTableError(error)) {
          throw error;
        }
        // Safe fallback for pre-migration / missing event_campaign_walkover_claims table.
      }
    }
    const inWindow = walkoverMatchIds.size > 0
      ? rawInWindow.filter((match) => !walkoverMatchIds.has(match.id))
      : rawInWindow;

    const byTournament =
      new Map<
        string,
        any[]
      >();

    for (
      const match
      of inWindow
    ) {
      const collection =
        byTournament.get(
          match.tournamentId,
        ) ??
        [];

      collection.push(
        match,
      );

      byTournament.set(
        match.tournamentId,
        collection,
      );
    }

    const canonical:
      any[] = [];

    for (
      const [
        tournamentId,
        matches,
      ] of byTournament.entries()
    ) {
      const tournament =
        tournamentMap.get(
          tournamentId,
        );

      if (!tournament) {
        continue;
      }

      const deduplicated =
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
        ).map(
          (fixture: any) =>
            fixture.sourceMatch,
        );

      canonical.push(
        ...deduplicated,
      );
    }

    const matchOrderTime = (match: any): number => {
      const candidate =
        match.fixture?.scheduledAt ??
        match.fixture?.createdAt ??
        match.createdAt ??
        match.confirmedResult?.reviewedAt ??
        match.confirmedResult?.updatedAt ??
        match.updatedAt;
      return candidate instanceof Date ? candidate.getTime() : 0;
    };

    canonical.sort(
      (
        first,
        second,
      ) =>
        matchOrderTime(first) -
          matchOrderTime(second) ||
        (first.fixture?.sequence ?? 0) -
          (second.fixture?.sequence ?? 0) ||
        String(first.id ?? '').localeCompare(String(second.id ?? '')),
    );

    const aggregates =
      new Map<
        string,
        SeasonStats
      >();

    const identities =
      new Map<
        string,
        PlayerIdentity
      >();

    const tournamentSets =
      new Map<
        string,
        Set<string>
      >();

    const tournamentModeSets =
      new Map<
        string,
        Record<
          'SOLO' | 'DUO' | 'TEAM',
          Set<string>
        >
      >();

    const currentStreak =
      new Map<
        string,
        number
      >();

    const ensure = (
      member: any,
    ) => {
      const userId =
        member.userId;

      if (
        !aggregates.has(
          userId,
        )
      ) {
        aggregates.set(
          userId,
          {
            userId,
            matches: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            goalsFor: 0,
            goalsAgainst: 0,
            goalDifference: 0,
            cleanSheets: 0,
            bigMatchPoints: 0,
            longestWinStreak: 0,
            fantasyPoints: 0,
            tournamentsPlayed: 0,
            soloTournamentsPlayed: 0,
            duoTournamentsPlayed: 0,
            teamTournamentsPlayed: 0,
            tournamentTitles: 0,
            firstCompetitiveAt:
              null,
          },
        );
      }

      identities.set(
        userId,
        {
          fullName:
            member.user
              .fullName,
          inGameName:
            member.user
              .player
              ?.identity
              ?.inGameName ??
            null,
          playerCode:
            member.user
              .player
              ?.playerCode ??
            null,
          profileImageUrl:
            member.user
              .player
              ?.profileImageUrl ??
            null,
        },
      );

      if (
        !tournamentSets.has(
          userId,
        )
      ) {
        tournamentSets.set(
          userId,
          new Set(),
        );
      }

      if (
        !tournamentModeSets.has(
          userId,
        )
      ) {
        tournamentModeSets.set(
          userId,
          {
            SOLO: new Set(),
            DUO: new Set(),
            TEAM: new Set(),
          },
        );
      }

      return aggregates.get(
        userId,
      )!;
    };

    const apply = (
      member: any,
      tournamentId: string,
      goalsFor: number,
      goalsAgainst: number,
      won: boolean,
      draw: boolean,
      roundName: string,
      eventAt: Date,
      mode: 'SOLO' | 'DUO' | 'TEAM',
    ) => {
      const aggregate =
        ensure(
          member,
        );

      if (
        !aggregate.firstCompetitiveAt ||
        eventAt <
          new Date(
            aggregate.firstCompetitiveAt,
          )
      ) {
        aggregate.firstCompetitiveAt =
          eventAt.toISOString();
      }

      aggregate.matches +=
        1;

      aggregate.goalsFor +=
        goalsFor;

      aggregate.goalsAgainst +=
        goalsAgainst;

      aggregate.goalDifference =
        aggregate.goalsFor -
        aggregate.goalsAgainst;

      if (won) {
        aggregate.wins +=
          1;
      } else if (draw) {
        aggregate.draws +=
          1;
      } else {
        aggregate.losses +=
          1;
      }

      if (
        goalsAgainst ===
        0
      ) {
        aggregate.cleanSheets +=
          1;
      }

      const normalizedRound =
        roundName.toLowerCase();

      if (won) {
        if (
          normalizedRound.includes(
            'quarter',
          ) ||
          normalizedRound ===
            'qf'
        ) {
          aggregate.bigMatchPoints +=
            0.5;
        } else if (
          normalizedRound.includes(
            'semi',
          ) ||
          normalizedRound ===
            'sf'
        ) {
          aggregate.bigMatchPoints +=
            1;
        } else if (
          normalizedRound.includes(
            'final',
          ) &&
          !/(3rd|third|bronze|placement|group|consolation|5th|7th|9th)/.test(
            normalizedRound,
          )
        ) {
          aggregate.bigMatchPoints +=
            2;
        }
      }

      const nextStreak =
        won
          ? (
              currentStreak.get(
                aggregate.userId,
              ) ??
              0
            ) + 1
          : 0;

      currentStreak.set(
        aggregate.userId,
        nextStreak,
      );

      aggregate.longestWinStreak =
        Math.max(
          aggregate.longestWinStreak,
          nextStreak,
        );

      tournamentSets
        .get(
          aggregate.userId,
        )
        ?.add(
          tournamentId,
        );

      tournamentModeSets
        .get(
          aggregate.userId,
        )?.[mode].add(
          tournamentId,
        );
    };

    type MatchEvent = {
      member: any;
      tournamentId: string;
      mode: 'SOLO' | 'DUO' | 'TEAM';
      goalsFor: number;
      goalsAgainst: number;
      won: boolean;
      draw: boolean;
      roundName: string;
      eventAt: Date;
      orderTime: number;
      sequence: number;
      matchId: string;
    };

    const eventsByUser =
      new Map<string, MatchEvent[]>();

    const queue = (
      member: any,
      event: Omit<MatchEvent, 'member'>,
    ) => {
      ensure(member);
      const events =
        eventsByUser.get(member.userId) ?? [];
      events.push({
        member,
        ...event,
      });
      eventsByUser.set(
        member.userId,
        events,
      );
    };

    const knownMembersById = new Map<string, any>();
    const missingFrozenIds = new Set<string>();
    for (const match of canonical) {
      const result = match.confirmedResult;
      const homeMembers = match.fixture.homeRegistration?.members ?? [];
      const awayMembers = match.fixture.awayRegistration?.members ?? [];
      for (const member of [...homeMembers, ...awayMembers]) {
        if (!knownMembersById.has(member.userId)) {
          knownMembersById.set(member.userId, member);
        }
      }
      if (!result) continue;
      for (const userId of [
        ...resultPlayerIds(result, 'home', homeMembers),
        ...resultPlayerIds(result, 'away', awayMembers),
      ]) {
        if (!knownMembersById.has(userId)) missingFrozenIds.add(userId);
      }
    }
    const fetchedFrozenUsers =
      missingFrozenIds.size > 0
        ? await this.usersForIds([...missingFrozenIds])
        : new Map<string, any>();
    const resolveMember = (userId: string) => {
      const existing = knownMembersById.get(userId);
      if (existing) return existing;
      const user = fetchedFrozenUsers.get(userId);
      return {
        userId,
        user: user ?? {
          id: userId,
          fullName: 'Player',
          player: null,
        },
      };
    };

    for (
      const match
      of canonical
    ) {
      const result =
        match.confirmedResult;

      const homeMembers =
        match.fixture
          .homeRegistration
          ?.members ??
        [];

      const awayMembers =
        match.fixture
          .awayRegistration
          ?.members ??
        [];

      if (!result) {
        continue;
      }

      const tournament =
        tournamentMap.get(
          match.tournamentId,
        );

      if (!tournament) {
        continue;
      }

      const homeWon =
        result.homeScore >
        result.awayScore;

      const awayWon =
        result.awayScore >
        result.homeScore;

      const draw =
        result.homeScore ===
        result.awayScore;

      const eventAt =
        result.reviewedAt ??
        result.updatedAt;

      const baseEvent = {
        tournamentId: match.tournamentId,
        mode: tournament.mode as 'SOLO' | 'DUO' | 'TEAM',
        roundName: match.fixture.roundName ?? '',
        eventAt,
        orderTime: matchOrderTime(match),
        sequence: match.fixture?.sequence ?? 0,
        matchId: String(match.id ?? ''),
      } as const;

      // New-format Duo and Team fixtures persist every verified individual game.
      // Credit each player strictly with their own game goals, clean sheet,
      // goal difference AND win/draw/loss outcome so a team tie loss never
      // penalizes a player who won their personal match.
      // Legacy fixtures without individual-game data retain the team-level fallback.
      const homeFrozenIds = resultPlayerIds(result, 'home', homeMembers);
      const awayFrozenIds = resultPlayerIds(result, 'away', awayMembers);
      if (homeFrozenIds.length === 0 || awayFrozenIds.length === 0) {
        continue;
      }
      const homeRoster = homeFrozenIds.map(userId => ({ userId }));
      const awayRoster = awayFrozenIds.map(userId => ({ userId }));

      let homeDuoGoals: ReturnType<typeof duoSideGoals> | null = null;
      let awayDuoGoals: ReturnType<typeof duoSideGoals> | null = null;
      if (
        ['DUO', 'TEAM'].includes(tournament.mode) &&
        tournament.duoAggregateEnabled &&
        result.duoGames != null
      ) {
        try {
          const games = validateDuoAggregate(
            tournament,
            homeRoster,
            awayRoster,
            {
              homeScore: result.homeScore,
              awayScore: result.awayScore,
              duoGames: result.duoGames,
            },
          );
          if (!games) continue;
          homeDuoGoals = duoSideGoals(games, true);
          awayDuoGoals = duoSideGoals(games, false);
        } catch {
          // Fail closed on invalid stored results: do not invent
          // personal performance from unverified team totals.
          continue;
        }
      }

      for (const userId of homeFrozenIds) {
        const personalGoals = homeDuoGoals?.get(userId);
        const goalsFor = personalGoals?.scored ?? result.homeScore;
        const goalsAgainst = personalGoals?.conceded ?? result.awayScore;
        queue(resolveMember(userId), {
          ...baseEvent,
          goalsFor,
          goalsAgainst,
          won: personalGoals ? goalsFor > goalsAgainst : homeWon,
          draw: personalGoals ? goalsFor === goalsAgainst : draw,
        });
      }

      for (const userId of awayFrozenIds) {
        const personalGoals = awayDuoGoals?.get(userId);
        const goalsFor = personalGoals?.scored ?? result.awayScore;
        const goalsAgainst = personalGoals?.conceded ?? result.homeScore;
        queue(resolveMember(userId), {
          ...baseEvent,
          goalsFor,
          goalsAgainst,
          won: personalGoals ? goalsFor > goalsAgainst : awayWon,
          draw: personalGoals ? goalsFor === goalsAgainst : draw,
        });
      }
    }

    const maximumMatches =
      Number(season.maximumMatches) || 40;

    for (const events of eventsByUser.values()) {
      const sortedEvents = [...events].sort(
        (first, second) =>
          first.orderTime - second.orderTime ||
          first.sequence - second.sequence ||
          first.matchId.localeCompare(second.matchId),
      );
      for (const event of sortedEvents.slice(-maximumMatches)) {
        apply(
          event.member,
          event.tournamentId,
          event.goalsFor,
          event.goalsAgainst,
          event.won,
          event.draw,
          event.roundName,
          event.eventAt,
          event.mode,
        );
      }
    }

    for (
      const [
        userId,
        set,
      ] of tournamentSets.entries()
    ) {
      const aggregate =
        aggregates.get(
          userId,
        );

      if (aggregate) {
        aggregate.tournamentsPlayed =
          set.size;

        const modeSets =
          tournamentModeSets.get(
            userId,
          );

        aggregate.soloTournamentsPlayed =
          modeSets?.SOLO.size ?? 0;
        aggregate.duoTournamentsPlayed =
          modeSets?.DUO.size ?? 0;
        aggregate.teamTournamentsPlayed =
          modeSets?.TEAM.size ?? 0;
      }
    }

    const userIds =
      [
        ...aggregates.keys(),
      ];

    if (
      userIds.length ===
      0
    ) {
      return {
        rows: [] as LiveRankingRow[],
        tournaments: tournamentOptions,
      };
    }

    const [
      placements,
      registrations,
      previousBallonAwards,
      fantasySquads,
    ] =
      await Promise.all([
        this.prisma.achievement.findMany({
          where: {
            userId: {
              in:
                userIds,
            },

            tournamentId: {
              in:
                allowedTournamentIds,
            },

            type: {
              in: [
                'TOURNAMENT_CHAMPION',
                'TOURNAMENT_RUNNER_UP',
              ],
            },

            awardedAt: {
              gte:
                season.startAt,
              lte:
                endBoundary,
            },
          },

          select: {
            userId: true,
            type: true,
          },
        }),

        this.prisma.tournamentRegistrationMember.findMany({
          where: {
            userId: {
              in:
                userIds,
            },
          },

          select: {
            userId: true,
            createdAt: true,
          },

          orderBy: {
            createdAt:
              'asc',
          },
        }),

        this.prisma.seasonalAward.findMany({
          where: {
            userId: {
              in:
                userIds,
            },

            type:
              'FC_ARENA_BALLON',

            seasonId: {
              not:
                season.id,
            },
          },

          select: {
            userId: true,
          },
        }),

        this.prisma.fantasySquad?.findMany
          ? this.prisma.fantasySquad.findMany({
              where: {
                lockedAt: {
                  not: null,
                },
                entry: {
                  managerUserId: {
                    in: userIds,
                  },
                  contest: {
                    tournamentId: {
                      in: allowedTournamentIds,
                    },
                    status: {
                      notIn: ['DRAFT', 'CANCELLED'],
                    },
                  },
                },
                round: {
                  status: {
                    in: ['LOCKED', 'FINALIZED'],
                  },
                },
              },
              select: {
                points: true,
                entry: {
                  select: {
                    managerUserId: true,
                  },
                },
                round: {
                  select: {
                    lockedAt: true,
                    lastScoredAt: true,
                    deadlineAt: true,
                  },
                },
              },
            })
          : Promise.resolve([]),
      ]);

    for (const squad of fantasySquads) {
      // Use one canonical round timestamp so a round locked in Season 1 and
      // re-scored in Season 2 is never double-counted across both seasons.
      const canonicalRoundAt = squad.round.lockedAt ?? squad.round.deadlineAt;
      if (
        !(canonicalRoundAt instanceof Date) ||
        canonicalRoundAt < season.startAt ||
        canonicalRoundAt > endBoundary
      ) {
        continue;
      }
      const aggregate = aggregates.get(squad.entry.managerUserId);
      if (!aggregate) continue;
      aggregate.fantasyPoints = Number(
        (aggregate.fantasyPoints + squad.points / 100).toFixed(2),
      );
    }

    for (
      const placement
      of placements
    ) {
      const aggregate =
        aggregates.get(
          placement.userId,
        );

      if (!aggregate) {
        continue;
      }

      if (
        placement.type ===
        'TOURNAMENT_CHAMPION'
      ) {
        aggregate.bigMatchPoints +=
          3;

        aggregate.tournamentTitles +=
          1;
      } else {
        aggregate.bigMatchPoints +=
          1;
      }
    }

    const earliestRegistration =
      new Map<
        string,
        Date
      >();

    for (
      const registration
      of registrations
    ) {
      if (
        !earliestRegistration.has(
          registration.userId,
        )
      ) {
        earliestRegistration.set(
          registration.userId,
          registration.createdAt,
        );
      }
    }

    for (
      const aggregate
      of aggregates.values()
    ) {
      const registeredAt =
        earliestRegistration.get(
          aggregate.userId,
        );

      const matchAt =
        aggregate.firstCompetitiveAt
          ? new Date(
              aggregate.firstCompetitiveAt,
            )
          : null;

      const first =
        registeredAt &&
        matchAt
          ? registeredAt <
            matchAt
            ? registeredAt
            : matchAt
          : registeredAt ??
            matchAt;

      aggregate.firstCompetitiveAt =
        first?.toISOString() ??
        null;
    }

    const weights =
      this.normalizeScoringConfig(
        season.scoringConfig as
          Record<
            string,
            number
          >,
      );

    const rated =
      calculatePerformanceRatings(
        [
          ...aggregates.values(),
        ],
        weights,
      );

    const previousBallonWinners =
      new Set(
        previousBallonAwards.map(
          (award) =>
            award.userId,
        ),
      );

    const tournamentRequirements = tournamentId
      ? { SOLO: 0, DUO: 0, TEAM: 0 }
      : this.normalizeTournamentRequirements(season.tournamentRequirements);
    // One excellent match is a provisional performance, never a contender.
    const qualificationMinimum = tournamentId ? 3 : Math.max(3, season.minimumMatches);

    // A single high-scoring provisional match must not change the rating
    // denominator for players who have actually qualified. Build the
    // official scale from eligible contenders only.
    const qualifiedStats = [...aggregates.values()].filter((stats) =>
      stats.matches >= qualificationMinimum &&
      stats.soloTournamentsPlayed >= tournamentRequirements.SOLO &&
      stats.duoTournamentsPlayed >= tournamentRequirements.DUO &&
      stats.teamTournamentsPlayed >= tournamentRequirements.TEAM,
    );
    const qualifiedRatings = new Map(
      calculatePerformanceRatings(qualifiedStats, weights).map((row) => [row.userId, row]),
    );

    const provisional =
      rated.map(
        (
          row,
          index,
        ) => {
          const identity =
            identities.get(
              row.userId,
            ) ??
            {
              fullName:
                'Player',
              inGameName:
                null,
              playerCode:
                null,
              profileImageUrl:
                null,
            };

          const stats =
            aggregates.get(
              row.userId,
            )!;

          return {
            position:
              index + 1,
            ...identity,
            ...stats,
            rating:
              qualifiedRatings.get(row.userId)?.rating ?? row.rating,
            ratingBreakdown:
              qualifiedRatings.get(row.userId)?.ratingBreakdown ?? row.ratingBreakdown,
            eligible: (() => {
              const reasons: string[] = [];

              if (
                row.matches < qualificationMinimum
              ) {
                reasons.push(
                  `${row.matches}/${qualificationMinimum} matches`,
                );
              }

              if (
                stats.soloTournamentsPlayed <
                tournamentRequirements.SOLO
              ) {
                reasons.push(
                  `${stats.soloTournamentsPlayed}/${tournamentRequirements.SOLO} SOLO tournaments`,
                );
              }

              if (
                stats.duoTournamentsPlayed <
                tournamentRequirements.DUO
              ) {
                reasons.push(
                  `${stats.duoTournamentsPlayed}/${tournamentRequirements.DUO} DUO tournaments`,
                );
              }

              if (
                stats.teamTournamentsPlayed <
                tournamentRequirements.TEAM
              ) {
                reasons.push(
                  `${stats.teamTournamentsPlayed}/${tournamentRequirements.TEAM} TEAM tournaments`,
                );
              }

              return reasons.length === 0;
            })(),
            eligibilityReasons: (() => {
              const reasons: string[] = [];

              if (
                row.matches < qualificationMinimum
              ) {
                reasons.push(
                  `${row.matches}/${qualificationMinimum} matches`,
                );
              }

              if (
                stats.soloTournamentsPlayed <
                tournamentRequirements.SOLO
              ) {
                reasons.push(
                  `${stats.soloTournamentsPlayed}/${tournamentRequirements.SOLO} SOLO tournaments`,
                );
              }

              if (
                stats.duoTournamentsPlayed <
                tournamentRequirements.DUO
              ) {
                reasons.push(
                  `${stats.duoTournamentsPlayed}/${tournamentRequirements.DUO} DUO tournaments`,
                );
              }

              if (
                stats.teamTournamentsPlayed <
                tournamentRequirements.TEAM
              ) {
                reasons.push(
                  `${stats.teamTournamentsPlayed}/${tournamentRequirements.TEAM} TEAM tournaments`,
                );
              }

              return reasons;
            })(),
            previousBallonWinner:
              previousBallonWinners.has(
                row.userId,
              ),
          };
        },
      );

    /*
     * Eligible players are ranked first.
     * Ineligible players remain visible
     * as "Not Yet Eligible" but cannot
     * displace qualified players.
     */
    const sorted =
      provisional.sort(
        (
          first,
          second,
        ) =>
          Number(
            second.eligible,
          ) -
            Number(
              first.eligible,
            ) ||
          second.rating -
            first.rating ||
          second.wins -
            first.wins ||
          second.goalDifference -
            first.goalDifference ||
          second.goalsFor -
            first.goalsFor ||
          first.userId.localeCompare(
            second.userId,
          ),
      );

    return {
      tournaments: tournamentOptions,
      rows:
        sorted.map(
          (
            row,
            index,
          ) => ({
            ...row,
            position: row.eligible ? index + 1 : 0,
            previousPosition:
              null,
            rankChange:
              null,
          }),
        ),
    };
  }

  private async findRisingStar(
    season: any,
    rows: any[],
  ) {
    const windowStart =
      new Date(
        season.startAt.getTime() -
          90 *
            24 *
            60 *
            60 *
            1000,
      );

    return (
      rows.find(
        (row) => {
          if (
            row.previousBallonWinner
          ) {
            return false;
          }

          if (
            !row.firstCompetitiveAt
          ) {
            return false;
          }

          const first =
            new Date(
              row.firstCompetitiveAt,
            );

          return (
            first >=
              windowStart &&
            first <=
              season.endAt
          );
        },
      ) ??
      null
    );
  }

  private async captureDailySnapshot(
    season: any,
    rows: any[],
  ) {
    if (season.status !== 'LIVE') return;

    const now = new Date();
    const day = new Date(now);
    day.setUTCHours(0, 0, 0, 0);

    const latestRows = rows
      .filter((row) => row.eligible)
      .slice(0, season.rankingLimit)
      .map((row) => ({
        userId: row.userId,
        position: row.position,
        rating: row.rating,
      }));

    // A once-per-day insert would freeze the very first live reading.
    // Keep today's snapshot reasonably fresh without writing on every
    // viewer's 10-second poll. Older calendar days are never altered.
    const key = { seasonId: season.id, day };
    const existing = await this.prisma.ballonRankingSnapshot.findUnique({
      where: { seasonId_day: key },
      select: { capturedAt: true },
    });
    if (!existing) {
      // The empty conflict update makes concurrent first reads safe.
      await this.prisma.ballonRankingSnapshot.upsert({
        where: { seasonId_day: key },
        create: {
          ...key,
          rows: latestRows,
        },
        update: {},
      });
      return;
    }

    const refreshBefore = new Date(now.getTime() - 60_000);
    if (existing.capturedAt > refreshBefore) return;

    // Concurrent readers may all see a stale snapshot. The conditional
    // update lets only one reader refresh that UTC day per minute.
    await this.prisma.ballonRankingSnapshot.updateMany({
      where: {
        ...key,
        capturedAt: { lte: refreshBefore },
      },
      data: {
        rows: latestRows,
        capturedAt: now,
      },
    });
  }

  private async previousPositions(
    seasonId: string,
  ) {
    const today =
      new Date();

    today.setUTCHours(
      0,
      0,
      0,
      0,
    );

    const previous =
      await this.prisma.ballonRankingSnapshot.findFirst({
        where: {
          seasonId,

          day: {
            lt:
              today,
          },
        },

        orderBy: {
          day:
            'desc',
        },
      });

    const rows =
      Array.isArray(
        previous?.rows,
      )
        ? previous.rows
        : [];

    const movement =
      new Map<
        string,
        number
      >();

    for (
      const row
      of rows as any[]
    ) {
      if (
        typeof row?.userId ===
          'string' &&
        typeof row?.position ===
          'number'
      ) {
        movement.set(
          row.userId,
          row.position,
        );
      }
    }

    return movement;
  }

  private async usersForIds(
    userIds: string[],
  ) {
    if (
      userIds.length ===
      0
    ) {
      return new Map<
        string,
        any
      >();
    }

    const users =
      await this.prisma.user.findMany({
        where: {
          id: {
            in:
              userIds,
          },
        },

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
      });

    return new Map(
      users.map(
        (user) => [
          user.id,
          user,
        ],
      ),
    );
  }

  private identityFor(
    users: Map<
      string,
      any
    >,
    userId: string,
  ): PlayerIdentity {
    const user =
      users.get(
        userId,
      );

    return {
      fullName:
        user?.fullName ??
        'Player',
      inGameName:
        user?.player
          ?.identity
          ?.inGameName ??
        null,
      playerCode:
        user?.player
          ?.playerCode ??
        null,
      profileImageUrl:
        user?.player
          ?.profileImageUrl ??
        null,
    };
  }

  private statisticsSnapshot(
    row: any,
  ) {
    return {
      matches:
        row.matches,
      wins:
        row.wins,
      draws:
        row.draws,
      losses:
        row.losses,
      goalsFor:
        row.goalsFor,
      goalsAgainst:
        row.goalsAgainst,
      goalDifference:
        row.goalDifference,
      cleanSheets:
        row.cleanSheets,
      tournamentsPlayed:
        row.tournamentsPlayed,
      soloTournamentsPlayed:
        row.soloTournamentsPlayed,
      duoTournamentsPlayed:
        row.duoTournamentsPlayed,
      teamTournamentsPlayed:
        row.teamTournamentsPlayed,
      tournamentTitles:
        row.tournamentTitles,
      longestWinStreak:
        row.longestWinStreak,
      fantasyPoints:
        row.fantasyPoints ?? 0,
      firstCompetitiveAt:
        row.firstCompetitiveAt,
    };
  }

  private async findCurrentSeason() {
    const live =
      await this.prisma.ballonSeason.findFirst({
        where: {
          status:
            'LIVE',
        },

        orderBy: {
          startAt:
            'desc',
        },
      });

    if (live) {
      return live;
    }

    const finalizing =
      await this.prisma.ballonSeason.findFirst({
        where: {
          status:
            'FINALIZING',
        },

        orderBy: {
          endAt:
            'desc',
        },
      });

    if (finalizing) {
      return finalizing;
    }

    return this.prisma.ballonSeason.findFirst({
      where: {
        status: {
          in: [
            'LOCKED',
            'ARCHIVED',
          ],
        },
      },

      orderBy: {
        endAt:
          'desc',
      },
    });
  }

  private async requireSeason(
    seasonId: string,
  ) {
    const season =
      await this.prisma.ballonSeason.findUnique({
        where: {
          id:
            seasonId,
        },
      });

    if (!season) {
      throw this.seasonNotFound();
    }

    return season;
  }

  private async assertActiveUser(
    userId: string,
  ) {
    const user =
      await this.prisma.user.findUnique({
        where: {
          id:
            userId,
        },

        select: {
          status: true,
        },
      });

    if (
      !user ||
      user.status !==
        'ACTIVE'
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'ACTIVE_ACCOUNT_REQUIRED',
          message:
            'An active FC Arena account is required.',
        },
      });
    }
  }

  private async assertSeasonVisible(
    userId: string,
    season: any,
  ) {
    if (
      [
        'LIVE',
        'FINALIZING',
        'LOCKED',
        'ARCHIVED',
      ].includes(
        season.status,
      )
    ) {
      const eligibleTournamentIds = this.jsonStringArray(season.eligibleTournamentIds);
      if (eligibleTournamentIds.length > 0 && typeof this.prisma.tournament?.findMany === 'function') {
        const scoped = await this.prisma.tournament.findMany({
          where: { id: { in: eligibleTournamentIds } },
          select: { id: true, leagueId: true, visibility: true, createdByUserId: true },
        });
        if (scoped.length > 0 && scoped.every((t) => t.visibility === 'PRIVATE')) {
          const auth = this.authorization ?? new AuthorizationService(this.prisma);
          const checks = await Promise.all(
            scoped.map((t) => auth.canAccessTournamentVisibility(userId, t)),
          );
          if (!checks.some(Boolean)) {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'PRIVATE_BALLON_SEASON',
                message: 'This Ballon season is restricted to private tournament participants and organizers.',
              },
            });
          }
        }
      }
      const eligibleLeagueIds = this.jsonStringArray(season.eligibleLeagueIds);
      if (
        eligibleTournamentIds.length === 0 &&
        eligibleLeagueIds.length > 0 &&
        typeof this.prisma.tournament?.findMany === 'function'
      ) {
        const leagueTournaments = await this.prisma.tournament.findMany({
          where: { leagueId: { in: eligibleLeagueIds } },
          select: { id: true, leagueId: true, visibility: true, createdByUserId: true },
        });
        if (
          leagueTournaments.length > 0 &&
          leagueTournaments.every((t) => t.visibility === 'PRIVATE')
        ) {
          const auth = this.authorization ?? new AuthorizationService(this.prisma);
          const checks = await Promise.all(
            leagueTournaments.map((t) => auth.canAccessTournamentVisibility(userId, t)),
          );
          if (!checks.some(Boolean)) {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'PRIVATE_BALLON_SEASON',
                message: 'This Ballon season is restricted to private tournament participants and organizers.',
              },
            });
          }
        }
      }
      return;
    }

    await this.assertCanManageSeason(
      userId,
      season,
    );
  }

  private async assertCanManageSeason(
    userId: string,
    season: any,
  ) {
    await this.assertCanManageScope(
      userId,
      this.jsonStringArray(
        season.eligibleLeagueIds,
      ),
      this.jsonStringArray(
        season.eligibleTournamentIds,
      ),
    );
  }

  private async assertCanManageScope(
    userId: string,
    leagueIds: string[],
    tournamentIds: string[],
  ) {
    const user =
      await this.prisma.user.findUnique({
        where: {
          id:
            userId,
        },

        select: {
          role: true,
        },
      });

    if (!user) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'ADMIN_PERMISSION_REQUIRED',
          message:
            'FC Arena admin permission is required.',
        },
      });
    }

    if (
      user.role ===
      'SUPER_ADMIN'
    ) {
      return;
    }

    const tournamentLeagues =
      tournamentIds.length >
      0
        ? await this.prisma.tournament.findMany({
            where: {
              id: {
                in:
                  tournamentIds,
              },
            },

            select: {
              leagueId:
                true,
            },
          })
        : [];

    const requiredLeagueIds =
      [
        ...new Set([
          ...leagueIds,
          ...tournamentLeagues.map(
            (tournament) =>
              tournament.leagueId,
          ),
        ]),
      ];

    if (
      requiredLeagueIds.length ===
      0
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'GLOBAL_BALLON_ADMIN_REQUIRED',
          message:
            'Only a Super Admin may manage a global Ballon season.',
        },
      });
    }

    const [adminRoles, leagues] = await Promise.all([
      this.prisma.leagueAdmin.findMany({
        where: {
          userId,

          leagueId: {
            in:
              requiredLeagueIds,
          },
        },

        select: {
          leagueId: true,
          role: true,
          permissions: true,
        },
      }),
      typeof this.prisma.league?.findMany === 'function'
        ? this.prisma.league.findMany({
            where: { id: { in: requiredLeagueIds } },
            select: { id: true, creatorUserId: true },
          })
        : Promise.resolve([]),
    ]);

    const administered = new Set<string>();
    for (const league of leagues) {
      if (league.creatorUserId === userId) {
        administered.add(league.id);
      }
    }
    for (const role of adminRoles) {
      const perms = Array.isArray(role.permissions) ? role.permissions : [];
      if (
        role.role === 'OWNER' ||
        perms.includes('MANAGE_SETTINGS') ||
        perms.includes('MANAGE_TOURNAMENTS')
      ) {
        administered.add(role.leagueId);
      }
    }

    const missing =
      requiredLeagueIds.filter(
        (leagueId) =>
          !administered.has(
            leagueId,
          ),
      );

    if (
      missing.length >
      0
    ) {
      throw new ForbiddenException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_SCOPE_ADMIN_REQUIRED',
          message:
            'You must administer every selected League or Tournament scope.',
        },
      });
    }
  }

  private async assertScopeExists(
    leagueIds: string[],
    tournamentIds: string[],
  ) {
    const [
      leagueCount,
      tournaments,
    ] =
      await Promise.all([
        leagueIds.length >
        0
          ? this.prisma.league.count({
              where: {
                id: {
                  in:
                    leagueIds,
                },
              },
            })
          : Promise.resolve(
              0,
            ),

        tournamentIds.length >
        0
          ? this.prisma.tournament.findMany({
              where: {
                id: {
                  in:
                    tournamentIds,
                },
              },

              select: {
                id: true,
                mode: true,
              },
            })
          : Promise.resolve(
              [] as {
                id: string;
                mode: string;
              }[],
            ),
      ]);

    if (
      leagueCount !==
      leagueIds.length
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_LEAGUE_SCOPE_INVALID',
          message:
            'One or more selected Ballon leagues do not exist.',
        },
      });
    }

    if (
      tournaments.length !==
      tournamentIds.length
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_TOURNAMENT_SCOPE_INVALID',
          message:
            'One or more selected Ballon tournaments do not exist.',
        },
      });
    }

  }

  private presentSeason<T extends { status: string; scoringConfig?: unknown }>(season: T): T {
    if (season.status === 'LOCKED' || season.status === 'ARCHIVED') {
      return season;
    }
    return {
      ...season,
      scoringConfig: this.normalizeScoringConfig(
        (season.scoringConfig as Record<string, number> | null | undefined) ?? null,
      ),
    };
  }

  private normalizeScoringConfig(
    input?:
      Record<
        string,
        number
      > | null,
  ): Required<RatingWeights> {
    if (!input || Object.keys(input).length === 0) {
      return { ...DEFAULT_BALLON_RATING_WEIGHTS };
    }

    const matchKeys = [
      'matchPerformance',
      'attack',
      'defence',
      'goalDifference',
      'bigMatches',
      'consistency',
    ] as const;

    const hasFantasy = input.fantasy !== undefined;
    const allowed = hasFantasy
      ? ([...matchKeys, 'fantasy'] as const)
      : matchKeys;

    const merged: RatingWeights = hasFantasy
      ? {
          ...DEFAULT_BALLON_RATING_WEIGHTS,
          ...input,
        }
      : {
          ...DEFAULT_RATING_WEIGHTS,
          ...input,
        };

    for (
      const key
      of allowed
    ) {
      const value =
        merged[key];

      if (
        typeof value !==
          'number' ||
        !Number.isFinite(
          value,
        ) ||
        value < 0 ||
        value > 100
      ) {
        throw new BadRequestException({
          success: false,
          data: null,
          error: {
            code:
              'BALLON_SCORING_CONFIG_INVALID',
            message:
              'Ballon scoring weights must be finite values between 0 and 100.',
          },
        });
      }
    }

    const total =
      allowed.reduce(
        (
          sum,
          key,
        ) =>
          sum +
          (merged[key] ?? 0),
        0,
      );

    if (
      Math.abs(
        total -
          100,
      ) >
      0.001
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_SCORING_TOTAL_INVALID',
          message:
            'Ballon scoring weights must total exactly 100.',
        },
      });
    }

    if (hasFantasy) {
      return merged as Required<RatingWeights>;
    }

    // Legacy 6-metric configurations are scaled to 70% so Arena Fantasy
    // consistently contributes 30% of the Ballon d'Or rating.
    const scaled = {
      matchPerformance: Number((merged.matchPerformance * 0.7).toFixed(2)),
      attack: Number((merged.attack * 0.7).toFixed(2)),
      defence: Number((merged.defence * 0.7).toFixed(2)),
      goalDifference: Number((merged.goalDifference * 0.7).toFixed(2)),
      bigMatches: Number((merged.bigMatches * 0.7).toFixed(2)),
      consistency: Number((merged.consistency * 0.7).toFixed(2)),
      fantasy: 30,
    };
    const keys = ['matchPerformance', 'attack', 'defence', 'goalDifference', 'bigMatches', 'consistency'] as const;
    const sumSix = keys.reduce((acc, k) => acc + scaled[k], 0);
    const diff = Number((70 - sumSix).toFixed(2));
    if (diff !== 0) {
      const largest = keys.reduce((best, k) => (scaled[k] > scaled[best] ? k : best), keys[0]);
      scaled[largest] = Number((scaled[largest] + diff).toFixed(2));
    }
    return scaled;
  }

  private normalizeTournamentRequirements(
    input?:
      Partial<TournamentRequirements> | null,
  ): TournamentRequirements {
    const value = (
      key: keyof TournamentRequirements,
    ) => {
      const raw =
        input &&
        typeof input === 'object'
          ? input[key]
          : undefined;

      if (
        raw === undefined
      ) {
        return 0;
      }

      if (
        typeof raw !== 'number' ||
        !Number.isInteger(raw) ||
        raw < 0 ||
        raw > 50
      ) {
        throw new BadRequestException({
          success: false,
          data: null,
          error: {
            code: 'BALLON_TOURNAMENT_REQUIREMENTS_INVALID',
            message:
              'Ballon tournament requirements must be whole numbers between 0 and 50.',
          },
        });
      }

      return raw;
    };

    return {
      SOLO: value('SOLO'),
      DUO: value('DUO'),
      TEAM: value('TEAM'),
    };
  }

  private assertMatchBounds(
    minimumMatches: number,
    maximumMatches: number,
  ) {
    if (
      minimumMatches < 3 || maximumMatches < minimumMatches
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'BALLON_MATCH_BOUNDS_INVALID',
          message:
            'Ballon requires at least 3 matches; maximum matches must be at least the minimum.',
        },
      });
    }
  }

  private assertValidPeriod(
    startAt: Date,
    endAt: Date,
  ) {
    if (
      Number.isNaN(
        startAt.getTime(),
      ) ||
      Number.isNaN(
        endAt.getTime(),
      ) ||
      endAt <=
        startAt
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code:
            'BALLON_PERIOD_INVALID',
          message:
            'Ballon season end date must be after its start date.',
        },
      });
    }
  }

  private jsonStringArray(
    value: unknown,
  ) {
    return Array.isArray(
      value,
    )
      ? value.filter(
          (
            item,
          ): item is string =>
            typeof item ===
            'string',
        )
      : [];
  }

  private uniqueIds(
    value?: string[],
  ) {
    return [
      ...new Set(
        value ??
          [],
      ),
    ];
  }

  private invalidTransition(
    current: string,
    next: string,
  ) {
    return new ConflictException({
      success: false,
      data: null,
      error: {
        code:
          'BALLON_SEASON_TRANSITION_INVALID',
        message:
          `Cannot move Ballon season from ${current} to ${next}.`,
      },
    });
  }

  private seasonNotFound() {
    return new NotFoundException({
      success: false,
      data: null,
      error: {
        code:
          'BALLON_SEASON_NOT_FOUND',
        message:
          'FC Arena Ballon season could not be found.',
      },
    });
  }
}
