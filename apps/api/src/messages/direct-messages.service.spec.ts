import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DirectMessagesService } from './direct-messages.service.js';

const PEER_ID = '55555555-5555-5555-5555-555555555555';
const MSG_ID = '66666666-6666-6666-6666-666666666666';

function makeMocks(opts?: { blocked?: boolean }) {
  const prisma = {
    user: {
      findUnique: vi.fn().mockResolvedValue({
        id: PEER_ID,
        fullName: 'Peer',
        status: 'ACTIVE',
        player: { playerCode: 'FCA-P-2', profileImageUrl: null, identity: { inGameName: 'PeerFC' } },
      }),
    },
    auditLog: {
      findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
        if (opts?.blocked && where.actorUserId === PEER_ID && where.targetId === 'u1') {
          return { action: 'USER_BLOCKED' };
        }
        return null;
      }),
      findMany: vi.fn().mockResolvedValue(
        opts?.blocked ? [{ actorUserId: PEER_ID, targetId: 'u1', action: 'USER_BLOCKED' }] : [],
      ),
      create: vi.fn().mockResolvedValue({ id: 'a1' }),
    },
    directMessage: {
      count: vi.fn().mockResolvedValue(0),
      findMany: vi.fn().mockResolvedValue([]),
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      create: vi.fn().mockImplementation(async ({ data }) => ({
        id: MSG_ID,
        senderUserId: data.senderUserId,
        recipientUserId: data.recipientUserId,
        body: data.body,
        createdAt: new Date(),
        sender: { id: data.senderUserId, fullName: 'Me', player: null },
      })),
      findFirst: vi.fn().mockResolvedValue({ id: MSG_ID, senderUserId: PEER_ID }),
      update: vi.fn().mockResolvedValue({ id: MSG_ID }),
    },
    $transaction: vi.fn().mockImplementation(async (ops) => Promise.all(ops)),
  };
  const notifications = { createForUser: vi.fn().mockResolvedValue(undefined) };
  return { service: new DirectMessagesService(prisma as never, notifications as never), prisma, notifications };
}

describe('DirectMessagesService', () => {
  it('blocks self-DMs and bidirectional blocked accounts', async () => {
    const { service } = makeMocks();
    await expect(service.sendMessage('u1', 'u1', { body: 'hi' })).rejects.toBeInstanceOf(BadRequestException);

    const { service: blockedSvc } = makeMocks({ blocked: true });
    await expect(blockedSvc.sendMessage('u1', PEER_ID, { body: 'hi' })).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('sends DMs, notifies recipient, marks read on fetch, and restricts delete/report', async () => {
    const { service, prisma, notifications } = makeMocks();
    const sent = await service.sendMessage('u1', PEER_ID, { body: 'Ready for match?' });
    expect(sent.data.message.body).toBe('Ready for match?');
    expect(notifications.createForUser).toHaveBeenCalledWith(PEER_ID, expect.objectContaining({
      href: '/messages?peer=u1',
    }));
    await service.listConversation('u1', PEER_ID);
    expect(prisma.directMessage.updateMany).toHaveBeenCalled();
    await expect(service.deleteMessage('u1', MSG_ID)).rejects.toBeInstanceOf(ForbiddenException);
    const rep = await service.reportMessage('u1', MSG_ID, { reason: 'spam' });
    expect(rep.data.reported).toBe(true);
  });

  it('respects arenaPlayerMute in notifications, unread counts, and scopes searchPlayers by league', async () => {
    const { service, prisma, notifications } = makeMocks();
    Object.assign(prisma, {
      arenaPlayerMute: {
        findMany: vi.fn().mockResolvedValue([{ mutedUserId: 'muted-1' }]),
        findFirst: vi.fn().mockResolvedValue({ mutedUserId: 'u1' }),
      },
      leagueMember: {
        findMany: vi.fn().mockResolvedValue([{ leagueId: 'league-1' }]),
      },
      directMessage: {
        ...prisma.directMessage,
        groupBy: vi.fn().mockResolvedValue([]),
      },
    });
    const prismaAny = prisma as any;
    prismaAny.user.findMany = vi.fn().mockResolvedValue([]);
    prismaAny.user.findUnique.mockResolvedValueOnce({ id: PEER_ID, fullName: 'Peer', status: 'ACTIVE', player: null });

    await service.sendMessage('u1', PEER_ID, { body: 'Muted alert' });
    expect(notifications.createForUser).not.toHaveBeenCalled();

    await service.getUnreadCount('u1');
    expect(prisma.directMessage.count).toHaveBeenCalledWith({
      where: {
        recipientUserId: 'u1',
        deletedAt: null,
        readAt: null,
        senderUserId: { notIn: ['muted-1'] },
      },
    });

    // listThreads also excludes muted senders from totalUnread
    await service.listThreads('u1');
    expect(prisma.directMessage.count).toHaveBeenLastCalledWith({
      where: {
        recipientUserId: 'u1',
        deletedAt: null,
        readAt: null,
        senderUserId: { notIn: ['muted-1'] },
      },
    });

    // searchPlayers keeps league filter when query q is passed
    prismaAny.user.findUnique.mockResolvedValueOnce({ role: 'USER' });
    await service.searchPlayers('u1', 'abc');
    expect(prismaAny.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        leagueMemberships: { some: { leagueId: { in: ['league-1'] } } },
      }),
    }));

    // non-SUPER_ADMIN with 0 leagues receives empty list even with query q
    prismaAny.user.findMany.mockClear();
    prismaAny.user.findUnique.mockResolvedValueOnce({ role: 'USER' });
    prismaAny.leagueMember.findMany.mockResolvedValueOnce([]);
    const empty = await service.searchPlayers('loner', 'abc');
    expect(empty.data.players).toEqual([]);
    expect(prismaAny.user.findMany).not.toHaveBeenCalled();
  });

  it('checks each block direction independently via findFirst and avoids overwriting reportedAt on repeat reports', async () => {
    const { service, prisma } = makeMocks();
    prisma.auditLog.findFirst
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce({ action: 'USER_BLOCKED' });
    await expect(service.sendMessage('u1', PEER_ID, { body: 'still blocked' })).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.auditLog.findFirst).toHaveBeenCalledTimes(2);

    prisma.directMessage.findFirst.mockResolvedValueOnce({
      id: MSG_ID,
      senderUserId: PEER_ID,
      reportedAt: new Date('2027-01-01T00:00:00Z'),
    } as never);
    prisma.directMessage.update.mockClear();
    prisma.auditLog.create.mockClear();
    const res = await service.reportMessage('u1', MSG_ID, { reason: 'spam again' });
    expect(res.data.reported).toBe(true);
    expect(prisma.directMessage.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.create).not.toHaveBeenCalled();
  });
});
