import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CoinBountiesService, currentIstWeekWindow } from './coin-bounties.service.js';

function makeMocks(opts?: { played?: number; predictions?: number; chats?: number; claimed?: string[] }) {
  const claims = new Set<string>(opts?.claimed ?? []);
  let balance = 10;
  const prisma = {
    $queryRaw: vi.fn().mockResolvedValue([{ count: opts?.played ?? 0 }]),
    $executeRaw: vi.fn().mockResolvedValue(1),
    matchPrediction: { count: vi.fn().mockResolvedValue(opts?.predictions ?? 0) },
    matchChatMessage: { count: vi.fn().mockResolvedValue(opts?.chats ?? 0) },
    coinBountyClaim: {
      findMany: vi.fn(async () => [...claims].map((bountyKey) => ({ bountyKey, claimedAt: new Date() }))),
      findUnique: vi.fn(async ({ where: { userId_weekKey_bountyKey } }) =>
        claims.has(userId_weekKey_bountyKey.bountyKey) ? { id: 'c1' } : null,
      ),
      create: vi.fn(async ({ data }) => {
        claims.add(data.bountyKey);
        return data;
      }),
    },
    arenaCoinEntry: {
      findUnique: vi.fn().mockResolvedValue(null),
      create: vi.fn().mockResolvedValue({ id: 'e1' }),
    },
    playerRewardWallet: {
      findUnique: vi.fn(async () => ({ balance })),
      update: vi.fn(async ({ data: { balance: { increment } } }) => {
        balance += increment;
        return { balance };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };
  return { service: new CoinBountiesService(prisma as never), getBalance: () => balance };
}

describe('CoinBountiesService', () => {
  it('computes Monday-aligned IST weekly window', () => {
    const win = currentIstWeekWindow(new Date('2026-12-30T06:00:00Z'));
    expect(win.weekKey).toBe('2026-12-28');
    expect(win.endsAt.getTime() - win.startsAt.getTime()).toBe(7 * 86_400_000);
  });

  it('rejects incomplete or duplicate bounty claims and credits completed ones', async () => {
    const { service, getBalance } = makeMocks({ played: 1, predictions: 3, chats: 1 });
    const list = await service.getWeeklyBounties('u1');
    expect(list.data.bounties.find((b) => b.key === 'PLAY_2_MATCHES')?.canClaim).toBe(false);
    expect(list.data.bounties.find((b) => b.key === 'MAKE_3_PREDICTIONS')?.canClaim).toBe(true);

    await expect(service.claimBounty('u1', 'PLAY_2_MATCHES')).rejects.toBeInstanceOf(BadRequestException);
    const claimed = await service.claimBounty('u1', 'MAKE_3_PREDICTIONS');
    expect(claimed.data.rewardCoins).toBe(20);
    expect(getBalance()).toBe(30);
    await expect(service.claimBounty('u1', 'MAKE_3_PREDICTIONS')).rejects.toBeInstanceOf(ConflictException);
  });
});
