import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../database/prisma.service.js';
import { COIN_ECONOMY, creditArenaCoinsIdempotent } from './coin-economy.js';

const IST_OFFSET_MS = 330 * 60_000;
const DAY_MS = 86_400_000;

export function currentIstWeekWindow(now = new Date()): {
  weekKey: string;
  startsAt: Date;
  endsAt: Date;
} {
  const istMs = now.getTime() + IST_OFFSET_MS;
  const ist = new Date(istMs);
  const daysSinceMonday = (ist.getUTCDay() + 6) % 7;
  const mondayIstMidnightUtcMs =
    Date.UTC(ist.getUTCFullYear(), ist.getUTCMonth(), ist.getUTCDate()) - daysSinceMonday * DAY_MS;
  const weekKey = new Date(mondayIstMidnightUtcMs).toISOString().slice(0, 10);
  return {
    weekKey,
    startsAt: new Date(mondayIstMidnightUtcMs - IST_OFFSET_MS),
    endsAt: new Date(mondayIstMidnightUtcMs + 7 * DAY_MS - IST_OFFSET_MS),
  };
}

export interface BountyDefinition {
  key: 'PLAY_2_MATCHES' | 'MAKE_3_PREDICTIONS' | 'SEND_MATCH_GG';
  title: string;
  description: string;
  target: number;
  rewardCoins: number;
  href: string;
}

export const WEEKLY_BOUNTIES: readonly BountyDefinition[] = [
  {
    key: 'PLAY_2_MATCHES',
    title: 'Play 2 verified matches',
    description: 'Complete and verify 2 matches in any league or cup this week.',
    target: 2,
    rewardCoins: COIN_ECONOMY.bountyPlay2Matches,
    href: '/fixtures',
  },
  {
    key: 'MAKE_3_PREDICTIONS',
    title: 'Make 3 match predictions',
    description: 'Submit Home, Draw, or Away picks on 3 open matches this week.',
    target: 3,
    rewardCoins: COIN_ECONOMY.bountyMake3Predictions,
    href: '/experience#predictions',
  },
  {
    key: 'SEND_MATCH_GG',
    title: 'Send a Match Room message',
    description: 'Coordinate kickoff or drop a GG inside any Match Room chat.',
    target: 1,
    rewardCoins: COIN_ECONOMY.bountySendMatchGg,
    href: '/fixtures',
  },
] as const;

@Injectable()
export class CoinBountiesService {
  constructor(private readonly prisma: PrismaService) {}

  private async measureProgress(
    db: Pick<Prisma.TransactionClient, '$queryRaw' | 'matchPrediction' | 'matchChatMessage'>,
    userId: string,
    window: { startsAt: Date; endsAt: Date },
  ): Promise<Record<BountyDefinition['key'], number>> {
    const [playedRows, predictionsCount, chatCount] = await Promise.all([
      db.$queryRaw<Array<{ count: number }>>(Prisma.sql`
        SELECT COUNT(DISTINCT m.id)::integer AS count
        FROM match_result_stat_events current_event
        JOIN matches m ON m."confirmedResultSubmissionId" = current_event."resultSubmissionId"
          AND m.id = current_event."matchId"
        JOIN result_submissions result ON result.id = m."confirmedResultSubmissionId" AND result."matchId" = m.id
        JOIN fixtures fixture ON fixture.id = m."fixtureId" AND fixture.status = 'COMPLETED'
        WHERE current_event.type = 'APPLY'
          AND m.status = 'COMPLETED'
          AND result.status = 'CONFIRMED'
          AND (
            (current_event.payload #> '{home,userIds}') @> jsonb_build_array(${userId}::text)
            OR (current_event.payload #> '{away,userIds}') @> jsonb_build_array(${userId}::text)
          )
          AND (
            SELECT MIN(first_event."createdAt")
            FROM match_result_stat_events first_event
            WHERE first_event."matchId" = m.id AND first_event.type = 'APPLY'
          ) >= ${window.startsAt}
          AND (
            SELECT MIN(first_event."createdAt")
            FROM match_result_stat_events first_event
            WHERE first_event."matchId" = m.id AND first_event.type = 'APPLY'
          ) < ${window.endsAt}
      `),
      db.matchPrediction.count({
        where: { userId, createdAt: { gte: window.startsAt, lt: window.endsAt } },
      }),
      db.matchChatMessage.count({
        where: { senderUserId: userId, deletedAt: null, createdAt: { gte: window.startsAt, lt: window.endsAt } },
      }),
    ]);

    return {
      PLAY_2_MATCHES: Number(playedRows[0]?.count ?? 0),
      MAKE_3_PREDICTIONS: predictionsCount,
      SEND_MATCH_GG: chatCount,
    };
  }

  async getWeeklyBounties(userId: string) {
    const window = currentIstWeekWindow();
    const [progress, claims, wallet] = await Promise.all([
      this.measureProgress(this.prisma, userId, window),
      this.prisma.coinBountyClaim.findMany({
        where: { userId, weekKey: window.weekKey },
        select: { bountyKey: true, claimedAt: true },
      }),
      this.prisma.playerRewardWallet.findUnique({
        where: { userId },
        select: { balance: true },
      }),
    ]);

    const claimedMap = new Map(claims.map((c) => [c.bountyKey, c.claimedAt.toISOString()]));

    return {
      success: true,
      data: {
        weekKey: window.weekKey,
        resetsAt: window.endsAt.toISOString(),
        balance: wallet?.balance ?? 0,
        bounties: WEEKLY_BOUNTIES.map((def) => {
          const current = Math.min(def.target, progress[def.key] ?? 0);
          const claimedAt = claimedMap.get(def.key) ?? null;
          return {
            ...def,
            progress: current,
            completed: current >= def.target,
            claimed: claimedAt !== null,
            claimedAt,
            canClaim: current >= def.target && claimedAt === null,
          };
        }),
      },
      error: null,
    };
  }

  async claimBounty(userId: string, key: string) {
    const def = WEEKLY_BOUNTIES.find((b) => b.key === key);
    if (!def) {
      throw new BadRequestException('Unknown weekly bounty.');
    }

    const window = currentIstWeekWindow();
    let result: { balance: number };
    try {
      result = await this.prisma.$transaction(async (tx) => {
        const existing = await tx.coinBountyClaim.findUnique({
          where: { userId_weekKey_bountyKey: { userId, weekKey: window.weekKey, bountyKey: def.key } },
        });
        if (existing) {
          throw new ConflictException('Bounty already claimed for this week.');
        }

        const progress = await this.measureProgress(tx, userId, window);
        if ((progress[def.key] ?? 0) < def.target) {
          throw new BadRequestException(`Complete this challenge first (${progress[def.key] ?? 0}/${def.target}).`);
        }

        await tx.coinBountyClaim.create({
          data: {
            userId,
            weekKey: window.weekKey,
            bountyKey: def.key,
            rewardCoins: def.rewardCoins,
          },
        });

        await creditArenaCoinsIdempotent(
          tx,
          userId,
          'WEEKLY_BOUNTY',
          `bounty:${window.weekKey}:${def.key}`,
          def.rewardCoins,
        );

        const wallet = await tx.playerRewardWallet.findUnique({
          where: { userId },
          select: { balance: true },
        });
        return { balance: wallet?.balance ?? 0 };
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('Bounty already claimed for this week.');
      }
      throw error;
    }

    return {
      success: true,
      data: {
        bountyKey: def.key,
        rewardCoins: def.rewardCoins,
        balance: result.balance,
      },
      error: null,
    };
  }
}
