import { Injectable } from '@nestjs/common';
import { creditArenaCoinsIdempotent } from './coin-economy.js';
import { PrismaService } from '../database/prisma.service.js';

export const REFERRER_BONUS_COINS = 50;
export const REFERRED_WELCOME_COINS = 25;

interface ReferralAttribution {
  referralCode?: string;
  utmSource?: string;
  utmMedium?: string;
  utmCampaign?: string;
}

@Injectable()
export class ReferralsService {
  constructor(private readonly prisma: PrismaService) {}

  async getMyReferrals(userId: string) {
    const player = await this.prisma.player.findUnique({
      where: { userId },
      select: { playerCode: true },
    });

    if (!player) {
      return {
        success: true,
        data: {
          referralCode: null,
          shareUrl: null,
          totalReferred: 0,
          rewardedCount: 0,
          coinsEarned: 0,
          bonusPerReferral: REFERRER_BONUS_COINS,
          welcomeBonus: REFERRED_WELCOME_COINS,
          referrals: [],
        },
        error: null,
      };
    }

    const [logs, totalReferred, rewardTotals] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: {
          action: 'GROWTH_REFERRAL_LINKED',
          targetType: 'PLAYER_REFERRAL',
          targetId: userId,
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
        include: {
          actor: {
            select: {
              id: true,
              fullName: true,
              status: true,
              player: {
                select: {
                  playerCode: true,
                  identity: { select: { inGameName: true } },
                },
              },
            },
          },
        },
      }),
      this.prisma.auditLog.count({
        where: {
          action: 'GROWTH_REFERRAL_LINKED',
          targetType: 'PLAYER_REFERRAL',
          targetId: userId,
        },
      }),
      typeof this.prisma.arenaCoinEntry.aggregate === 'function'
        ? this.prisma.arenaCoinEntry.aggregate({
            where: {
              userId,
              reference: { startsWith: 'referral:' },
              NOT: { reference: { startsWith: 'referral-welcome:' } },
            },
            _count: { _all: true },
            _sum: { delta: true },
          })
        : Promise.resolve(null),
    ]);

    const activeReferredIds = [
      ...new Set(logs.map((log) => log.actorUserId).filter((id): id is string => Boolean(id))),
    ];
    const activeRefs = activeReferredIds.map((id) => `referral:${id}`);
    const hasDeletedInPage = logs.some((log) => !log.actorUserId);

    const [activeRewardEntries, allRewardEntriesFallback] = await Promise.all([
      activeRefs.length > 0 && rewardTotals
        ? this.prisma.arenaCoinEntry.findMany({
            where: {
              userId,
              reference: { in: activeRefs },
            },
            select: { reference: true, delta: true },
          })
        : Promise.resolve([]),
      !rewardTotals
        ? this.prisma.arenaCoinEntry.findMany({
            where: {
              userId,
              reference: { startsWith: 'referral:' },
            },
            select: { reference: true, delta: true },
          })
        : Promise.resolve([]),
    ]);

    const rewardEntries = rewardTotals
      ? activeRewardEntries
      : allRewardEntriesFallback.filter(
          (entry) =>
            entry.reference.startsWith('referral:') &&
            !entry.reference.startsWith('referral-welcome:'),
        );
    const rewardedRefs = new Set(rewardEntries.map((entry) => entry.reference));
    const totalRewardedCount = rewardTotals
      ? rewardTotals._count._all
      : rewardEntries.length;
    const coinsEarned = rewardTotals
      ? (rewardTotals._sum.delta ?? 0)
      : rewardEntries.reduce((sum, entry) => sum + entry.delta, 0);

    let unmatchedDeletedRewards = 0;
    if (hasDeletedInPage) {
      if (rewardTotals && typeof this.prisma.auditLog.findMany === 'function') {
        const allLinkedActive = await this.prisma.auditLog.findMany({
          where: {
            action: 'GROWTH_REFERRAL_LINKED',
            targetType: 'PLAYER_REFERRAL',
            targetId: userId,
            actorUserId: { not: null },
          },
          select: { actorUserId: true },
        });
        const allActiveRefs = allLinkedActive
          .map((row) => row.actorUserId)
          .filter((id): id is string => Boolean(id))
          .map((id) => `referral:${id}`);
        const activeRewardedCount =
          allActiveRefs.length > 0
            ? await this.prisma.arenaCoinEntry.count({
                where: { userId, reference: { in: allActiveRefs } },
              })
            : 0;
        unmatchedDeletedRewards = Math.max(0, totalRewardedCount - activeRewardedCount);
      } else {
        const activeSet = new Set(activeReferredIds);
        unmatchedDeletedRewards = rewardEntries.filter(
          (entry) => !activeSet.has(entry.reference.slice('referral:'.length)),
        ).length;
      }
    }

    return {
      success: true,
      data: {
        referralCode: player.playerCode,
        shareUrl: `https://fcarena.in/register?ref=${encodeURIComponent(player.playerCode)}`,
        publicProfileUrl: `https://fcarena.in/public/players/${encodeURIComponent(player.playerCode)}`,
        totalReferred,
        rewardedCount: totalRewardedCount,
        coinsEarned,
        bonusPerReferral: REFERRER_BONUS_COINS,
        welcomeBonus: REFERRED_WELCOME_COINS,
        referrals: logs.map((log) => {
          if (!log.actorUserId) {
            const rewarded = unmatchedDeletedRewards > 0;
            if (rewarded) unmatchedDeletedRewards -= 1;
            return {
              displayName: 'Deleted player',
              playerCode: null,
              joinedAt: log.createdAt.toISOString(),
              status: rewarded ? 'REWARDED' : 'DELETED',
              coins: rewarded ? REFERRER_BONUS_COINS : 0,
            };
          }
          const rewarded = rewardedRefs.has(`referral:${log.actorUserId}`);
          return {
            displayName:
              log.actor?.player?.identity?.inGameName ||
              log.actor?.fullName ||
              'FC ARENA Player',
            playerCode: log.actor?.player?.playerCode ?? null,
            joinedAt: log.createdAt.toISOString(),
            status: rewarded ? 'REWARDED' : 'PENDING',
            coins: rewarded ? REFERRER_BONUS_COINS : 0,
          };
        }),
      },
      error: null,
    };
  }
}

export async function linkAndRewardReferralInTx(
  tx: Prisma.TransactionClient,
  newUserId: string,
  newUserStatus: string,
  attribution: ReferralAttribution,
) {
  const code = attribution.referralCode?.trim().toUpperCase();
  const hasUtm = Boolean(attribution.utmSource || attribution.utmMedium || attribution.utmCampaign);

  if (hasUtm) {
    await tx.auditLog.create({
      data: {
        actorUserId: newUserId,
        action: 'GROWTH_SIGNUP_ATTRIBUTION',
        targetType: 'USER',
        targetId: newUserId,
        metadata: {
          source: attribution.utmSource ?? 'direct',
          medium: attribution.utmMedium ?? null,
          campaign: attribution.utmCampaign ?? null,
          referralCode: code ?? null,
        },
      },
    });
  }

  if (!code) return null;

  const referrer = await tx.player.findFirst({
    where: {
      playerCode: code,
      user: { status: 'ACTIVE' },
    },
    select: {
      userId: true,
      playerCode: true,
    },
  });

  if (!referrer || referrer.userId === newUserId) {
    return null;
  }

  const existingLink = await tx.auditLog.findFirst({
    where: {
      action: 'GROWTH_REFERRAL_LINKED',
      targetType: 'PLAYER_REFERRAL',
      actorUserId: newUserId,
    },
    select: { id: true },
  });

  if (existingLink) return null;

  await tx.auditLog.create({
    data: {
      actorUserId: newUserId,
      action: 'GROWTH_REFERRAL_LINKED',
      targetType: 'PLAYER_REFERRAL',
      targetId: referrer.userId,
      metadata: {
        referralCode: referrer.playerCode,
        source: attribution.utmSource ?? 'referral',
        medium: attribution.utmMedium ?? 'player_invite',
        campaign: attribution.utmCampaign ?? null,
      },
    },
  });

  if (newUserStatus === 'ACTIVE') {
    await creditCoinsIdempotent(
      tx,
      referrer.userId,
      'CHECK_IN',
      `referral:${newUserId}`,
      REFERRER_BONUS_COINS,
    );
    await creditCoinsIdempotent(
      tx,
      newUserId,
      'CHECK_IN',
      `referral-welcome:${newUserId}`,
      REFERRED_WELCOME_COINS,
    );
  }

  return referrer.playerCode;
}

import type { Prisma } from '../generated/prisma/client.js';
async function creditCoinsIdempotent(
  tx: Prisma.TransactionClient,
  userId: string,
  kind: string,
  reference: string,
  delta: number,
) {
  await creditArenaCoinsIdempotent(tx, userId, kind, reference, delta);
}
