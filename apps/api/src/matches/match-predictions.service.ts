import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { COIN_ECONOMY } from '../experience/coin-economy.js';
import { creditPredictionWinForSettlement } from '../results/prediction-coin-settlement.js';
import { AuthorizationService } from '../security/authorization.service.js';
import type { CreateMatchPredictionDto, PredictionPick } from './dto/match-prediction.dto.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function hasSavedDuoGames(duoGameProgress: unknown): boolean {
  if (!duoGameProgress || typeof duoGameProgress !== 'object' || Array.isArray(duoGameProgress)) {
    return false;
  }
  const games = (duoGameProgress as { games?: unknown }).games;
  return Array.isArray(games) && games.length > 0;
}

function isParticipantOnSide(
  members: Array<{ userId: string }> | undefined,
  userId: string,
): boolean {
  return Boolean(members?.some((m) => m.userId === userId));
}

function displayNameOf(user: {
  fullName: string;
  player?: { identity?: { inGameName: string | null } | null } | null;
}) {
  return user.player?.identity?.inGameName?.trim() || user.fullName;
}

type SideRegistrationLike = {
  entryName: string | null;
  members: Array<{
    userId: string;
    user: {
      fullName: string;
      player?: { identity?: { inGameName: string | null } | null } | null;
    };
  }>;
} | null | undefined;

function resolveSideName(registration: SideRegistrationLike, fallback: string): string {
  const entryName = registration?.entryName?.trim();
  if (entryName) return entryName;
  const memberNames = (registration?.members ?? [])
    .map((m) => displayNameOf(m.user))
    .filter((name) => Boolean(name && name.trim()));
  if (memberNames.length > 0) return memberNames.join(' + ');
  return fallback;
}

@Injectable()
export class MatchPredictionsService {
  private readonly logger = new Logger(MatchPredictionsService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly authorization?: AuthorizationService,
  ) {}

  private async getAccessibleTournamentWhere(userId: string, db = this.prisma) {
    const memberships = await db.leagueMember.findMany({
      where: { userId },
      select: { leagueId: true },
    });
    const leagueIds = memberships.map((m) => m.leagueId);
    return {
      OR: [
        { visibility: 'PUBLIC' as const },
        ...(leagueIds.length > 0
          ? [{ leagueId: { in: leagueIds }, visibility: { not: 'PRIVATE' as const } }]
          : []),
      ],
    };
  }

  private async assertTournamentAccess(
    userId: string,
    tournament: { id: string; leagueId: string; visibility: string; createdByUserId?: string | null },
    db: Pick<PrismaService, 'leagueMember'> = this.prisma,
  ) {
    if (tournament.visibility === 'PUBLIC') return;
    const membership = await db.leagueMember.findUnique({
      where: { leagueId_userId: { leagueId: tournament.leagueId, userId } },
      select: { id: true },
    });
    if (!membership) {
      throw new ForbiddenException('You must be a member of this league to access match predictions.');
    }
    if (tournament.visibility === 'PRIVATE') {
      const auth = db === this.prisma && this.authorization
        ? this.authorization
        : new AuthorizationService(db as unknown as PrismaService);
      await auth.assertCanAccessTournamentVisibility(userId, tournament);
    }
  }

  private async loadMatchContext(
    matchId: string,
    db: Pick<PrismaService, 'match'> = this.prisma,
  ) {
    if (!UUID_RE.test(matchId)) {
      throw new NotFoundException('Match not found.');
    }
    const match = await db.match.findUnique({
      where: { id: matchId },
      select: {
        id: true,
        status: true,
        confirmedResultSubmissionId: true,
        duoGameProgress: true,
        tournament: { select: { id: true, name: true, leagueId: true, visibility: true, createdByUserId: true } },
        fixture: {
          select: {
            scheduledAt: true,
            roundName: true,
            homeRegistration: {
              select: {
                entryName: true,
                members: {
                  orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                  select: {
                    userId: true,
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
            awayRegistration: {
              select: {
                entryName: true,
                members: {
                  orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                  select: {
                    userId: true,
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
          },
        },
        _count: {
          select: {
            resultSubmissions: { where: { status: { in: ['PENDING_VERIFICATION', 'CONFIRMED'] } } },
          },
        },
      },
    });
    if (!match) {
      throw new NotFoundException('Match not found.');
    }
    return match;
  }

  private lockState(
    match: Awaited<ReturnType<MatchPredictionsService['loadMatchContext']>>,
    userId: string,
  ): { locked: boolean; canPredict: boolean; lockReason: string | null } {
    const isHome = isParticipantOnSide(match.fixture?.homeRegistration?.members, userId);
    const isAway = isParticipantOnSide(match.fixture?.awayRegistration?.members, userId);
    if (match.status === 'COMPLETED' || match.confirmedResultSubmissionId) {
      return { locked: true, canPredict: false, lockReason: 'COMPLETED' };
    }
    if (match.status === 'CANCELLED') {
      return { locked: true, canPredict: false, lockReason: 'CANCELLED' };
    }
    if (match.status === 'LIVE' || hasSavedDuoGames(match.duoGameProgress)) {
      return { locked: true, canPredict: false, lockReason: 'LIVE' };
    }
    if ((match._count?.resultSubmissions ?? 0) > 0) {
      return { locked: true, canPredict: false, lockReason: 'RESULT_SUBMITTED' };
    }
    if (isHome || isAway) {
      return { locked: false, canPredict: false, lockReason: 'PARTICIPANT' };
    }
    return { locked: false, canPredict: true, lockReason: null };
  }

  async getPrediction(userId: string, matchId: string) {
    const match = await this.loadMatchContext(matchId);
    await this.assertTournamentAccess(userId, match.tournament);
    const [mine, rows] = await Promise.all([
      this.prisma.matchPrediction.findUnique({
        where: { matchId_userId: { matchId: match.id, userId } },
        select: { pick: true, status: true, rewardCoins: true, settledAt: true },
      }),
      this.prisma.matchPrediction.groupBy({
        by: ['pick'],
        where: { matchId: match.id },
        _count: { _all: true },
      }),
    ]);

    const counts = { HOME: 0, DRAW: 0, AWAY: 0 };
    for (const row of rows) {
      if (row.pick === 'HOME' || row.pick === 'DRAW' || row.pick === 'AWAY') {
        counts[row.pick] = row._count._all;
      }
    }
    const total = counts.HOME + counts.DRAW + counts.AWAY;
    const state = this.lockState(match, userId);

    return {
      success: true,
      data: {
        matchId: match.id,
        homeName: resolveSideName(match.fixture?.homeRegistration, 'Home'),
        awayName: resolveSideName(match.fixture?.awayRegistration, 'Away'),
        tournamentName: match.tournament?.name || 'Tournament',
        scheduledAt: match.fixture?.scheduledAt?.toISOString() ?? null,
        rewardCoins: COIN_ECONOMY.predictionWin,
        ...state,
        myPick: mine
          ? {
              pick: mine.pick as PredictionPick,
              status: mine.status as 'PENDING' | 'WON' | 'LOST' | 'VOID',
              rewardCoins: mine.rewardCoins,
              settledAt: mine.settledAt?.toISOString() ?? null,
            }
          : null,
        summary: {
          total,
          home: counts.HOME,
          draw: counts.DRAW,
          away: counts.AWAY,
        },
      },
      error: null,
    };
  }

  async submitPrediction(userId: string, matchId: string, dto: CreateMatchPredictionDto) {
    if (!UUID_RE.test(matchId)) {
      throw new NotFoundException('Match not found.');
    }
    if (dto.pick !== 'HOME' && dto.pick !== 'DRAW' && dto.pick !== 'AWAY') {
      throw new BadRequestException('Pick must be HOME, DRAW, or AWAY.');
    }

    await this.prisma.$transaction(
      async (tx) => {
        const match = await this.loadMatchContext(matchId, tx as Pick<PrismaService, 'match'>);
        await this.assertTournamentAccess(userId, match.tournament, tx as Pick<PrismaService, 'leagueMember'>);
        const state = this.lockState(match, userId);
        if (state.lockReason === 'PARTICIPANT') {
          throw new ForbiddenException('You cannot predict a match you are playing in.');
        }
        if (state.locked) {
          throw new ConflictException('Predictions are locked for this match.');
        }
        await tx.matchPrediction.upsert({
          where: { matchId_userId: { matchId: match.id, userId } },
          create: { matchId: match.id, userId, pick: dto.pick, status: 'PENDING', rewardCoins: 0 },
          update: { pick: dto.pick },
        });
      },
      { isolationLevel: 'Serializable' },
    );

    return this.getPrediction(userId, matchId);
  }

  async listUpcoming(userId: string) {
    const tournamentWhere = await this.getAccessibleTournamentWhere(userId);
    const matches = await this.prisma.match.findMany({
      where: {
        status: { in: ['UNSCHEDULED', 'SCHEDULED', 'POSTPONED'] },
        confirmedResultSubmissionId: null,
        resultSubmissions: { none: { status: { in: ['PENDING_VERIFICATION', 'CONFIRMED'] } } },
        tournament: tournamentWhere,
        fixture: {
          homeRegistrationId: { not: null },
          awayRegistrationId: { not: null },
          homeRegistration: { members: { none: { userId } } },
          awayRegistration: { members: { none: { userId } } },
        },
      },
      orderBy: [{ fixture: { scheduledAt: 'asc' } }, { createdAt: 'desc' }],
      take: 18,
      select: {
        id: true,
        status: true,
        duoGameProgress: true,
        tournament: { select: { name: true } },
        fixture: {
          select: {
            scheduledAt: true,
            roundName: true,
            homeRegistration: {
              select: {
                entryName: true,
                members: {
                  orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                  select: {
                    userId: true,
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
            awayRegistration: {
              select: {
                entryName: true,
                members: {
                  orderBy: [{ createdAt: 'asc' }, { userId: 'asc' }],
                  select: {
                    userId: true,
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
          },
        },
        predictions: {
          select: { userId: true, pick: true },
        },
      },
    });

    const items = matches
      .filter(
        (m) =>
          m.status !== 'LIVE' &&
          !hasSavedDuoGames(m.duoGameProgress) &&
          !isParticipantOnSide(m.fixture?.homeRegistration?.members, userId) &&
          !isParticipantOnSide(m.fixture?.awayRegistration?.members, userId),
      )
      .slice(0, 8)
      .map((m) => {
        const counts = { HOME: 0, DRAW: 0, AWAY: 0 };
        let myPick: PredictionPick | null = null;
        for (const p of m.predictions) {
          if (p.pick === 'HOME' || p.pick === 'DRAW' || p.pick === 'AWAY') {
            counts[p.pick] += 1;
          }
          if (p.userId === userId) myPick = p.pick as PredictionPick;
        }
        return {
          matchId: m.id,
          tournamentName: m.tournament.name,
          roundName: m.fixture?.roundName ?? null,
          scheduledAt: m.fixture?.scheduledAt?.toISOString() ?? null,
          homeName: resolveSideName(m.fixture?.homeRegistration, 'Home'),
          awayName: resolveSideName(m.fixture?.awayRegistration, 'Away'),
          myPick,
          rewardCoins: COIN_ECONOMY.predictionWin,
          summary: {
            total: counts.HOME + counts.DRAW + counts.AWAY,
            home: counts.HOME,
            draw: counts.DRAW,
            away: counts.AWAY,
          },
        };
      });

    return {
      success: true,
      data: { rewardCoins: COIN_ECONOMY.predictionWin, items },
      error: null,
    };
  }

  async getLeaderboard(userId: string) {
    const tournamentWhere = await this.getAccessibleTournamentWhere(userId);
    const grouped = await this.prisma.matchPrediction.groupBy({
      by: ['userId', 'status'],
      where: {
        status: { in: ['WON', 'LOST'] },
        match: { tournament: tournamentWhere },
      },
      _count: { _all: true },
      _sum: { rewardCoins: true },
    });

    const statsMap = new Map<
      string,
      { userId: string; name: string; won: number; total: number; coins: number }
    >();
    for (const row of grouped) {
      let entry = statsMap.get(row.userId);
      if (!entry) {
        entry = {
          userId: row.userId,
          name: '',
          won: 0,
          total: 0,
          coins: 0,
        };
        statsMap.set(row.userId, entry);
      }
      const count = row._count?._all ?? 0;
      entry.total += count;
      if (row.status === 'WON') {
        entry.won += count;
        entry.coins += row._sum?.rewardCoins ?? 0;
      }
    }

    const ranked = [...statsMap.values()]
      .sort((a, b) => {
        if (b.won !== a.won) return b.won - a.won;
        if (b.coins !== a.coins) return b.coins - a.coins;
        const accA = a.total > 0 ? a.won / a.total : 0;
        const accB = b.total > 0 ? b.won / b.total : 0;
        if (accB !== accA) return accB - accA;
        return b.total - a.total;
      })
      .map((entry, idx) => ({
        rank: idx + 1,
        ...entry,
        accuracy: entry.total > 0 ? Math.round((entry.won / entry.total) * 100) : 0,
      }));

    const top20 = ranked.slice(0, 20);
    const nameUserIds = [...new Set([...top20.map((r) => r.userId), userId])];
    const users = nameUserIds.length > 0 && typeof this.prisma.user?.findMany === 'function'
      ? await this.prisma.user.findMany({
          where: { id: { in: nameUserIds } },
          select: {
            id: true,
            fullName: true,
            player: { select: { identity: { select: { inGameName: true } } } },
          },
        })
      : [];
    const nameById = new Map(users.map((u) => [u.id, displayNameOf(u)]));

    const minePending = await this.prisma.matchPrediction.count({
      where: { userId, status: 'PENDING', match: { tournament: tournamentWhere } },
    });
    const mineEntry = ranked.find((r) => r.userId === userId);
    const mine = mineEntry
      ? { ...mineEntry, name: nameById.get(userId) ?? '' }
      : {
          rank: null,
          userId,
          name: '',
          won: 0,
          total: 0,
          coins: 0,
          accuracy: 0,
        };

    return {
      success: true,
      data: {
        rewardCoins: COIN_ECONOMY.predictionWin,
        leaders: top20.map((entry) => ({
          ...entry,
          name: nameById.get(entry.userId) ?? '',
        })),
        mine: { ...mine, pending: minePending },
      },
      error: null,
    };
  }

  /**
   * Idempotently settles all PENDING predictions for a confirmed match.
   * Safe to invoke post-commit; double-settlement is prevented by both
   * status='PENDING' CAS update and UNIQUE(userId, 'prediction:<matchId>').
   */
  async settleMatch(matchId: string, homeScore: number, awayScore: number): Promise<number> {
    const winningPick: PredictionPick =
      homeScore > awayScore ? 'HOME' : awayScore > homeScore ? 'AWAY' : 'DRAW';
    const pending = await this.prisma.matchPrediction.findMany({
      where: { matchId, status: 'PENDING' },
      select: { id: true, userId: true, pick: true },
    });
    if (!pending.length) return 0;

    let awarded = 0;
    const now = new Date();
    for (const pred of pending) {
      const won = pred.pick === winningPick;
      await this.prisma.$transaction(async (tx) => {
        const flipped = await tx.matchPrediction.updateMany({
          where: { id: pred.id, status: 'PENDING' },
          data: {
            status: won ? 'WON' : 'LOST',
            rewardCoins: won ? COIN_ECONOMY.predictionWin : 0,
            settledAt: now,
          },
        });
        if (won && flipped.count === 1) {
          const credited = await creditPredictionWinForSettlement(
            tx,
            pred.userId,
            matchId,
            COIN_ECONOMY.predictionWin,
          );
          if (credited) awarded += 1;
        }
      });
    }
    this.logger.log(`Settled ${pending.length} predictions for match ${matchId} (${winningPick}), rewarded ${awarded}.`);
    return awarded;
  }
}
