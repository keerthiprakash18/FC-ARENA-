import {
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { rankGoldenBootRace } from '../achievements/award-scoring.js';
import { InFlightReads } from '../security/in-flight-reads.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import { chronologicalLeagueForm } from './league-recent-form.js';
import {
  compactPrestige,
  computePlayerPrestigeBatch,
  type CompactPrestige,
} from '../experience/prestige-policy.js';

interface PlayerRankingRow {
  userId: string;
  fullName: string;
  playerCode: string | null;
  inGameName: string | null;
  profileImageUrl?: string | null;
  matches: number;
  wins: number;
  draws: number;
  losses: number;
  goalsFor: number;
  goalsAgainst: number;
  goalDifference: number;
  winRate: number;
  performancePoints: number;
  form: string;
}

interface LeaguePlayerRankingRow
  extends PlayerRankingRow {
  profileImageUrl: string | null;
  tournamentsPlayed: number;
  entries: Array<{ registrationId: string; tournamentId: string; tournamentName: string; entryName: string }>;
}

@Injectable()
export class RankingsService {
  private readonly reads = new InFlightReads();
  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  async getTournamentRankings(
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
          name: true,
          code: true,
          mode: true,
          duoAggregateEnabled: true,
          format: true,
          status: true,
        },
      });

    if (!tournament) {
      throw this.tournamentNotFound();
    }

    await this.assertLeagueMember(
      userId,
      tournament.leagueId,
    );

    const statistics =
      await this.prisma.playerTournamentStatistic.findMany({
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
      });

    const playerRows:
      PlayerRankingRow[] =
      statistics.filter(statistic => statistic.matches > 0).map(
        (statistic) =>
          this.mapPlayer(
            statistic,
          ),
      );

    const bestPlayers =
      [...playerRows]
        .sort(
          (a, b) =>
            b.performancePoints -
              a.performancePoints ||
            b.wins - a.wins ||
            b.winRate -
              a.winRate ||
            b.goalDifference -
              a.goalDifference ||
            b.goalsFor -
              a.goalsFor ||
            a.fullName.localeCompare(
              b.fullName,
            ) || a.userId.localeCompare(b.userId),
        );

    const mostWins =
      [...playerRows]
        .sort(
          (a, b) =>
            b.wins -
              a.wins ||
            b.winRate -
              a.winRate ||
            b.goalDifference -
              a.goalDifference ||
            a.fullName.localeCompare(
              b.fullName,
            ) || a.userId.localeCompare(b.userId),
        );

    const highestWinRate =
      playerRows
        .filter(
          (row) =>
            row.matches > 0,
        )
        .sort(
          (a, b) =>
            b.winRate -
              a.winRate ||
            b.matches -
              a.matches ||
            b.wins -
              a.wins ||
            a.fullName.localeCompare(
              b.fullName,
            ) || a.userId.localeCompare(b.userId),
        );

    const bestGoalDifference =
      [...playerRows]
        .sort(
          (a, b) =>
            b.goalDifference -
              a.goalDifference ||
            b.goalsFor -
              a.goalsFor ||
            b.wins -
              a.wins ||
            a.fullName.localeCompare(
              b.fullName,
            ) || a.userId.localeCompare(b.userId),
        );

    const topGoals =
      tournament.mode === 'SOLO' || tournament.duoAggregateEnabled
        ? {
            available: true,

            reason: null,

            entries: rankGoldenBootRace(playerRows),
          }
        : {
            available: false,

            reason:
              'Individual scorers are not available from team-level match scores. Match-event goal data is required.',

            entries:
              [] as Array<PlayerRankingRow & { position: number }>,
          };

    const standings =
      await this.prisma.tournamentStanding.findMany({
        where: {
          tournamentId,
        },

        include: {
          registration: {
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
        },

        orderBy: [
          {
            points: 'desc',
          },
          {
            goalDifference:
              'desc',
          },
          {
            goalsFor: 'desc',
          },
          {
            wins: 'desc',
          },
        ],
      });

    const bestTeams =
      tournament.mode ===
      'TEAM'
        ? {
            available: true,

            reason: null,

            entries:
              standings
                .map(
                  (
                    standing,
                    index,
                  ) => ({
                    position:
                      index + 1,

                    registrationId:
                      standing.registrationId,

                    logoUrl: standing.registration.entryLogoUrl ?? null,

                    entryName:
                      standing.registration
                        .entryName ??
                      standing.registration
                        .members
                        .map(
                          (member) =>
                            member.user
                              .player
                              ?.identity
                              ?.inGameName ??
                            member.user
                              .fullName,
                        )
                        .join(' + '),

                    played:
                      standing.played,

                    wins:
                      standing.wins,

                    draws:
                      standing.draws,

                    losses:
                      standing.losses,

                    goalsFor:
                      standing.goalsFor,

                    goalsAgainst:
                      standing.goalsAgainst,

                    goalDifference:
                      standing.goalDifference,

                    points:
                      standing.points,

                    form:
                      standing.form,
                  }),
                ),
          }
        : {
            available: false,

            reason:
              'Best Teams is available for TEAM tournaments.',

            entries: [],
          };

    const myBestPlayerPosition =
      bestPlayers.findIndex(
        (row) =>
          row.userId ===
          userId,
      );

    return {
      success: true,

      data: {
        tournament,

        myPosition:
          myBestPlayerPosition >=
          0
            ? myBestPlayerPosition +
              1
            : null,

        categories: {
          bestPlayers:
            this.withPositions(
              bestPlayers,
            ),

          mostWins:
            this.withPositions(
              mostWins,
            ),

          highestWinRate:
            this.withPositions(
              highestWinRate,
            ),

          bestGoalDifference:
            this.withPositions(
              bestGoalDifference,
            ),

          topGoals: {
            ...topGoals,

            entries: topGoals.entries,
          },

          topAssists: {
            available: false,

            reason:
              'Assists are not captured by the current verified result data. Match Events must be implemented before an assists leaderboard is valid.',

            entries: [],
          },

          bestTeams,
        },
      },

      error: null,
    };
  }

  async getLeagueRankings(
    userId: string,
    leagueId: string,
    mode?: string,
  ) {
    await this.assertLeagueMember(userId, leagueId);
    const scope = mode?.toUpperCase() ?? '';
    const cacheKey = `league-rankings:v1:${leagueId}:${scope}`;
    const response = this.cache
      ? await this.cache.getOrSetJson(cacheKey, 30, () =>
          this.reads.run(`league:${leagueId}:${scope}`, () => this.buildLeagueRankings(userId, leagueId, mode)),
        )
      : await this.reads.run(`league:${leagueId}:${scope}`, () => this.buildLeagueRankings(userId, leagueId, mode));
    return { ...response, data: { ...response.data,
      myPosition: response.data.rankings.find(row => row.userId === userId)?.position ?? null,
    } };
  }

  private async buildLeagueRankings(userId: string, leagueId: string, mode?: string) {

    const allowedModes =
      new Set([
        'SOLO',
        'DUO',
        'TEAM',
      ]);

    const competitionMode =
      mode &&
      allowedModes.has(
        mode.toUpperCase(),
      )
        ? mode.toUpperCase() as
            | 'SOLO'
            | 'DUO'
            | 'TEAM'
        : null;

    const tournamentFilter = {
      leagueId,

      status: {
        not:
          'CANCELLED' as const,
      },

      ...(competitionMode
        ? {
            mode:
              competitionMode,
          }
        : {}),
    };

    const [
      league,
      statistics,
      tournamentCount,
      verifiedMatches,
      registrations,
      formFixtures,
    ] =
      await Promise.all([
        this.prisma.league.findUnique({
          where: {
            id: leagueId,
          },

          select: {
            id: true,
            name: true,
            code: true,
            logoUrl: true,
            region: true,

            members: {
              select: {
                userId: true,
              },
            },
          },
        }),

        this.prisma.playerTournamentStatistic.findMany({
          where: {
            tournament: {
              ...tournamentFilter,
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

          orderBy: [
            {
              updatedAt:
                'asc',
            },
          ],
        }),

        this.prisma.tournament.count({
          where: {
            ...tournamentFilter,
          },
        }),

        this.prisma.match.count({
          where: {
            tournament: {
              ...tournamentFilter,
            },

            confirmedResultSubmissionId: {
              not: null,
            },
          },
        }),
        this.prisma.tournamentRegistrationMember.findMany({
          where: { tournament: tournamentFilter, registration: { status: 'APPROVED' } },
          select: { userId: true, registrationId: true, registration: { select: {
            entryName: true, tournamentId: true, tournament: { select: { name: true } },
          } } },
        }),
        this.prisma.fixture.findMany({
          where: { tournament: tournamentFilter, status: 'COMPLETED', match: {
            status: 'COMPLETED', confirmedResult: { is: { status: 'CONFIRMED' } },
          } },
          select: { id:true,tournamentId:true,groupId:true,phase:true,sequence:true,matchday:true,roundNumber:true,
            homeRegistrationId:true,awayRegistrationId:true,status:true,
            tournament:{select:{competitionFormat:true,legType:true,duoAggregateEnabled:true}},
            homeRegistration:{select:{members:{select:{userId:true}}}},
            awayRegistration:{select:{members:{select:{userId:true}}}},
            match:{select:{status:true,confirmedResultSubmissionId:true,confirmedResult:{select:{
              id:true,status:true,homeScore:true,awayScore:true,reviewedAt:true,createdAt:true,duoGames:true,
              statEvents:{where:{type:'APPLY'},select:{payload:true}},
            }}}},
          },
        }),
      ]);

    if (!league) {
      throw new NotFoundException({
        success: false,
        data: null,

        error: {
          code:
            'LEAGUE_NOT_FOUND',

          message:
            'League could not be found.',
        },
      });
    }

    const currentMemberIds =
      new Set(
        league.members.map(
          (
            member,
          ) =>
            member.userId,
        ),
      );

    const aggregate =
      new Map<
        string,
        LeaguePlayerRankingRow
      >();

    const playedEntries = new Set(statistics.filter(row => row.matches > 0).map(row => `${row.userId}:${row.tournamentId}`));
    const entriesByPlayer = new Map<string, LeaguePlayerRankingRow['entries']>();
    for (const member of registrations) {
      const entry = member.registration;
      if (!entry.entryName || !playedEntries.has(`${member.userId}:${entry.tournamentId}`)) continue;
      const labels = entriesByPlayer.get(member.userId) ?? [];
      labels.push({ registrationId: member.registrationId, tournamentId: entry.tournamentId, tournamentName: entry.tournament.name, entryName: entry.entryName });
      entriesByPlayer.set(member.userId, labels);
    }

    let lastUpdatedAt:
      Date | null =
      null;

    for (
      const statistic
      of statistics
    ) {
      if (
        !currentMemberIds.has(
          statistic.userId,
        )
      ) {
        continue;
      }

      if (
        !lastUpdatedAt ||
        statistic.updatedAt >
          lastUpdatedAt
      ) {
        lastUpdatedAt =
          statistic.updatedAt;
      }

      const mapped =
        this.mapPlayer(
          statistic,
        );

      const tournamentsPlayed =
        statistic.matches >
        0
          ? 1
          : 0;

      const existing =
        aggregate.get(
          mapped.userId,
        );

      if (!existing) {
        aggregate.set(
          mapped.userId,
          {
            ...mapped,

            profileImageUrl:
              statistic.user
                .player
                ?.profileImageUrl ??
              null,

            tournamentsPlayed,
            entries: entriesByPlayer.get(mapped.userId) ?? [],
          },
        );

        continue;
      }

      existing.matches +=
        mapped.matches;

      existing.wins +=
        mapped.wins;

      existing.draws +=
        mapped.draws;

      existing.losses +=
        mapped.losses;

      existing.goalsFor +=
        mapped.goalsFor;

      existing.goalsAgainst +=
        mapped.goalsAgainst;

      existing.goalDifference =
        existing.goalsFor -
        existing.goalsAgainst;

      existing.performancePoints =
        existing.wins * 3 +
        existing.draws;

      existing.winRate =
        existing.matches > 0
          ? Number(
              (
                (existing.wins /
                  existing.matches) *
                100
              ).toFixed(1),
            )
          : 0;

      existing.tournamentsPlayed +=
        tournamentsPlayed;

      existing.form =
        `${existing.form}${mapped.form}`
          .slice(
            -5,
          );
    }

    const forms = chronologicalLeagueForm(formFixtures, currentMemberIds);
    for (const row of aggregate.values()) row.form = forms.get(row.userId) ?? '';
    const rows =
      [...aggregate.values()].filter(row => row.matches > 0);

    rows.sort(
      (a, b) =>
        b.performancePoints -
          a.performancePoints ||
        b.wins -
          a.wins ||
        b.winRate -
          a.winRate ||
        b.goalDifference -
          a.goalDifference ||
        b.goalsFor -
          a.goalsFor ||
        a.fullName.localeCompare(
          b.fullName,
        ) ||
        a.userId.localeCompare(b.userId),
    );

    const rankedRows =
      this.withPositions(rows);

    const day = new Date();
    day.setUTCHours(0, 0, 0, 0);
    const scope = competitionMode ?? 'ALL';
    // First observed table each UTC day is immutable; never invent earlier history.
    const observedToday = await this.prisma.rankingSnapshot.findUnique({
      where: { leagueId_scope_day: { leagueId, scope, day } }, select: { id: true },
    });
    if (!observedToday) await this.prisma.rankingSnapshot.upsert({
      where: { leagueId_scope_day: { leagueId, scope, day } },
      create: { leagueId, scope, day, positions: Object.fromEntries(rankedRows.map(row => [row.userId, row.position])) },
      update: {},
    });
    const previous = await this.prisma.rankingSnapshot.findFirst({where:{leagueId,scope,day:{lt:day}},orderBy:{day:'desc'}});
    const previousPositions = (previous?.positions ?? {}) as Record<string,number>;
    const prestigeMap = new Map<string, CompactPrestige | null>();
    if (rankedRows.length > 0) {
      try {
        const batch = await computePlayerPrestigeBatch(
          this.prisma,
          rankedRows.map((row) => row.userId),
        );
        for (const [id, prestige] of batch) {
          prestigeMap.set(id, compactPrestige(prestige));
        }
      } catch {
        prestigeMap.clear();
      }
    }
    const rankingsWithMovement = rankedRows.map(row => ({
      ...row,
      previousPosition: previousPositions[row.userId] ?? null,
      rankChange: typeof previousPositions[row.userId] === 'number' ? previousPositions[row.userId] - row.position : null,
      prestige: prestigeMap.get(row.userId) ?? null,
    }));

    const myPosition =
      rankedRows.find(
        (
          row,
        ) =>
          row.userId ===
          userId,
      )
        ?.position ??
      null;

    return {
      success: true,

      data: {
        league: {
          id:
            league.id,

          name:
            league.name,

          code:
            league.code,

          logoUrl:
            league.logoUrl,

          region:
            league.region,
        },

        filter: {
          mode:
            competitionMode,
        },

        summary: {
          members:
            league.members.length,

          rankedPlayers:
            rows.length,

          tournaments:
            tournamentCount,

          verifiedMatches,
          comparisonCapturedAt: previous?.capturedAt.toISOString() ?? null,

          lastUpdatedAt:
            lastUpdatedAt
              ?.toISOString() ??
            null,
        },

        myPosition,

        rankings:
          rankingsWithMovement,
      },

      error: null,
    };
  }


  /**
   * A private, read-only rank history endpoint.
   * Never return the snapshot's full positions JSON (other members' private IDs).
   * Missing snapshot ranks stay null; previous history is never fabricated.
   */
  async getMyLeagueRankHistory(
    userId: string,
    leagueId: string,
    mode?: string,
  ) {
    await this.assertLeagueMember(userId, leagueId);
    const normalized = mode?.trim().toUpperCase();
    const scope = normalized && ['SOLO', 'DUO', 'TEAM'].includes(normalized)
      ? normalized
      : 'ALL';
    const since = new Date(Date.now() - 89 * 24 * 60 * 60_000);
    since.setUTCHours(0, 0, 0, 0);

    const snapshots = await this.prisma.rankingSnapshot.findMany({
      where: { leagueId, scope, day: { gte: since } },
      orderBy: { day: 'asc' },
      take: 90,
      select: { day: true, capturedAt: true, positions: true },
    });

    const history = snapshots.map(snapshot => {
      const positions = snapshot.positions;
      const raw = positions && typeof positions === 'object' && !Array.isArray(positions)
        ? (positions as Record<string, unknown>)[userId]
        : null;
      return {
        day: snapshot.day.toISOString().slice(0, 10),
        capturedAt: snapshot.capturedAt.toISOString(),
        position: typeof raw === 'number' && Number.isInteger(raw) && raw > 0 ? raw : null,
      };
    });

    return {
      success: true,
      data: {
        leagueId,
        scope,
        history,
        source: 'OBSERVED_DAILY_SNAPSHOTS',
        note: 'Only observed daily rankings are shown. Missing days and unranked entries are not interpolated.',
      },
      error: null,
    };
  }

  private mapPlayer(
    statistic: any,
  ): PlayerRankingRow {
    const matches =
      statistic.matches;

    const wins =
      statistic.wins;

    return {
      userId:
        statistic.user.id,

      fullName:
        statistic.user
          .fullName,

      playerCode:
        statistic.user.player
          ?.playerCode ??
        null,

      inGameName:
        statistic.user.player
          ?.identity
          ?.inGameName ??
        null,

      profileImageUrl:
        statistic.user.player
          ?.profileImageUrl ??
        null,

      matches,

      wins,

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

      winRate:
        matches > 0
          ? Number(
              (
                (wins /
                  matches) *
                100
              ).toFixed(1),
            )
          : 0,

      performancePoints:
        statistic.wins * 3 +
        statistic.draws,

      form:
        statistic.form,
    };
  }

  private withPositions<
    T extends object,
  >(rows: T[]) {
    return rows.map(
      (row, index) => ({
        position:
          index + 1,

        ...row,
      }),
    );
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
