import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { LeagueChatService } from './league-chat.service.js';

const LEAGUE_ID = '22222222-2222-2222-2222-222222222222';
const MSG_ID = '33333333-3333-3333-3333-333333333333';

function makeMocks(opts?: { isMember?: boolean; isAdmin?: boolean; recentCount?: number; muted?: string[] }) {
  const prisma = {
    league: { findUnique: vi.fn().mockResolvedValue({ id: LEAGUE_ID, name: 'Pro League', creatorUserId: 'owner' }) },
    leagueMember: {
      findUnique: vi.fn().mockResolvedValue(opts?.isMember === false ? null : { id: 'm1' }),
      findMany: vi.fn().mockResolvedValue([{ userId: 'u2' }]),
    },
    arenaPlayerMute: {
      findMany: vi.fn().mockResolvedValue((opts?.muted ?? []).map((mutedUserId) => ({ mutedUserId }))),
    },
    leagueChatMessage: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: MSG_ID,
          senderUserId: 'u2',
          body: 'GG everyone',
          reportedAt: null,
          createdAt: new Date(),
          sender: { id: 'u2', fullName: 'Bob', player: { identity: { inGameName: 'BobFC' } } },
        },
        {
          id: '44444444-4444-4444-4444-444444444444',
          senderUserId: 'muted-1',
          body: 'spam',
          reportedAt: null,
          createdAt: new Date(),
          sender: { id: 'muted-1', fullName: 'Muted', player: null },
        },
      ]),
      count: vi.fn().mockResolvedValue(opts?.recentCount ?? 0),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        id: 'new-msg',
        senderUserId: data.senderUserId,
        body: data.body,
        createdAt: new Date(),
        sender: { id: data.senderUserId, fullName: 'Alice', player: null },
      })),
      findFirst: vi.fn().mockResolvedValue({ id: MSG_ID, senderUserId: 'u2' }),
      update: vi.fn().mockResolvedValue({ id: MSG_ID }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'a1' }) },
    $transaction: vi.fn().mockImplementation(async (ops) => Promise.all(ops)),
  };
  const authorization = { isLeagueAdmin: vi.fn().mockResolvedValue(Boolean(opts?.isAdmin)) };
  const notifications = { createForUser: vi.fn().mockResolvedValue(undefined) };
  return { service: new LeagueChatService(prisma as never, authorization as never, notifications as never), prisma };
}

describe('LeagueChatService', () => {
  it('blocks non-members and non-admins', async () => {
    const { service } = makeMocks({ isMember: false, isAdmin: false });
    await expect(service.listMessages('outsider', LEAGUE_ID)).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('filters muted senders, enforces rate limits and audits reports', async () => {
    const { service, prisma } = makeMocks({ muted: ['muted-1'] });
    const list = await service.listMessages('u1', LEAGUE_ID);
    expect(list.data.messages).toHaveLength(1);
    expect(list.data.messages[0].senderName).toBe('BobFC');

    await expect(service.deleteMessage('u1', LEAGUE_ID, MSG_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.reportMessage('u2', LEAGUE_ID, MSG_ID, {})).rejects.toBeInstanceOf(BadRequestException);
    const rep = await service.reportMessage('u1', LEAGUE_ID, MSG_ID, { reason: 'abuse' });
    expect(rep.data.reported).toBe(true);
    expect(prisma.auditLog.create).toHaveBeenCalled();

    const { service: limited } = makeMocks({ recentCount: 10 });
    await expect(limited.sendMessage('u1', LEAGUE_ID, { body: 'hi' })).rejects.toBeInstanceOf(HttpException);
  });

  it('attaches senderChatFlair and batched senderPrestige cleanly', async () => {
    const { service, prisma } = makeMocks();
    Object.assign(prisma, {
      ballonSeason: { groupBy: vi.fn().mockResolvedValue([]) },
      ballonFinalRanking: { groupBy: vi.fn().mockResolvedValue([]) },
      achievement: {
        groupBy: vi.fn().mockResolvedValue([{ userId: 'u2', type: 'TOURNAMENT_CHAMPION', _count: { _all: 1 } }]),
      },
    });
    prisma.leagueChatMessage.findMany.mockResolvedValueOnce([
      {
        id: MSG_ID,
        senderUserId: 'u2',
        body: 'GG everyone',
        reportedAt: null,
        createdAt: new Date(),
        sender: {
          id: 'u2',
          fullName: 'Bob',
          rewardWallet: { chatFlair: 'FLAIR_SKY_GLOW' },
          player: { identity: { inGameName: 'BobFC' } },
        },
      },
    ]);
    const list = await service.listMessages('u1', LEAGUE_ID);
    expect(list.data.messages[0]).toMatchObject({
      senderChatFlair: 'FLAIR_SKY_GLOW',
      senderPrestige: { tier: 'CHAMPION', badges: [expect.objectContaining({ id: 'TOURNAMENT_CHAMPION' })] },
    });
  });
});
