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
});
