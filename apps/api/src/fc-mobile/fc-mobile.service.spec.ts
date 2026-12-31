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
});
