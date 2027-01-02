import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException, HttpException } from '@nestjs/common';
import { MatchChatService } from './match-chat.service.js';

function createMocks(overrides?: { recentCount?: number; status?: string; role?: string; muted?: string[] }) {
  const match = {
    id: 'm1',
    status: overrides?.status ?? 'SCHEDULED',
    tournamentId: 't1',
    tournament: { id: 't1', name: 'ULC', leagueId: 'l1', league: { creatorUserId: 'creator' } },
    fixture: {
      homeRegistration: { entryName: 'MC', members: [{ userId: 'home-1' }, { userId: 'home-2' }] },
      awayRegistration: { entryName: 'PSG', members: [{ userId: 'away-1' }] },
    },
  };
  const prisma = {
    match: { findUnique: vi.fn().mockResolvedValue(match) },
    user: { findUnique: vi.fn().mockResolvedValue({ role: overrides?.role ?? 'PLAYER' }) },
    leagueAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
    tournamentAdmin: { findUnique: vi.fn().mockResolvedValue(null) },
    arenaPlayerMute: { findMany: vi.fn().mockResolvedValue((overrides?.muted ?? []).map((mutedUserId) => ({ mutedUserId }))) },
    matchChatMessage: {
      findMany: vi.fn().mockResolvedValue([
        {
          id: 'msg-1',
          senderUserId: 'away-1',
          senderSide: 'AWAY',
          body: 'Ready now?',
          reportedAt: null,
          createdAt: new Date('2026-12-30T00:00:00Z'),
          sender: { id: 'away-1', fullName: 'Abuu', player: { identity: { inGameName: 'Abuu07' } } },
        },
        {
          id: 'msg-2',
          senderUserId: 'muted-user',
          senderSide: 'AWAY',
          body: 'hidden',
          reportedAt: null,
          createdAt: new Date('2026-12-30T00:01:00Z'),
          sender: { id: 'muted-user', fullName: 'Muted', player: null },
        },
      ]),
      count: vi.fn().mockResolvedValue(overrides?.recentCount ?? 0),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        id: 'msg-new',
        senderUserId: data.senderUserId,
        senderSide: data.senderSide,
        body: data.body,
        createdAt: new Date('2026-12-30T00:02:00Z'),
        sender: { id: data.senderUserId, fullName: 'Alwin', player: { identity: { inGameName: 'ALWIN' } } },
      })),
      findFirst: vi.fn().mockResolvedValue({ id: 'msg-1', senderUserId: 'away-1' }),
      update: vi.fn().mockResolvedValue({ id: 'msg-1' }),
    },
    auditLog: { create: vi.fn().mockResolvedValue({ id: 'a1' }) },
    $transaction: vi.fn().mockImplementation(async (ops) => Promise.all(ops)),
  };
  const realtime = { publish: vi.fn() };
  const notifications = { createForUser: vi.fn().mockResolvedValue(undefined) };
  const service = new MatchChatService(prisma as never, realtime as never, notifications as never);
  return { service, prisma, realtime, notifications };
}

describe('MatchChatService', () => {
  it('blocks non-participants and non-admins from reading or sending', async () => {
    const { service } = createMocks();
    await expect(service.listMessages('stranger', 'm1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.sendMessage('stranger', 'm1', { body: 'Hi' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('filters out muted users and marks delete/report flags accurately', async () => {
    const { service } = createMocks({ muted: ['muted-user'] });
    const res = await service.listMessages('home-1', 'm1');
    expect(res.data.mySide).toBe('HOME');
    expect(res.data.messages).toHaveLength(1);
    expect(res.data.messages[0]).toMatchObject({ id: 'msg-1', senderName: 'Abuu07', canDelete: false, canReport: true });
  });

  it('publishes SSE event and notifies opposing side when a message is sent', async () => {
    const { service, realtime, notifications } = createMocks();
    const res = await service.sendMessage('home-1', 'm1', { body: '  Match ippo aadalam?  ' });
    expect(res.data.message.body).toBe('Match ippo aadalam?');
    expect(realtime.publish).toHaveBeenCalledWith('m1', 'chat_message', { messageId: 'msg-new', senderSide: 'HOME' });
    expect(notifications.createForUser).toHaveBeenCalledWith('away-1', expect.objectContaining({
      type: 'MATCH_REMINDER',
      href: '/matches/m1',
    }));
  });

  it('enforces per-user rate limit and rejects empty or oversized messages', async () => {
    const { service } = createMocks({ recentCount: 10 });
    await expect(service.sendMessage('home-1', 'm1', { body: 'spam' })).rejects.toBeInstanceOf(HttpException);
    const { service: okService } = createMocks();
    await expect(okService.sendMessage('home-1', 'm1', { body: '   ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(okService.sendMessage('home-1', 'm1', { body: 'x'.repeat(401) })).rejects.toBeInstanceOf(BadRequestException);
  });

  it('restricts delete to author or admin and audits reports cleanly', async () => {
    const { service, prisma, realtime } = createMocks();
    await expect(service.deleteMessage('home-1', 'm1', 'msg-1')).rejects.toBeInstanceOf(ForbiddenException);
    await service.deleteMessage('away-1', 'm1', 'msg-1');
    expect(realtime.publish).toHaveBeenCalledWith('m1', 'chat_message_deleted', { messageId: 'msg-1' });
    await expect(service.reportMessage('away-1', 'm1', 'msg-1', {})).rejects.toBeInstanceOf(BadRequestException);
    await service.reportMessage('home-1', 'm1', 'msg-1', { reason: 'Abusive text' });
    expect(prisma.auditLog.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ action: 'MATCH_CHAT_MESSAGE_REPORTED', targetId: 'msg-1' }),
    }));
  });

  it('skips Match Chat notification for recipients who muted the sender', async () => {
    const { service, prisma, notifications } = createMocks();
    prisma.arenaPlayerMute.findMany.mockResolvedValueOnce([{ userId: 'away-1' }]);
    await service.sendMessage('home-1', 'm1', { body: 'Ping' });
    expect(notifications.createForUser).not.toHaveBeenCalled();
  });

  it('attaches senderChatFlair and batched senderPrestige cleanly', async () => {
    const { service, prisma } = createMocks();
    Object.assign(prisma, {
      ballonSeason: {
        groupBy: vi.fn().mockResolvedValue([{ finalWinnerUserId: 'away-1', _count: { _all: 1 } }]),
      },
      ballonFinalRanking: { groupBy: vi.fn().mockResolvedValue([]) },
      achievement: { groupBy: vi.fn().mockResolvedValue([]) },
    });
    prisma.matchChatMessage.findMany.mockResolvedValueOnce([
      {
        id: 'msg-1',
        senderUserId: 'away-1',
        senderSide: 'AWAY',
        body: 'Ready now?',
        reportedAt: null,
        createdAt: new Date('2026-12-30T00:00:00Z'),
        sender: {
          id: 'away-1',
          fullName: 'Abuu',
          rewardWallet: { chatFlair: 'FLAIR_GOLD_RING' },
          player: { identity: { inGameName: 'Abuu07' } },
        },
      },
    ]);
    const list = await service.listMessages('home-1', 'm1');
    expect(list.data.messages[0]).toMatchObject({
      senderChatFlair: 'FLAIR_GOLD_RING',
      senderPrestige: { tier: 'LEGEND', badges: [expect.objectContaining({ id: 'BALLON_WINNER' })] },
    });
  });
});
