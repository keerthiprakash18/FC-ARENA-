import { describe, expect, it, vi } from 'vitest';
import { FcMobileService } from './fc-mobile.service.js';
import { FcMobileSyncService } from './fc-mobile-sync.service.js';
import { computeSourceHash, RENDERZ_REDEEM_URL } from './fc-mobile-policy.js';

function makeNotifications() {
  return {
    createForUser: vi.fn().mockResolvedValue(undefined),
  };
}

describe('FcMobileService & FcMobileSyncService redeem-code reliability', () => {
  it('publishes redeem codes live immediately when SUPER_ADMIN submits via suggest()', async () => {
    const prisma = {
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'item-1', ...data })),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([{ id: 'u-1' }, { id: 'u-2' }]),
      },
    };
    const notifications = makeNotifications();
    const sync = { setCacheInvalidator: vi.fn(), runSync: vi.fn() };
    const service = new FcMobileService(prisma as never, sync as never, notifications as never);

    const res = await service.suggest(
      'admin-1',
      {
        title: 'winter wonder',
        type: 'REDEEM_CODE',
        summary: 'Free reward pack',
        redeemCode: 'footballdrop',
      },
      'SUPER_ADMIN',
    );

    expect(prisma.fcMobileItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          title: 'FOOTBALLDROP',
          type: 'REDEEM_CODE',
          redeemCode: 'FOOTBALLDROP',
          status: 'PUBLISHED',
          confidence: 'CONFIRMED',
        }),
      }),
    );
    expect(res.data).toMatchObject({ status: 'PUBLISHED', redeemCode: 'FOOTBALLDROP', notifiedCount: 2 });
    expect(notifications.createForUser).toHaveBeenCalledTimes(2);
    expect(notifications.createForUser).toHaveBeenCalledWith(
      'u-1',
      expect.objectContaining({ dedupeKey: 'fc-mobile-code:item-1' }),
    );
  });

  it('promotes an existing DRAFT tip when SUPER_ADMIN submits the same redeem code', async () => {
    const prisma = {
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'draft-1',
          status: 'DRAFT',
          title: 'winter wonder',
          type: 'REDEEM_CODE',
          redeemCode: 'FOOTBALLDROP',
          startsAt: null,
          sourceLabel: 'Community Tip',
        }),
        update: vi.fn().mockImplementation(async ({ data }) => ({ id: 'draft-1', ...data })),
      },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'u-1' }]) },
    };
    const notifications = makeNotifications();
    const service = new FcMobileService(
      prisma as never,
      { setCacheInvalidator: vi.fn(), runSync: vi.fn() } as never,
      notifications as never,
    );

    const res = await service.suggest(
      'admin-1',
      {
        title: 'winter wonder',
        type: 'REDEEM_CODE',
        summary: 'Free reward pack',
        redeemCode: 'FOOTBALLDROP',
      },
      'SUPER_ADMIN',
    );

    expect(prisma.fcMobileItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'draft-1' },
        data: expect.objectContaining({
          title: 'FOOTBALLDROP',
          status: 'PUBLISHED',
          confidence: 'CONFIRMED',
        }),
      }),
    );
    expect(res.data).toMatchObject({ status: 'PUBLISHED', promoted: true, notifiedCount: 1 });
  });

  it('keeps regular player suggest() submissions queued as DRAFT', async () => {
    const prisma = {
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }) => ({ id: 'draft-2', ...data })),
      },
      user: { findMany: vi.fn() },
    };
    const notifications = makeNotifications();
    const service = new FcMobileService(
      prisma as never,
      { setCacheInvalidator: vi.fn(), runSync: vi.fn() } as never,
      notifications as never,
    );

    const res = await service.suggest(
      'player-1',
      {
        title: 'winter wonder',
        type: 'REDEEM_CODE',
        summary: 'Saw this code online',
        redeemCode: 'FOOTBALLDROP',
      },
      'PLAYER',
    );

    expect(prisma.fcMobileItem.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: 'DRAFT', confidence: 'RUMOR', sourceLabel: 'Community Tip' }),
      }),
    );
    expect(res.data).toMatchObject({ status: 'DRAFT', notifiedCount: 0 });
    expect(notifications.createForUser).not.toHaveBeenCalled();
  });

  it('promotes DRAFT and notifies players when adminUpdateStatus publishes a redeem code', async () => {
    const prisma = {
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'draft-9',
          status: 'DRAFT',
          type: 'REDEEM_CODE',
          title: 'winter wonder',
          redeemCode: 'FOOTBALLDROP',
          startsAt: null,
        }),
        update: vi.fn().mockImplementation(async ({ data }) => ({
          id: 'draft-9',
          type: 'REDEEM_CODE',
          redeemCode: 'FOOTBALLDROP',
          ...data,
        })),
      },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'u-1' }]) },
    };
    const notifications = makeNotifications();
    const service = new FcMobileService(
      prisma as never,
      { setCacheInvalidator: vi.fn(), runSync: vi.fn() } as never,
      notifications as never,
    );

    const res = await service.adminUpdateStatus('draft-9', 'PUBLISHED');
    expect(prisma.fcMobileItem.update).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'draft-9' },
        data: expect.objectContaining({ status: 'PUBLISHED', title: 'FOOTBALLDROP' }),
      }),
    );
    expect(res.data).toMatchObject({ status: 'PUBLISHED', notifiedCount: 1 });
    expect(notifications.createForUser).toHaveBeenCalledTimes(1);
  });

  it('promotes a DRAFT redeem code automatically during runSync when RenderZ lists it active', async () => {
    const renderzHtml = `
      <script type="application/ld+json">
      {"@context":"https://schema.org","@graph":[{"@type":"ItemList","name":"Active Redeem Codes","itemListElement":[
        {"@type":"ListItem","position":1,"name":"FOOTBALLDROP","description":"Free in-game rewards"}
      ]}]}
      </script>
      <div><span>FOOTBALLDROP</span><span>Released 31 Dec</span></div>
    `;
    const draftHash = computeSourceHash(RENDERZ_REDEEM_URL, 'FOOTBALLDROP', 'FOOTBALLDROP');
    const prisma = {
      fcMobileSyncRun: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: 'run-1' }),
        update: vi.fn().mockResolvedValue({ id: 'run-1' }),
      },
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'draft-fb',
          status: 'DRAFT',
          confidence: 'RUMOR',
          keyRewards: [],
          startsAt: null,
          sourceLabel: 'Community Tip',
        }),
        update: vi.fn().mockResolvedValue({
          id: 'draft-fb',
          type: 'REDEEM_CODE',
          redeemCode: 'FOOTBALLDROP',
          status: 'PUBLISHED',
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
        create: vi.fn(),
      },
      fcMobileReminder: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([{ id: 'u-1' }]) },
    };
    const notifications = makeNotifications();
    const sync = new FcMobileSyncService(prisma as never, notifications as never);
    const fetchSpy = vi.spyOn(sync as never, 'fetchText' as never).mockImplementation(async (url: string) => {
      if (url === RENDERZ_REDEEM_URL) return renderzHtml;
      return '';
    });

    try {
      const result = await sync.runSync('SCHEDULED', 'CODES');
      expect(result).toMatchObject({ skipped: false, mode: 'CODES', publishedCount: 1 });
      expect(prisma.fcMobileItem.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'draft-fb' },
          data: expect.objectContaining({
            title: 'FOOTBALLDROP',
            status: 'PUBLISHED',
            sourceLabel: 'RenderZ',
          }),
        }),
      );
      expect(prisma.fcMobileItem.findUnique).toHaveBeenCalledWith(
        expect.objectContaining({ where: { sourceHash: draftHash } }),
      );
      expect(notifications.createForUser).toHaveBeenCalledTimes(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it('vote() rejects non-PUBLISHED items and never auto-expires non-REDEEM_CODE items', async () => {
    const draftItem = { id: 'i-draft', status: 'DRAFT', type: 'REDEEM_CODE', votesWorked: 0, votesExpired: 0 };
    const officialEvent = { id: 'i-event', status: 'PUBLISHED', type: 'LIVE', confidence: 'CONFIRMED', votesWorked: 0, votesExpired: 4 };
    const tx: any = {
      fcMobileItem: {
        findUnique: vi.fn().mockResolvedValueOnce(draftItem).mockResolvedValueOnce(officialEvent),
        update: vi.fn().mockResolvedValue({ votesWorked: 0, votesExpired: 5 }),
      },
      fcMobileItemVote: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({}),
      },
    };
    const prisma: any = { $transactionWithRetry: vi.fn(async (fn: any) => fn(tx)) };
    const service = new FcMobileService(prisma, { setCacheInvalidator: vi.fn() } as never, makeNotifications() as never);

    await expect(service.vote('u-1', 'i-draft', 'EXPIRED')).rejects.toThrow(/could not be found/i);
    const res = await service.vote('u-1', 'i-event', 'EXPIRED');
    expect(res.data.hidden).toBe(false);
    expect(tx.fcMobileItem.update).toHaveBeenCalledTimes(1);
  });

  it('adminCreate() rejects invalid ISO dates and startsAt > endsAt', async () => {
    const service = new FcMobileService({} as never, { setCacheInvalidator: vi.fn() } as never, makeNotifications() as never);
    const base = {
      title: 'Test Event',
      type: 'LIVE' as const,
      confidence: 'CONFIRMED' as const,
      summary: 'Summary',
      sourceLabel: 'EA',
      sourceUrl: 'https://www.ea.com/games/ea-sports-fc/fc-mobile',
    };
    await expect(service.adminCreate({ ...base, startsAt: 'not-a-date' })).rejects.toThrow(/valid ISO date/i);
    await expect(
      service.adminCreate({ ...base, startsAt: '2026-12-20T00:00:00Z', endsAt: '2026-12-10T00:00:00Z' }),
    ).rejects.toThrow(/on or before end date/i);
  });

  it('listPlayers() serves stale cache immediately and refreshes in background', async () => {
    const service = new FcMobileService({} as never, { setCacheInvalidator: vi.fn() } as never, makeNotifications() as never);
    (service as any).playersCache = {
      expiresAt: Date.now() - 10_000,
      updatedAt: '2026-12-01T00:00:00.000Z',
      programs: [{ name: 'TOTY', slug: 'toty', count: 1 }],
      players: [{ id: 'p1', name: 'Messi', rating: 105, position: 'RW', program: 'TOTY', programSlug: 'toty' }],
    };
    let resolveRefresh!: () => void;
    const refreshSpy = vi.spyOn(service as any, 'refreshPlayersCache').mockImplementation(
      () => new Promise((resolve) => {
        resolveRefresh = () => resolve((service as any).playersCache);
      }),
    );

    const res = await service.listPlayers();
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(res.data.total).toBe(1);
    expect(res.data.players[0].name).toBe('Messi');
    resolveRefresh();
    refreshSpy.mockRestore();
  });
});
