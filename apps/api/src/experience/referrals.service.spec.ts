import { describe, expect, it, vi } from 'vitest';
import {
  linkAndRewardReferralInTx,
  REFERRED_WELCOME_COINS,
  REFERRER_BONUS_COINS,
} from './referrals.service.js';

describe('linkAndRewardReferralInTx', () => {
  it('ignores self-referral safely', async () => {
    const tx = {
      player: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'u-1', playerCode: 'FCA-0001' }),
      },
      auditLog: { findFirst: vi.fn(), create: vi.fn() },
    };

    const result = await linkAndRewardReferralInTx(tx as never, 'u-1', 'ACTIVE', {
      referralCode: 'fca-0001',
    });

    expect(result).toBeNull();
    expect(tx.auditLog.create).not.toHaveBeenCalled();
  });

  it('links referral and credits referrer + new player idempotently when active', async () => {
    const tx = {
      player: {
        findFirst: vi.fn().mockResolvedValue({ userId: 'ref-1', playerCode: 'FCA-0001' }),
      },
      auditLog: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'log-1' }),
      },
      $executeRaw: vi.fn().mockResolvedValue(1),
      arenaCoinEntry: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'coin-1' }),
      },
      playerRewardWallet: {
        update: vi
          .fn()
          .mockResolvedValueOnce({ balance: REFERRER_BONUS_COINS })
          .mockResolvedValueOnce({ balance: REFERRED_WELCOME_COINS }),
      },
    };

    const result = await linkAndRewardReferralInTx(tx as never, 'new-2', 'ACTIVE', {
      referralCode: 'fca-0001',
      utmSource: 'whatsapp',
    });

    expect(result).toBe('FCA-0001');
    expect(tx.arenaCoinEntry.create).toHaveBeenNthCalledWith(1, {
      data: expect.objectContaining({
        userId: 'ref-1',
        kind: 'CHECK_IN',
        reference: 'referral:new-2',
        delta: REFERRER_BONUS_COINS,
      }),
    });
    expect(tx.arenaCoinEntry.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        userId: 'new-2',
        kind: 'CHECK_IN',
        reference: 'referral-welcome:new-2',
        delta: REFERRED_WELCOME_COINS,
      }),
    });
  });
});

describe('ReferralsService.getMyReferrals', () => {
  it('marks deleted referred users as REWARDED when rewarded and DELETED otherwise', async () => {
    const prisma = {
      player: { findUnique: vi.fn().mockResolvedValue({ playerCode: 'FCA-1000' }) },
      auditLog: {
        findMany: vi.fn().mockResolvedValue([
          { actorUserId: null, actor: null, createdAt: new Date('2026-01-01T00:00:00Z') },
          { actorUserId: null, actor: null, createdAt: new Date('2026-01-02T00:00:00Z') },
          {
            actorUserId: 'active-1',
            actor: { fullName: 'Active User', player: { playerCode: 'FCA-1001', identity: null } },
            createdAt: new Date('2026-01-03T00:00:00Z'),
          },
        ]),
        count: vi.fn().mockResolvedValue(75),
      },
      arenaCoinEntry: {
        findMany: vi.fn().mockResolvedValue([
          { reference: 'referral:deleted-1', delta: REFERRER_BONUS_COINS },
          { reference: 'referral:active-1', delta: REFERRER_BONUS_COINS },
        ]),
      },
    };
    const { ReferralsService } = await import('./referrals.service.js');
    const result = await new ReferralsService(prisma as never).getMyReferrals('referrer-1');
    expect(result.data.totalReferred).toBe(75);
    expect(prisma.auditLog.count).toHaveBeenCalledWith({
      where: {
        action: 'GROWTH_REFERRAL_LINKED',
        targetType: 'PLAYER_REFERRAL',
        targetId: 'referrer-1',
      },
    });
    expect(result.data.rewardedCount).toBe(2);
    expect(result.data.coinsEarned).toBe(REFERRER_BONUS_COINS * 2);
    expect(result.data.referrals).toEqual([
      expect.objectContaining({ displayName: 'Deleted player', status: 'REWARDED', coins: REFERRER_BONUS_COINS }),
      expect.objectContaining({ displayName: 'Deleted player', status: 'DELETED', coins: 0 }),
      expect.objectContaining({ displayName: 'Active User', status: 'REWARDED', coins: REFERRER_BONUS_COINS }),
    ]);
  });
});
