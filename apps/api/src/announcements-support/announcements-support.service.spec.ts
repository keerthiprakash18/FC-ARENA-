import { describe, expect, it, vi } from 'vitest';
import { AnnouncementsSupportService } from './announcements-support.service.js';

function prismaMock() {
  return {
    user: { findUnique: vi.fn() },
    leagueAdmin: { findFirst: vi.fn() },
    announcement: { findMany: vi.fn(), create: vi.fn() },
    supportTicket: { findMany: vi.fn(), findUnique: vi.fn(), create: vi.fn(), update: vi.fn() },
    supportTicketMessage: { create: vi.fn() },
    $transaction: vi.fn(),
  };
}

describe('AnnouncementsSupportService', () => {
  it('does not allow regular users to publish announcements', async () => {
    const prisma = prismaMock();
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.leagueAdmin.findFirst.mockResolvedValue(null);
    const audience = { resolvePublisherScope: vi.fn().mockRejectedValue(new Error('Administrator access required')) };
    const service = new AnnouncementsSupportService(prisma as never, audience as never);

    await expect(service.createAnnouncement('user-1', { title: 'Notice', body: 'A useful announcement.' })).rejects.toThrow('Administrator access required');
    expect(prisma.announcement.create).not.toHaveBeenCalled();
  });

  it('atomically publishes a scoped announcement and queues one alert per enabled recipient', async () => {
    const prisma = prismaMock();
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.leagueAdmin.findFirst.mockResolvedValue({ id: 'admin-1' });
    const created = { id: 'announcement-1', title: 'Notice', body: 'A useful announcement.', publishedAt: new Date() };
    const scoped = Object.assign(prisma, {
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'player-1', notificationPreferences: null }, { id: 'player-2', notificationPreferences: { announcements: false } }, { id: 'admin-1', notificationPreferences: {} }]) },
      announcement: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue(created), update: vi.fn().mockResolvedValue({ ...created, recipientCount: 2 }) },
      notification: { createMany: vi.fn().mockResolvedValue({ count: 2 }) }, auditLog: { create: vi.fn() },
    });
    scoped.$transaction.mockImplementation(async (callback: (tx: unknown) => Promise<unknown>) => callback(scoped));
    const audience = { resolvePublisherScope: vi.fn().mockResolvedValue({ leagueId: 'league-1', tournamentId: 'tournament-1', name: 'Arena Cup' }), recipientWhere: vi.fn().mockReturnValue({ status: 'ACTIVE' }) };
    const service = new AnnouncementsSupportService(scoped as never, audience as never);

    const response = await service.createAnnouncement('organizer-1', { scope: 'TOURNAMENT', tournamentId: 'tournament-1', title: ' Notice ', body: ' A useful announcement. ' });

    expect(response.data.announcement.id).toBe('announcement-1');
    expect(prisma.announcement.create).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ title: 'Notice', body: 'A useful announcement.', createdByUserId: 'organizer-1', leagueId: 'league-1', tournamentId: 'tournament-1' }),
    }));
    expect(response.data.notifiedCount).toBe(2);
    expect(scoped.notification.createMany.mock.calls[0][0].data.map((row: { userId: string }) => row.userId)).toEqual(['player-1', 'admin-1']);
    expect(scoped.notification.createMany.mock.calls[0][0].data[0]).toMatchObject({ type: 'ANNOUNCEMENT_PUBLISHED', href: '/announcements?announcementId=announcement-1', dedupeKey: 'player-1:announcement:announcement-1' });
    expect(scoped.auditLog.create).toHaveBeenCalledTimes(1);
  });

  it('returns only the caller tickets for a regular user', async () => {
    const prisma = prismaMock();
    prisma.user.findUnique.mockResolvedValue({ role: 'USER' });
    prisma.leagueAdmin.findFirst.mockResolvedValue(null);
    prisma.supportTicket.findMany.mockResolvedValue([]);
    const service = new AnnouncementsSupportService(prisma as never, {} as never);

    const response = await service.listTickets('user-1');

    expect(response.data.isManager).toBe(false);
    expect(prisma.supportTicket.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { createdByUserId: 'user-1' } }));
  });
});
