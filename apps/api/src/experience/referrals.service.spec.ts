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
        kind: 'REFERRAL_BONUS',
        reference: 'referral:new-2',
        delta: REFERRER_BONUS_COINS,
      }),
    });
    expect(tx.arenaCoinEntry.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        userId: 'new-2',
        kind: 'REFERRAL_WELCOME',
        reference: 'referral-welcome:new-2',
        delta: REFERRED_WELCOME_COINS,
      }),
    });
  });
});
