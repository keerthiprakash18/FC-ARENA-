import { BadRequestException, ConflictException, ForbiddenException, Injectable, Optional, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import type { Prisma, PlayerRewardWallet } from '../generated/prisma/client.js';
import { AuthRateLimitService } from '../auth/auth-rate-limit.service.js';
import { RedisCacheService } from '../security/redis-cache.service.js';
import {
  claimStreak,
  claimStreakWithFreeze,
  cosmeticSelection,
  DAILY_REWARD_POLICY,
  DAY_MS,
  dayKey,
  PRESTIGE_COSMETICS,
  RESET_ITEM_IDS,
  REWARD_COSMETICS,
  rewardFor,
  rewardWindow,
} from './daily-reward-policy.js';
import { COIN_ECONOMY, effectiveCosmeticPrice, getWeeklyLimitedDrop } from './coin-economy.js';
import { computePlayerPrestige, type PlayerPrestige } from './prestige-policy.js';

@Injectable()
export class DailyRewardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: AuthRateLimitService,
    @Optional() private readonly cache?: RedisCacheService,
  ) {}

  private invalidateExperienceCache(userId: string) {
    if (!this.cache) return;
    void this.cache.del(`experience:v1:me:${userId}`).catch(() => {});
  }

  private async clock(db: Prisma.TransactionClient) {
    const [row] = await db.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
    return row.now;
  }

  private async lock(db: Prisma.TransactionClient, userId: string) {
    const [user] = await db.$queryRaw<{ status: string }[]>`SELECT status FROM users WHERE id=${userId}::uuid FOR SHARE`;
    if (user?.status !== 'ACTIVE') throw new UnauthorizedException('Your account is not active.');
    await db.$executeRaw`INSERT INTO player_reward_wallets ("userId", "updatedAt") VALUES (${userId}::uuid, NOW()) ON CONFLICT ("userId") DO NOTHING`;
    const [wallet] = await db.$queryRaw<PlayerRewardWallet[]>`SELECT * FROM player_reward_wallets WHERE "userId"=${userId}::uuid FOR UPDATE`;
    return wallet;
  }

  private isEquipped(selection: ReturnType<typeof cosmeticSelection>, itemId: string) {
    return (
      selection.background === itemId ||
      selection.badge === itemId ||
      selection.title === itemId ||
      selection.shareTheme === itemId ||
      selection.chatFlair === itemId ||
      selection.pitchTheme === itemId
    );
  }

  private isPrestigeEarned(itemId: string, prestige: PlayerPrestige) {
    switch (itemId) {
      case 'PRESTIGE_GOLD':
        return prestige.canEquipLegendGold;
      case 'PRESTIGE_CHAMPION':
        return prestige.championships > 0;
      case 'PRESTIGE_BOOT':
        return prestige.goldenBoots > 0;
      case 'PRESTIGE_GLOVE':
        return prestige.goldenGloves > 0;
      case 'PRESTIGE_PODIUM':
        return prestige.ballonPodiums > 0;
      default:
        return false;
    }
  }

  private async snapshot(db: Prisma.TransactionClient, userId: string, now: Date, month?: string) {
    const window = rewardWindow(now, month);
    const wallet = await db.playerRewardWallet.findUnique({ where: { userId } });
    const claims = await db.playerDailyCheckIn.findMany({
      where: { userId, day: { gte: window.startsAt, lt: window.endsAt } },
      orderBy: { day: 'asc' },
    });
    const todayClaim =
      window.month === window.today.slice(0, 7)
        ? claims.find((claim) => dayKey(claim.day) === window.today)
        : await db.playerDailyCheckIn.findUnique({
            where: { userId_day: { userId, day: new Date(window.today + 'T00:00:00Z') } },
          });
    const owned = await db.playerOwnedCosmetic.findMany({ where: { userId }, select: { itemId: true } });
    const prestige = await computePlayerPrestige(db, userId);
    const lastDay = wallet?.lastClaimDay ? dayKey(wallet.lastClaimDay) : null;
    const yesterday = dayKey(new Date(Date.parse(window.today + 'T00:00:00Z') - DAY_MS));
    const twoDaysAgo = dayKey(new Date(Date.parse(window.today + 'T00:00:00Z') - 2 * DAY_MS));
    const freezesAvailable = wallet?.streakFreezes ?? 0;
    const streak =
      lastDay === window.today || lastDay === yesterday || (lastDay === twoDaysAgo && freezesAvailable > 0)
        ? wallet?.currentStreak ?? 0
        : 0;
    const selection = cosmeticSelection(wallet?.background, wallet?.badge, prestige.canEquipLegendGold, {
      title: wallet?.title,
      shareTheme: wallet?.shareTheme,
      chatFlair: wallet?.chatFlair,
      pitchTheme: wallet?.pitchTheme,
    });
    const weeklyDrop = getWeeklyLimitedDrop(now);
    const ledger = await db.arenaCoinEntry.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: 15,
      select: { id: true, kind: true, delta: true, balanceAfter: true, createdAt: true },
    });
    const nextClaim = claimStreakWithFreeze(lastDay, wallet?.currentStreak ?? 0, window.today, freezesAvailable);
    return {
      serverNow: now.toISOString(),
      today: window.today,
      nextResetAt: window.nextResetAt,
      policy: DAILY_REWARD_POLICY,
      balance: wallet?.balance ?? 0,
      streak,
      longestStreak: wallet?.longestStreak ?? 0,
      streakFreezes: freezesAvailable,
      maxStreakFreezes: COIN_ECONOMY.maxStreakFreezes,
      streakFreezePrice: COIN_ECONOMY.streakFreezePrice,
      claimedToday: !!todayClaim,
      todayReward: todayClaim
        ? { baseCoins: todayClaim.baseCoins, bonusCoins: todayClaim.bonusCoins, totalCoins: todayClaim.totalCoins }
        : rewardFor(nextClaim.freezeUsed ? nextClaim.streak : claimStreak(lastDay, wallet?.currentStreak ?? 0, window.today)),
      cycleCompleted: todayClaim && streak % 7 === 0 ? 7 : streak % 7,
      calendar: {
        month: window.month,
        claims: claims.map((claim) => ({
          day: dayKey(claim.day),
          coins: claim.totalCoins,
          bonus: claim.bonusCoins,
          streak: claim.streak,
        })),
      },
      cosmetics: selection,
      prestige,
      weeklyDrop,
      prestigeCatalog: PRESTIGE_COSMETICS.map((item) => {
        const earned = this.isPrestigeEarned(item.id, prestige);
        return {
          ...item,
          earned,
          equipped: item.id === 'PRESTIGE_GOLD' ? selection.background === item.id : earned,
        };
      }),
      catalog: REWARD_COSMETICS.map((item) => {
        const discountedPrice = effectiveCosmeticPrice(item.id, item.price, now);
        return {
          ...item,
          effectivePrice: discountedPrice,
          onWeeklyDrop: weeklyDrop.active && weeklyDrop.itemId === item.id,
          owned: owned.some((record) => record.itemId === item.id),
          equipped: this.isEquipped(selection, item.id),
        };
      }),
      ledger: ledger.map((entry) => ({ ...entry, createdAt: entry.createdAt.toISOString() })),
    };
  }

  async getMine(userId: string, month?: string) {
    const data = await this.prisma.$transaction(async (db) => this.snapshot(db, userId, await this.clock(db), month), {
      isolationLevel: 'RepeatableRead',
    });
    return { success: true, data, error: null };
  }

  async claim(userId: string, month?: string) {
    await this.limits.consume('DAILY_REWARD_CLAIM', userId, 30, 60_000);
    return this.prisma.$transactionWithRetry(
      async (db) => {
        const wallet = await this.lock(db, userId),
          now = await this.clock(db);
        const window = rewardWindow(now, month),
          day = new Date(window.today + 'T00:00:00Z');
        const existing = await db.playerDailyCheckIn.findUnique({ where: { userId_day: { userId, day } } });
        let freezeUsed = false;
        if (!existing) {
          const outcome = claimStreakWithFreeze(
            wallet.lastClaimDay ? dayKey(wallet.lastClaimDay) : null,
            wallet.currentStreak,
            window.today,
            wallet.streakFreezes,
          );
          freezeUsed = outcome.freezeUsed;
          const award = rewardFor(outcome.streak),
            balance = wallet.balance + award.totalCoins;
          await db.playerDailyCheckIn.create({ data: { userId, day, streak: outcome.streak, ...award } });
          await db.playerRewardWallet.update({
            where: { userId },
            data: {
              balance,
              currentStreak: outcome.streak,
              longestStreak: Math.max(outcome.streak, wallet.longestStreak),
              lastClaimDay: day,
              ...(freezeUsed ? { streakFreezes: { decrement: 1 } } : {}),
            },
          });
          if (freezeUsed && outcome.missedDay) {
            await db.arenaCoinEntry.create({
              data: {
                userId,
                kind: 'STREAK_FREEZE_USE',
                reference: 'streak-freeze-use:' + outcome.missedDay,
                delta: 0,
                balanceAfter: wallet.balance,
              },
            });
          }
          await db.arenaCoinEntry.create({
            data: {
              userId,
              kind: 'CHECK_IN',
              reference: 'check-in:' + window.today,
              delta: award.totalCoins,
              balanceAfter: balance,
            },
          });
        }
        const data = await this.snapshot(db, userId, now, month);
        return {
          success: true,
          data: {
            ...data,
            receipt: {
              kind: 'CHECK_IN',
              alreadyApplied: !!existing,
              freezeUsed,
              coins: data.todayReward.totalCoins,
              bonus: data.todayReward.bonusCoins,
            },
          },
          error: null,
        };
      },
      { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 15_000 },
    );
  }

  async buyStreakFreeze(userId: string, month?: string) {
    await this.limits.consume('COIN_COSMETIC_PURCHASE', userId, 15, 60_000);
    return this.prisma.$transactionWithRetry(
      async (db) => {
        const wallet = await this.lock(db, userId),
          now = await this.clock(db);
        rewardWindow(now, month);
        if (wallet.streakFreezes >= COIN_ECONOMY.maxStreakFreezes) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'STREAK_FREEZE_LIMIT',
              message: `You can hold at most ${COIN_ECONOMY.maxStreakFreezes} Streak Freeze tokens.`,
            },
          });
        }
        if (wallet.balance < COIN_ECONOMY.streakFreezePrice) {
          throw new ConflictException({
            success: false,
            data: null,
            error: {
              code: 'INSUFFICIENT_COINS',
              message: `You need ${COIN_ECONOMY.streakFreezePrice - wallet.balance} more Arena Coins for a Streak Freeze token.`,
            },
          });
        }
        const balance = wallet.balance - COIN_ECONOMY.streakFreezePrice;
        await db.playerRewardWallet.update({
          where: { userId },
          data: { balance, streakFreezes: { increment: 1 } },
        });
        await db.arenaCoinEntry.create({
          data: {
            userId,
            kind: 'PERK_PURCHASE',
            reference: 'streak-freeze:' + now.getTime().toString(36),
            delta: -COIN_ECONOMY.streakFreezePrice,
            balanceAfter: balance,
          },
        });
        return {
          success: true,
          data: {
            ...await this.snapshot(db, userId, now, month),
            receipt: { kind: 'STREAK_FREEZE', coins: COIN_ECONOMY.streakFreezePrice },
          },
          error: null,
        };
      },
      { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 15_000 },
    );
  }

  async purchase(userId: string, itemId: string, month?: string) {
    const item = REWARD_COSMETICS.find((entry) => entry.id === itemId);
    if (!item) throw new BadRequestException('Choose an available cosmetic.');
    await this.limits.consume('COIN_COSMETIC_PURCHASE', userId, 20, 60_000);
    const result = await this.prisma.$transactionWithRetry(
      async (db) => {
        const wallet = await this.lock(db, userId),
          now = await this.clock(db);
        rewardWindow(now, month);
        const owned = await db.playerOwnedCosmetic.findUnique({ where: { userId_itemId: { userId, itemId } } });
        const price = effectiveCosmeticPrice(item.id, item.price, now);
        if (!owned) {
          if (wallet.balance < price) {
            throw new ConflictException({
              success: false,
              data: null,
              error: {
                code: 'INSUFFICIENT_COINS',
                message: `You need ${price - wallet.balance} more Arena Coins to unlock ${item.name}.`,
              },
            });
          }
          const balance = wallet.balance - price;
          await db.playerOwnedCosmetic.create({ data: { userId, itemId } });
          await db.playerRewardWallet.update({ where: { userId }, data: { balance } });
          await db.arenaCoinEntry.create({
            data: {
              userId,
              kind: 'COSMETIC_PURCHASE',
              reference: 'cosmetic:' + itemId,
              delta: -price,
              balanceAfter: balance,
            },
          });
        }
        return {
          success: true,
          data: {
            ...await this.snapshot(db, userId, now, month),
            receipt: { kind: 'PURCHASE', alreadyApplied: !!owned, itemId, coins: owned ? 0 : price },
          },
          error: null,
        };
      },
      { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 15_000 },
    );
    this.invalidateExperienceCache(userId);
    return result;
  }

  async equip(userId: string, itemId: string, month?: string) {
    const item = REWARD_COSMETICS.find((entry) => entry.id === itemId);
    const prestigeItem = PRESTIGE_COSMETICS.find((entry) => entry.id === itemId);
    const isReset = (RESET_ITEM_IDS as readonly string[]).includes(itemId);
    if (!item && !prestigeItem && !isReset) throw new BadRequestException('Choose an available cosmetic.');
    if (prestigeItem && prestigeItem.id !== 'PRESTIGE_GOLD') {
      throw new BadRequestException(`${prestigeItem.name} displays automatically once earned.`);
    }
    await this.limits.consume('COIN_COSMETIC_EQUIP', userId, 30, 60_000);
    const result = await this.prisma.$transactionWithRetry(
      async (db) => {
        await this.lock(db, userId);
        const now = await this.clock(db);
        rewardWindow(now, month);
        if (prestigeItem) {
          const prestige = await computePlayerPrestige(db, userId);
          if (!prestige.canEquipLegendGold) {
            throw new ForbiddenException('Win a Ballon season or Best Player honour to unlock 24K Arena Gold.');
          }
        } else if (item && !await db.playerOwnedCosmetic.findUnique({ where: { userId_itemId: { userId, itemId } } })) {
          throw new ForbiddenException('Unlock this cosmetic before equipping it.');
        }

        const data: Prisma.PlayerRewardWalletUpdateInput =
          itemId === 'CLASSIC'
            ? { background: 'CLASSIC' }
            : itemId === 'NONE_BADGE'
              ? { badge: null }
              : itemId === 'NONE_TITLE'
                ? { title: null }
                : itemId === 'CLASSIC_SHARE'
                  ? { shareTheme: 'CLASSIC' }
                  : itemId === 'NONE_FLAIR'
                    ? { chatFlair: null }
                    : itemId === 'CLASSIC_PITCH'
                      ? { pitchTheme: 'CLASSIC' }
                      : prestigeItem || item?.kind === 'BACKGROUND'
                        ? { background: itemId }
                        : item?.kind === 'BADGE'
                          ? { badge: itemId }
                          : item?.kind === 'TITLE'
                            ? { title: itemId }
                            : item?.kind === 'SHARE_THEME'
                              ? { shareTheme: itemId }
                              : item?.kind === 'CHAT_FLAIR'
                                ? { chatFlair: itemId }
                                : { pitchTheme: itemId };
        await db.playerRewardWallet.update({ where: { userId }, data });
        return {
          success: true,
          data: { ...await this.snapshot(db, userId, now, month), receipt: { kind: 'EQUIP', itemId } },
          error: null,
        };
      },
      { isolationLevel: 'ReadCommitted', maxWait: 10_000, timeout: 15_000 },
    );
    this.invalidateExperienceCache(userId);
    return result;
  }
}
