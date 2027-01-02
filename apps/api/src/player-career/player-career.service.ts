import { duoSideGoals, parseDuoGames } from '../results/duo-aggregate.js';
import { resultPlayerIds } from '../results/result-roster.js';
import { normalizeWhatsAppNumber as normalizeAccountPhoneNumber } from '../auth/whatsapp-number.js';
import { deduplicateFixtureRecords } from '../tournaments/fixture-deduplication.js';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { UpdateProfileDto } from './dto/update-profile.dto.js';
import { isOpposingFixtureMember, normalizeWhatsAppNumber, whatsappContactUrl } from './whatsapp-contact.js';

@Injectable()
export class PlayerCareerService {
  constructor(
    private readonly prisma: PrismaService,
  ) {}

  async updateMyProfile(
    userId: string,
    dto: UpdateProfileDto,
  ) {
    const suppliedFields = [
      'fullName',
      'phoneNumber',
      'whatsappNumber',
      'whatsappShareEnabled',
      'inGameName',
      'gameUid',
    ].filter((field) =>
      Object.prototype.hasOwnProperty.call(dto, field),
    );

    if (suppliedFields.length === 0) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'PROFILE_UPDATE_EMPTY',
          message: 'At least one profile field is required.',
        },
      });
    }

    const fullName = this.normalizeRequired(
      dto.fullName,
      'Full name',
      2,
      120,
    );
    const rawPhoneNumber = this.normalizeNullable(
      dto.phoneNumber,
      'Phone number',
      30,
    );
    const phoneNumber =
      rawPhoneNumber === undefined || rawPhoneNumber === null
        ? rawPhoneNumber
        : normalizeAccountPhoneNumber(rawPhoneNumber);
    const whatsappNumber = normalizeWhatsAppNumber(dto.whatsappNumber);
    const whatsappShareEnabled = dto.whatsappShareEnabled;
    const inGameName = this.normalizeRequired(
      dto.inGameName,
      'In-game name',
      2,
      80,
    );
    const gameUid = this.normalizeNullable(
      dto.gameUid,
      'Game UID',
      100,
    );
    const identityUpdateRequested =
      inGameName !== undefined || gameUid !== undefined;

    try {
      const profile = await this.prisma.$transaction(async (tx) => {
        const current = await tx.user.findUnique({
          where: { id: userId },
          select: {
            id: true,
            fullName: true,
            email: true,
            phoneNumber: true,
            createdAt: true,
            player: {
              select: {
                id: true,
                playerCode: true,
                profileImageUrl: true,
                whatsappNumber: true,
                whatsappShareEnabled: true,
                identity: {
                  select: {
                    inGameName: true,
                    gameUid: true,
                    isVerified: true,
                    lockedAt: true,
                  },
                },
              },
            },
          },
        });

        if (!current) {
          throw new NotFoundException({
            success: false,
            data: null,
            error: {
              code: 'PLAYER_NOT_FOUND',
              message: 'Player could not be found.',
            },
          });
        }

        const userData: {
          fullName?: string;
          phoneNumber?: string | null;
        } = {};

        if (fullName !== undefined) {
          userData.fullName = fullName;
        }

        if (phoneNumber !== undefined) {
          userData.phoneNumber = phoneNumber;
        }

        if (Object.keys(userData).length > 0) {
          await tx.user.update({
            where: { id: userId },
            data: userData,
          });
        }

        // A login/recovery phone number must never become a public contact automatically.
        // A player must save their own WhatsApp number and explicitly enable sharing.
        const nextWhatsappNumber = whatsappNumber === undefined
          ? (current.player?.whatsappNumber ?? null) : whatsappNumber;
        if (whatsappShareEnabled === true && !nextWhatsappNumber) {
          throw new BadRequestException('Add a WhatsApp contact number before enabling opponent sharing.');
        }
        const nextWhatsAppVisibility = Boolean(nextWhatsappNumber)
          && (whatsappShareEnabled ?? current.player?.whatsappShareEnabled ?? false);
        if ((whatsappNumber !== undefined || whatsappShareEnabled !== undefined) && !current.player) {
          throw new BadRequestException('Create a player identity before adding WhatsApp contact.');
        }
        if (current.player && (whatsappNumber !== undefined || whatsappShareEnabled !== undefined)) {
          await tx.player.update({
            where: { id: current.player.id },
            data: { whatsappNumber: nextWhatsappNumber, whatsappShareEnabled: nextWhatsAppVisibility },
          });
        }

        let identity = current.player?.identity ?? null;

        if (identityUpdateRequested) {
          if (!current.player || !identity) {
            throw new BadRequestException({
              success: false,
              data: null,
              error: {
                code: 'PLAYER_IDENTITY_NOT_FOUND',
                message: 'Player identity could not be found.',
              },
            });
          }

          if (identity.isVerified || identity.lockedAt) {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'PLAYER_IDENTITY_LOCKED',
                message:
                  'Verified player identity fields are locked and cannot be changed.',
              },
            });
          }

          const identityData: {
            inGameName?: string;
            inGameNameNormalized?: string;
            gameUid?: string | null;
          } = {};

          if (inGameName !== undefined) {
            identityData.inGameName = inGameName;
            identityData.inGameNameNormalized = inGameName.toLowerCase();
          }

          if (gameUid !== undefined) {
            identityData.gameUid = gameUid;
          }

          const updatedIdentity = await tx.playerIdentity.updateMany({
            where: {
              playerId: current.player.id,
              isVerified: false,
              lockedAt: null,
            },
            data: identityData,
          });

          if (updatedIdentity.count !== 1) {
            throw new ForbiddenException({
              success: false,
              data: null,
              error: {
                code: 'PLAYER_IDENTITY_LOCKED',
                message:
                  'Verified player identity fields are locked and cannot be changed.',
              },
            });
          }

          identity = {
            ...identity,
            ...(inGameName !== undefined
              ? { inGameName }
              : {}),
            ...(gameUid !== undefined ? { gameUid } : {}),
          };
        }

        return {
          id: current.id,
          fullName: fullName ?? current.fullName,
          email: current.email,
          phoneNumber:
            phoneNumber !== undefined
              ? phoneNumber
              : current.phoneNumber,
          joinedAt: current.createdAt,
          playerCode: current.player?.playerCode ?? null,
          profileImageUrl: current.player?.profileImageUrl ?? null,
          whatsappNumber: nextWhatsappNumber,
          whatsappShareEnabled: nextWhatsAppVisibility,
          identity,
        };
      });

      return {
        success: true,
        data: {
          message: 'Profile updated successfully.',
          profile,
        },
        error: null,
      };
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
            code: 'PROFILE_VALUE_TAKEN',
            message:
              'One of the supplied phone, in-game name or game UID values is already in use.',
          },
        });
      }

      throw error;
    }
  }

  async getOpponentWhatsApp(viewerUserId: string, targetUserId: string, fixtureId: string) {
    // Whitelisted, auth-gated read; no contact values are returned in fixture
    // lists, team sheets or public player search.
    const fixture = await this.prisma.fixture.findUnique({
      where: { id: fixtureId },
      select: {
        tournament: { select: { leagueId: true } },
        homeRegistration: { select: { members: { select: { userId: true } } } },
        awayRegistration: { select: { members: { select: { userId: true } } } },
      },
    });
    if (!fixture) throw new NotFoundException('Fixture not found.');
    const home = fixture.homeRegistration?.members.map(member => member.userId) ?? [];
    const away = fixture.awayRegistration?.members.map(member => member.userId) ?? [];
    if (!isOpposingFixtureMember(viewerUserId, targetUserId, home, away)) {
      throw new ForbiddenException('WhatsApp contact is available only to an actual opponent in this fixture.');
    }

    // Leaving or being removed from the league revokes future access, even
    // when an old fixture still contains the original registration.
    const activeLeagueMembers = await this.prisma.leagueMember.findMany({
      where: {
        leagueId: fixture.tournament.leagueId,
        userId: { in: [viewerUserId, targetUserId] },
      },
      select: { userId: true },
    });
    if (new Set(activeLeagueMembers.map(member => member.userId)).size !== 2) {
      throw new ForbiddenException('Both players must currently belong to the fixture league.');
    }

    const [viewer, opponent] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: viewerUserId }, select: { status: true } }),
      this.prisma.user.findUnique({
        where: { id: targetUserId },
        select: { status: true, player: { select: { whatsappNumber: true, whatsappShareEnabled: true } } },
      }),
    ]);
    if (viewer?.status !== 'ACTIVE') throw new ForbiddenException('An active account is required.');
    const number = opponent?.status === 'ACTIVE' && opponent.player?.whatsappShareEnabled
      ? opponent.player.whatsappNumber : null;
    return {
      success: true,
      data: { available: Boolean(number), url: number ? whatsappContactUrl(number) : null },
      error: null,
    };
  }

  /**
   * A genuine dated season recap: only official Ballon seasons, authorized
   * player career history and confirmed results. No guessed season totals.
   * Tournament/league eligibility matches the season's stored scope.
   */
  async getMySeasonRecaps(userId: string) {
    const [careerResponse, seasons] = await Promise.all([
      this.getMyCareer(userId, false, undefined, 5001),
      this.prisma.ballonSeason.findMany({
        where: { status: { not: 'DRAFT' } },
        select: { id: true, name: true, startAt: true, endAt: true,
          status: true, eligibleLeagueIds: true, eligibleTournamentIds: true },
        orderBy: { startAt: 'desc' },
        take: 20,
      }),
    ]);
    const career = careerResponse.data;
    const matchHistory = career.matchHistory;
    if (matchHistory.length > 5000) {
      throw new ConflictException('Season recap requires a longer verified match history. Please contact the organizer; partial statistics will not be shown as complete.');
    }
    const ids = (value: unknown): string[] => Array.isArray(value) ?
      value.filter((item): item is string => typeof item === 'string') : [];
    const official = await this.prisma.ballonFinalRanking.findMany({
      where: { userId, seasonId: { in: seasons
        .filter(s => ['LOCKED', 'ARCHIVED'].includes(s.status)).map(s => s.id) } },
      select: { seasonId: true, rank: true },
    });
    const finalRanks = new Map(official.map(r => [r.seasonId, r.rank]));
    const recaps = seasons.map(season => {
      const start = season.startAt.getTime(), end = season.endAt.getTime();
      const eligibleTournaments = new Set(ids(season.eligibleTournamentIds));
      const eligibleLeagues = new Set(ids(season.eligibleLeagueIds));
      const verified = matchHistory.filter(match => {
        const when = new Date(match.confirmedAt).getTime();
        if (!(when >= start && when <= end)) return false;
        if (!eligibleTournaments.size && !eligibleLeagues.size) return true;
        return eligibleTournaments.has(match.tournament.id) ||
          eligibleLeagues.has(match.tournament.league.id);
      });
      const wins = verified.filter(m => m.outcome === 'W').length;
      const draws = verified.filter(m => m.outcome === 'D').length;
      const losses = verified.filter(m => m.outcome === 'L').length;
      const teamGoalsFor = verified.reduce((sum,m) => sum + m.teamGoalsFor, 0);
      const teamGoalsAgainst = verified.reduce((sum,m) => sum + m.teamGoalsAgainst, 0);
      return {
        id: season.id, name: season.name, status: season.status,
        startAt: season.startAt, endAt: season.endAt,
        matches: verified.length, wins, draws, losses, teamGoalsFor, teamGoalsAgainst,
        winRate: verified.length ? Math.round(wins * 1000 / verified.length) / 10 : 0,
        officialRank: finalRanks.get(season.id) ?? null,
        // Team goals are deliberately not represented as individual scorer awards.
        statsBasis: 'CONFIRMED_RESULTS', goalBasis: 'TEAM_SIDE_GOALS',
        results: verified.slice(0, 10).map(m => ({
          id: m.id, confirmedAt: m.confirmedAt, outcome: m.outcome,
          tournamentName: m.tournament.name,
        })),
      };
    });
    return { success: true, data: { recaps }, error: null };
  }

  async getMyCareer(
    userId: string,
    dashboard = false,
    leagueId?: string,
    historyLimit = 100,
  ) {
    const user =
      await this.prisma.user.findUnique({
        where: {
          id: userId,
        },

        select: {
          id: true,
          fullName: true,
          email: true,
          phoneNumber: true,
          createdAt: true,

          player: {
            select: {
              playerCode: true,
              profileImageUrl: true,
              whatsappNumber: true,
              whatsappShareEnabled: true,

              identity: {
                  select: {
                    inGameName: true,
                    gameUid: true,
                    isVerified: true,
                    verifiedAt: true,
                    lockedAt: true,
                  },
              },
            },
          },

          leagueMemberships: {
            include: {
              league: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                  logoUrl: true,
                  region: true,
                },
              },
            },

            orderBy: {
              joinedAt: 'asc',
            },
          },
        },
      });

    if (!user) {
      throw new NotFoundException({
        success: false,
        data: null,

        error: {
          code:
            'PLAYER_NOT_FOUND',

          message:
            'Player could not be found.',
        },
      });
    }

    const allStatistics =
      await this.prisma.playerTournamentStatistic.findMany({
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
              status: true,
              startAt: true,
              completedAt: true,

              league: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
            },
          },
        },

        orderBy: {
          updatedAt: 'desc',
        },
      });

    const allTournamentEntries =
      await this.prisma.tournamentRegistrationMember.findMany({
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
              status: true,
              startAt: true,
              completedAt: true,

              league: {
                select: {
                  id: true,
                  name: true,
                  code: true,
                },
              },
            },
          },

          registration: {
            select: {
              id: true,
              entryName: true,
              status: true,
              createdAt: true,
            },
          },
        },

        orderBy: {
          createdAt: 'desc',
        },
      });

    const leagues = new Map<string, { id: string; name: string; isMember: boolean }>();
    for (const membership of user.leagueMemberships) leagues.set(membership.league.id, { id: membership.league.id, name: membership.league.name, isMember: true });
    for (const entry of [...allStatistics, ...allTournamentEntries]) {
      const league = entry.tournament.league;
      if (!leagues.has(league.id)) leagues.set(league.id, { id: league.id, name: league.name, isMember: false });
    }
    if (leagueId && !leagues.has(leagueId)) throw new ForbiddenException({ success: false, data: null,
      error: { code: 'CAREER_LEAGUE_NOT_AVAILABLE', message: 'This League is not part of your player career.' } });
    const statistics = leagueId ? allStatistics.filter(row => row.tournament.league.id === leagueId) : allStatistics;
    const tournamentEntries = leagueId ? allTournamentEntries.filter(row => row.tournament.league.id === leagueId) : allTournamentEntries;

    const matches =
      await this.prisma.match.findMany({
        where: {
          status: 'COMPLETED',
          confirmedResultSubmissionId: {
            not: null,
          },
          confirmedResult: {
            is: {
              status: 'CONFIRMED',
            },
          },
          ...(leagueId ? { tournament: { leagueId } } : {}),

          OR: [
            { confirmedResult: { is: { statEvents: { some: {
              type: 'APPLY', OR: [
                { payload: { path: ['home', 'userIds'], array_contains: [userId] } },
                { payload: { path: ['away', 'userIds'], array_contains: [userId] } },
              ],
            } } } } },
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

        include: {
          tournament: {
            select: {
              id: true,
              name: true,
              code: true,
              mode: true,
              format: true,
              competitionFormat: true,
              legType: true,
              duoAggregateEnabled: true,

              league: {
                select: {
                  id: true,
                  name: true,
                },
              },
            },
          },

          confirmedResult: {
            select: {
              id: true,
              homeScore: true,
              awayScore: true,
              duoGames: true,
              source: true,
              reviewedAt: true,
              updatedAt: true,
              statEvents: { where: { type: 'APPLY' }, select: { payload: true } },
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
          },
        },

        orderBy: {
          updatedAt: 'desc',
        },

        take: dashboard ? 15 : Math.min(5001, Math.max(1, historyLimit)),
      });

    const achievements =
      dashboard ? [] : await this.prisma.achievement.findMany({
        where: {
          userId,
          ...(leagueId ? { tournament: { leagueId } } : {}),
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
          awardedAt: 'desc',
        },
      });

    // Dashboard omits award rows to keep its response small, but must return
    // the same authoritative total as the full career page.
    const achievementCount = dashboard
      ? await this.prisma.achievement.count({
          where: { userId, ...(leagueId ? { tournament: { leagueId } } : {}) },
        })
      : achievements.length;

    const totals =
      statistics
        .filter((statistic) => statistic.tournament.status !== 'CANCELLED')
        .reduce(
        (
          aggregate,
          statistic,
        ) => {
          aggregate.matches +=
            statistic.matches;

          aggregate.wins +=
            statistic.wins;

          aggregate.draws +=
            statistic.draws;

          aggregate.losses +=
            statistic.losses;

          aggregate.goalsFor +=
            statistic.goalsFor;

          aggregate.goalsAgainst +=
            statistic.goalsAgainst;

          return aggregate;
        },
        {
          matches: 0,
          wins: 0,
          draws: 0,
          losses: 0,
          goalsFor: 0,
          goalsAgainst: 0,
        },
      );

    const goalDifference =
      totals.goalsFor -
      totals.goalsAgainst;

    const winRate =
      totals.matches > 0
        ? Number(
            (
              (
                totals.wins /
                totals.matches
              ) *
              100
            ).toFixed(1),
          )
        : 0;

    const matchesByTournament = new Map<string, typeof matches>();
    for (const match of matches) {
      const list = matchesByTournament.get(match.tournament.id) ?? [];
      list.push(match);
      matchesByTournament.set(match.tournament.id, list);
    }
    const canonicalMatchIds = new Set<string>();
    for (const tournamentMatches of matchesByTournament.values()) {
      const sample = tournamentMatches[0];
      const deduped = deduplicateFixtureRecords(
        tournamentMatches.map((match) => ({
          id: match.fixture.id,
          groupId: match.fixture.groupId,
          phase: match.fixture.phase,
          sequence: match.fixture.sequence,
          matchday: match.fixture.matchday,
          roundNumber: match.fixture.roundNumber,
          homeRegistrationId: match.fixture.homeRegistrationId,
          awayRegistrationId: match.fixture.awayRegistrationId,
          status: match.fixture.status,
          match: {
            status: match.status,
            confirmedResultSubmissionId: match.confirmedResultSubmissionId,
            confirmedResult: match.confirmedResult
              ? { id: match.confirmedResult.id, status: 'CONFIRMED' }
              : null,
          },
          matchId: match.id,
        })),
        sample?.tournament.competitionFormat,
        sample?.tournament.legType,
      );
      for (const entry of deduped) canonicalMatchIds.add(entry.matchId);
    }
    const canonicalMatches = matches.filter((match) => canonicalMatchIds.has(match.id));

    const matchHistory =
      canonicalMatches
        .map((match) => {
          const result =
            match.confirmedResult;

          if (!result) {
            return null;
          }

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

          const homePlayerIds = resultPlayerIds(result, 'home', homeMembers);
          const awayPlayerIds = resultPlayerIds(result, 'away', awayMembers);
          const isHome = homePlayerIds.includes(userId);
          const isAway = awayPlayerIds.includes(userId);

          if (
            !isHome &&
            !isAway
          ) {
            return null;
          }

          let teamOutcome:
            'W' | 'D' | 'L';

          if (
            result.homeScore ===
            result.awayScore
          ) {
            teamOutcome = 'D';
          } else if (isHome) {
            teamOutcome =
              result.homeScore >
              result.awayScore
                ? 'W'
                : 'L';
          } else {
            teamOutcome =
              result.awayScore >
              result.homeScore
                ? 'W'
                : 'L';
          }

          let outcome: 'W' | 'D' | 'L' = teamOutcome;
          let personalGoalsFor: number | null = null;
          let personalGoalsAgainst: number | null = null;
          if (match.tournament.duoAggregateEnabled) {
            const games = parseDuoGames(result.duoGames);
            const personal = games
              ? (isHome ? duoSideGoals(games, true) : duoSideGoals(games, false)).get(userId)
              : undefined;
            if (personal) {
              personalGoalsFor = personal.scored;
              personalGoalsAgainst = personal.conceded;
              outcome = personal.scored === personal.conceded
                ? 'D'
                : personal.scored > personal.conceded
                  ? 'W'
                  : 'L';
            }
          }

          return {
            id: match.id,

            matchCode:
              match.matchCode,

            status:
              match.status,

            outcome,
            teamOutcome,
            personalGoalsFor,
            personalGoalsAgainst,
            // Team-side score preserved for display; personal outcome/goals stay separate in DUO/TEAM.
            teamGoalsFor: isHome ? result.homeScore : result.awayScore,
            teamGoalsAgainst: isHome ? result.awayScore : result.homeScore,
            opponent: {
              key: (isHome ? awayPlayerIds : homePlayerIds).toSorted().join(':'),
              name: this.registrationName(isHome ? match.fixture.awayRegistration : match.fixture.homeRegistration),
            },

            tournament: {
              id:
                match.tournament.id,

              name:
                match.tournament.name,

              code:
                match.tournament.code,

              mode:
                match.tournament.mode,

              format:
                match.tournament.format,

              league:
                match.tournament.league,
            },

            fixture: {
              id:
                match.fixture.id,

              roundName:
                match.fixture.roundName,

              roundNumber:
                match.fixture.roundNumber,

              matchday:
                match.fixture.matchday,

              scheduledAt:
                match.fixture.scheduledAt,

              venue:
                match.fixture.venue,
            },

            home: {
              name:
                this.registrationName(
                  match.fixture
                    .homeRegistration,
                ),

              score:
                result.homeScore,
            },

            away: {
              name:
                this.registrationName(
                  match.fixture
                    .awayRegistration,
                ),

              score:
                result.awayScore,
            },

            source:
              result.source,

            confirmedAt:
              result.reviewedAt ??
              result.updatedAt,
          };
        })
        .filter(
          (
            match,
          ): match is NonNullable<
            typeof match
          > => match !== null,
        )
        .sort(
          (a, b) =>
            (new Date(b.confirmedAt).getTime() || 0) -
            (new Date(a.confirmedAt).getTime() || 0),
        );

    const recentForm =
      matchHistory
        .slice(0, 5)
        .map(
          (match) =>
            match.outcome,
        )
        .reverse();

    const statisticsByTournament =
      new Map(
        statistics.map(
          (statistic) => [
            statistic.tournamentId,
            statistic,
          ],
        ),
      );

    const tournamentHistory =
      tournamentEntries.map(
        (entry) => {
          const statistic =
            statisticsByTournament.get(
              entry.tournamentId,
            );

          return {
            tournament:
              entry.tournament,

            registration: {
              id:
                entry.registration.id,

              entryName:
                entry.registration
                  .entryName,

              status:
                entry.registration
                  .status,

              joinedAt:
                entry.createdAt,
            },

            statistics: {
              matches:
                statistic?.matches ??
                0,

              wins:
                statistic?.wins ??
                0,

              draws:
                statistic?.draws ??
                0,

              losses:
                statistic?.losses ??
                0,

              goalsFor:
                statistic?.goalsFor ??
                0,

              goalsAgainst:
                statistic?.goalsAgainst ??
                0,

              goalDifference:
                statistic?.goalDifference ??
                0,

              form:
                statistic?.form ??
                '',
            },
          };
        },
      );

    const leagueHistory =
      user.leagueMemberships.map(
        (membership) => ({
          id:
            membership.id,

          type:
            membership.type,

          joinedAt:
            membership.joinedAt,

          league:
            membership.league,
        }),
      );

    const primaryLeague =
      leagueHistory.find(
        (membership) =>
          membership.type ===
          'PRIMARY',
      ) ?? null;

    const secondaryLeague =
      leagueHistory.find(
        (membership) =>
          membership.type ===
          'SECONDARY',
      ) ?? null;

    return {
      success: true,

      data: {
        profile: {
          id:
            user.id,

          fullName:
            user.fullName,

          email:
            user.email,

          phoneNumber:
            user.phoneNumber,

          joinedAt:
            user.createdAt,

          playerCode:
            user.player
              ?.playerCode ??
            null,

          profileImageUrl:
            user.player
              ?.profileImageUrl ??
            null,
          whatsappNumber: user.player?.whatsappNumber ?? null,
          whatsappShareEnabled: user.player?.whatsappShareEnabled ?? false,

          identity:
            user.player
              ?.identity ??
            null,

          primaryLeague,

          secondaryLeague,
        },

        lifetimeStatistics: {
          ...totals,

          goalDifference,

          winRate,

          form:
            recentForm,

          tournaments:
            tournamentHistory.length,

          achievements: achievementCount,
        },

        availableLeagues: [...leagues.values()],
        scope: { leagueId: leagueId ?? null, name: leagueId ? leagues.get(leagueId)!.name : 'Overall' },

        matchHistory: dashboard ? matchHistory.slice(0, 3) : matchHistory,

        tournamentHistory,

        leagueHistory: leagueId ? leagueHistory.filter(row => row.league.id === leagueId) : leagueHistory,

        achievements,
      },

      error: null,
    };
  }

  private registrationName(
    registration:
      | any
      | null,
  ) {
    if (!registration) {
      return 'TBD';
    }

    if (
      registration.entryName
    ) {
      return registration.entryName;
    }

    const names =
      registration.members.map(
        (member: any) =>
          member.user.player
            ?.identity
            ?.inGameName ??
          member.user.fullName,
      );

    return (
      names.join(' + ') ||
      'TBD'
    );
  }

  private normalizeRequired(
    value: string | null | undefined,
    label: string,
    minLength: number,
    maxLength: number,
  ): string | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `${label} is required when supplied.`,
        },
      });
    }

    const normalized = value.normalize('NFKC').trim();
    if (
      normalized.length < minLength ||
      normalized.length > maxLength
    ) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `${label} must be between ${minLength} and ${maxLength} characters.`,
        },
      });
    }

    return normalized;
  }

  private normalizeNullable(
    value: string | null | undefined,
    label: string,
    maxLength: number,
  ): string | null | undefined {
    if (value === undefined) {
      return undefined;
    }

    if (value === null) {
      return null;
    }

    const normalized = value.normalize('NFKC').trim();
    if (normalized.length === 0) {
      return null;
    }

    if (normalized.length > maxLength) {
      throw new BadRequestException({
        success: false,
        data: null,
        error: {
          code: 'VALIDATION_ERROR',
          message: `${label} must be at most ${maxLength} characters.`,
        },
      });
    }

    return normalized;
  }
}
