import { describe, it, expect, vi } from 'vitest';
import { NotificationsService } from './notifications.service.js';
import type { PrismaService } from '../database/prisma.service.js';

function setup() {
  const rows = Array.from({ length: 100 }, (_, i) => ({ id: `n-${i}`, title: 'Match result', message: 'Your fixture result is available.', href: `/matches/${i}`, userId: 'alice' }));
  const prisma = {
    notification: { findMany: vi.fn().mockResolvedValue(rows), count: vi.fn().mockResolvedValue(7) },
    $transaction: vi.fn((queries: Promise<unknown>[]) => Promise.all(queries)),
  };
  const service = new NotificationsService(prisma as unknown as PrismaService);
  const sync = vi.spyOn(service, 'syncForUser').mockResolvedValue(undefined);
  return { service, prisma, sync };
}

describe('notification badge query budget', () => {
  it('syncs and counts only the authenticated user without fetching inbox rows', async () => {
    const { service, prisma, sync } = setup();
    expect(await service.getNotifications('alice', true)).toEqual({ success: true, data: { unreadCount: 7 }, error: null });
    expect(sync).toHaveBeenCalledWith('alice');
    expect(prisma.notification.count).toHaveBeenCalledWith({ where: { userId: 'alice', readAt: null } });
    expect(prisma.notification.findMany).not.toHaveBeenCalled();
    expect(prisma.$transaction).not.toHaveBeenCalled();
  });

  it('preserves the old inbox contract and measures serialized payload reduction', async () => {
    const { service, prisma } = setup();
    const full = await service.getNotifications('alice');
    const summary = await service.getNotifications('alice', true);
    expect(full.data).toHaveProperty('notifications');
    expect(prisma.notification.findMany).toHaveBeenCalledWith({ where: { userId: 'alice' }, orderBy: { eventAt: 'desc' }, take: 100 });
    const before = Buffer.byteLength(JSON.stringify(full));
    const after = Buffer.byteLength(JSON.stringify(summary));
    expect(after).toBeLessThan(before / 10);
    console.info(`Synthetic 100-record inbox: ${before} -> ${after} bytes; post-sync queries: 2 -> 1`);
  });

  it('does not return a stale count when synchronization fails', async () => {
    const { service, prisma, sync } = setup();
    sync.mockRejectedValueOnce(new Error('synthetic sync failure'));
    await expect(service.getNotifications('alice', true)).rejects.toThrow('synthetic sync failure');
    expect(prisma.notification.count).not.toHaveBeenCalled();
  });
});

describe('concurrent notification synchronization', () => {
  it('shares overlapping work per user, never between accounts, and releases failures', async () => {
    const service = new NotificationsService({} as PrismaService);
    let finish!: () => void;
    const work = vi.spyOn(service as unknown as { synchronizeForUser(id: string): Promise<void> }, 'synchronizeForUser')
      .mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const first = service.syncForUser('alice');
    const second = service.syncForUser('alice');
    expect(second).toBe(first);
    expect(work).toHaveBeenCalledTimes(1);
    finish();
    await first;
    work.mockResolvedValue(undefined);
    await Promise.all([service.syncForUser('alice'), service.syncForUser('bob')]);
    expect(work).toHaveBeenCalledTimes(3);
    work.mockRejectedValueOnce(new Error('temporary'));
    await expect(service.syncForUser('alice')).rejects.toThrow('temporary');
    await service.syncForUser('alice');
    expect(work).toHaveBeenCalledTimes(5);
  });
});


describe('immediate League join notifications', () => {
  it('creates an alert for the league owner and assigned admins when a request is submitted', async () => {
    const application = {
      id: 'application-1',
      leagueId: 'league-1',
      userId: 'player-1',
      status: 'PENDING',
      createdAt: new Date('2026-12-06T10:00:00.000Z'),
      updatedAt: new Date('2026-12-06T10:00:00.000Z'),
      league: { name: 'Chennai League', creatorUserId: 'owner-1' },
      user: { fullName: 'Player Name', player: { identity: { inGameName: 'Player' } } },
    };
    const prisma = {
      leagueApplication: { findUnique: vi.fn().mockResolvedValue(application) },
      leagueAdmin: { findMany: vi.fn().mockResolvedValue([{ userId: 'admin-1' }]) },
      user: { findUnique: vi.fn().mockResolvedValue({ notificationPreferences: {} }) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      pushDelivery: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
    };
    const service = new NotificationsService(prisma as unknown as PrismaService);

    await service.notifyLeagueJoinRequest('application-1');

    expect(prisma.notification.upsert).toHaveBeenCalledTimes(2);
    expect(prisma.notification.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { dedupeKey: 'owner-1:league-join-request:application-1' },
      create: expect.objectContaining({
        userId: 'owner-1',
        type: 'LEAGUE_JOIN_REQUESTED',
        message: 'Player wants to join Chennai League.',
      }),
    }));
    expect(prisma.notification.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { dedupeKey: 'admin-1:league-join-request:application-1' },
      create: expect.objectContaining({ userId: 'admin-1', type: 'LEAGUE_JOIN_REQUESTED' }),
    }));
  });
});

describe('batched notification synchronization', () => {
  it('reads preferences once, skips unchanged alerts, and batch-inserts new alerts with createMany', async () => {
    const eventAt = new Date('2026-12-08T10:00:00.000Z');
    const prisma = {
      ...Object.fromEntries([
        'leagueApplication', 'leagueMember', 'tournament', 'tournamentRegistration',
        'fixture', 'matchDispute', 'achievement',
      ].map((model) => [model, { findMany: vi.fn().mockResolvedValue([]) }])),
      leagueAdmin: { findMany: vi.fn().mockResolvedValue([]) },
      resultSubmission: { findMany: vi.fn().mockResolvedValue([]) },
      seasonalAward: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'award-existing', title: 'Golden Boot', seasonId: 'season-1', awardedAt: eventAt },
          { id: 'award-new', title: 'MVP', seasonId: 'season-1', awardedAt: eventAt },
        ]),
      },
      ballonSeason: { findMany: vi.fn().mockResolvedValue([{ id: 'season-1', name: 'Season 1' }]) },
      user: { findUnique: vi.fn().mockResolvedValue({ notificationPreferences: {} }) },
      notification: {
        findMany: vi.fn().mockResolvedValue([
          {
            dedupeKey: 'alice:seasonal-award:award-existing',
            title: 'Seasonal Award Received',
            message: 'Golden Boot — Season 1',
            href: '/awards',
            eventAt,
          },
        ]),
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        upsert: vi.fn().mockResolvedValue({}),
      },
    };
    const service = new NotificationsService(prisma as unknown as PrismaService);
    await service.syncForUser('alice');

    expect(prisma.user.findUnique).toHaveBeenCalledTimes(1);
    expect(prisma.notification.createMany).toHaveBeenCalledTimes(1);
    expect(prisma.notification.createMany).toHaveBeenCalledWith({
      data: [expect.objectContaining({ userId: 'alice', dedupeKey: 'alice:seasonal-award:award-new' })],
      skipDuplicates: true,
    });
    expect(prisma.notification.upsert).not.toHaveBeenCalled();
  });
});
