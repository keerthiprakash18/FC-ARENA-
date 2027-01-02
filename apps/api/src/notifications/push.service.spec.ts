import {
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  PushService,
} from './push.service.js';

vi.mock(
  'firebase-admin/app',
  () => ({
    initializeApp:
      vi.fn(),
    cert:
      vi.fn(),
  }),
);

const {
  send,
} =
  vi.hoisted(
    () => ({
      send:
        vi.fn()
          .mockResolvedValue(
            'sent',
          ),
    }),
  );

vi.mock(
  'firebase-admin/messaging',
  () => ({
    getMessaging:
      () => ({
        send,
      }),
  }),
);

describe(
  'Push session and delivery isolation',
  () => {
    it(
      'reports configuration and current-session binding separately',
      async () => {
        const prisma:
          any = {
          pushDevice: {
            count:
              vi.fn()
                .mockResolvedValue(
                  0,
                ),
          },
        };

        const service =
          new PushService(
            prisma,
            {} as any,
          );

        const status =
          await service.status(
            'user',
            'session',
          );

        expect(
          status.data
            .configured,
        ).toBe(
          false,
        );

        expect(
          status.data.bound,
        ).toBe(
          false,
        );
      },
    );

    it(
      'does not register a device when the sender is not configured',
      async () => {
        const service =
          new PushService(
            {} as any,
            {} as any,
          );

        await expect(
          service.register(
            'user',
            'session',
            'token',
          ),
        ).rejects.toThrow(
          'not available',
        );
      },
    );

    it(
      'rejects expired or revoked sessions before persisting a token',
      async () => {
        const prisma:
          any = {
          refreshSession: {
            findFirst:
              vi.fn()
                .mockResolvedValue(
                  null,
                ),
          },
          pushDevice: {
            upsert:
              vi.fn(),
          },
        };

        const service =
          new PushService(
            prisma,
            {} as any,
          );

        (
          service as any
        ).app = {};

        await expect(
          service.register(
            'user',
            'session',
            'token-token-token-token',
          ),
        ).rejects.toThrow(
          'Sign in again',
        );

        expect(
          prisma
            .pushDevice
            .upsert,
        ).not
          .toHaveBeenCalled();
      },
    );

    it(
      'prioritizes a refreshed FCM token for the next worker cycle',
      async () => {
        const prisma:
          any = {
          refreshSession: {
            findFirst:
              vi.fn()
                .mockResolvedValue(
                  {
                    id:
                      'session',
                  },
                ),
          },
          pushDevice: {
            deleteMany:
              vi.fn()
                .mockResolvedValue({
                  count: 0,
                }),
            findUnique:
              vi.fn()
                .mockResolvedValue(
                  null,
                ),
            count:
              vi.fn()
                .mockResolvedValue(
                  0,
                ),
            upsert:
              vi.fn()
                .mockResolvedValue(
                  {},
                ),
          },
        };

        const service =
          new PushService(
            prisma,
            {} as any,
          );

        (
          service as any
        ).app = {};

        await service.register(
          'user',
          'session',
          'token-token-token-token',
        );

        expect(
          prisma
            .pushDevice
            .upsert,
        ).toHaveBeenCalledWith(
          expect.objectContaining({
            create:
              expect.objectContaining({
                lastSyncedAt:
                  new Date(0),
              }),
          }),
        );
      },
    );

    it(
      'does not deliver when consent or session is revoked during sync',
      async () => {
        send.mockClear();

        const device = {
          id: 'device',
          userId:
            'user',
          sessionId:
            'session',
          enabledAt:
            new Date(),
          lastSyncedAt:
            new Date(),
          token:
            'token',
        };

        const prisma:
          any = {
          user: { findUnique: vi.fn().mockResolvedValue({ notificationPreferences: null }) },
          pushDevice: {
            deleteMany:
              vi.fn()
                .mockResolvedValue({
                  count: 0,
                }),
            findMany:
              vi.fn()
                .mockResolvedValue([
                  device,
                ]),
            update:
              vi.fn(),
            findFirst:
              vi.fn()
                .mockResolvedValue(
                  null,
                ),
          },
          notification: {
            findMany:
              vi.fn()
                .mockResolvedValue([
                  {
                    id:
                      'notice',
                  },
                ]),
          },
        };

        const service =
          new PushService(
            prisma,
            {
              syncForUser:
                vi.fn(),
            } as any,
          );

        (
          service as any
        ).app = {};

        await service.tick();

        expect(
          send,
        ).not
          .toHaveBeenCalled();

        expect(
          prisma
            .pushDevice
            .findMany
            .mock
            .calls[0][0]
            .where
            .session
            .revokedAt,
        ).toBeNull();
      },
    );

    it(
      'scopes device disabling to the authenticated owner',
      async () => {
        const prisma:
          any = {
          pushDevice: {
            deleteMany:
              vi.fn()
                .mockResolvedValue({
                  count: 1,
                }),
          },
        };

        await new PushService(
          prisma,
          {} as any,
        ).disable(
          'owner',
          'token',
        );

        expect(
          prisma
            .pushDevice
            .deleteMany,
        ).toHaveBeenCalledWith({
          where: {
            userId:
              'owner',
            token:
              'token',
          },
        });
      },
    );

    it(
      'can disable every device bound to the current refresh session',
      async () => {
        const prisma:
          any = {
          pushDevice: {
            deleteMany:
              vi.fn()
                .mockResolvedValue({
                  count: 2,
                }),
          },
        };

        const result =
          await new PushService(
            prisma,
            {} as any,
          ).disableSession(
            'owner',
            'session',
          );

        expect(
          prisma
            .pushDevice
            .deleteMany,
        ).toHaveBeenCalledWith({
          where: {
            userId:
              'owner',
            sessionId:
              'session',
          },
        });

        expect(
          result.data.removed,
        ).toBe(
          2,
        );
      },
    );

    it(
      'allows device registration when credentials are valid even with worker polling disabled on secondary replicas',
      async () => {
        const previousPushEnabled = process.env.PUSH_ENABLED;
        const previousCreds = process.env.FIREBASE_ADMIN_CREDENTIALS_JSON;
        try {
          process.env.PUSH_ENABLED = 'false';
          process.env.FIREBASE_ADMIN_CREDENTIALS_JSON = JSON.stringify({
            project_id: 'demo-proj',
            client_email: 'push@demo-proj.iam.gserviceaccount.com',
            private_key: '-----BEGIN PRIVATE KEY-----\nTEST\n-----END PRIVATE KEY-----\n',
          });
          const prisma: any = {
            refreshSession: {
              findFirst: vi.fn().mockResolvedValue({ id: 'session-1' }),
            },
            pushDevice: {
              deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
              findUnique: vi.fn().mockResolvedValue(null),
              count: vi.fn().mockResolvedValue(0),
              upsert: vi.fn().mockResolvedValue({}),
            },
          };
          const service = new PushService(prisma, {} as any);
          service.onModuleInit();

          const status = await service.status('user-1', 'session-1');
          expect(status.data.configured).toBe(true);

          const registered = await service.register('user-1', 'session-1', 'fcm-token-12345678901234567890');
          expect(registered.data.enabled).toBe(true);
          expect(prisma.pushDevice.upsert).toHaveBeenCalledTimes(1);
          service.onModuleDestroy();
        } finally {
          if (previousPushEnabled === undefined) delete process.env.PUSH_ENABLED;
          else process.env.PUSH_ENABLED = previousPushEnabled;
          if (previousCreds === undefined) delete process.env.FIREBASE_ADMIN_CREDENTIALS_JSON;
          else process.env.FIREBASE_ADMIN_CREDENTIALS_JSON = previousCreds;
        }
      },
    );

    it('drops the zoomed square icon-192-v3.png banner and groups Android notifications by entity tag', async () => {
      send.mockClear();
      const notification = {
        id: 'notif-match-1',
        userId: 'user-1',
        type: 'MATCH_REMINDER',
        title: 'Matchday 1 · Due 7 AM IST',
        message: 'Arun vs Bala — Tap to pick a match time.',
        href: '/matches/match-1',
        entityType: 'Match',
        entityId: 'match-1',
        createdAt: new Date(),
      };
      const device = { id: 'dev-1', userId: 'user-1', sessionId: 'sess-1', token: 'fcm-token-12345678901234567890', enabledAt: new Date(Date.now() - 60_000) };
      const prisma: any = {
        pushDevice: {
          findMany: vi.fn().mockResolvedValue([device]),
          findFirst: vi.fn().mockResolvedValue(device),
          update: vi.fn().mockResolvedValue({}),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        user: {
          findUnique: vi.fn().mockResolvedValue({ notificationPreferences: {} }),
          findMany: vi.fn().mockResolvedValue([{ id: 'user-1', notificationPreferences: {} }]),
        },
        notification: {
          findMany: vi.fn().mockResolvedValue([notification]),
        },
        pushDelivery: {
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const service = new PushService(prisma, { syncForUser: vi.fn() } as any);
      (service as any).app = {};
      await service.tick();

      expect(send).toHaveBeenCalledTimes(1);
      const payload = send.mock.calls[0][0];
      expect(payload.android.notification.imageUrl).toBeUndefined();
      expect(payload.android.notification.tag).toBe('Match:match-1');
      expect(payload.android.notification.color).toBe('#D9B977');
      expect(payload.android.notification.visibility).toBe('private');
    });

    it('marks DM and Match Chat alerts private, respects quiet hours, and advances lastSyncedAt after sync', async () => {
      send.mockClear();
      const order: string[] = [];
      const dmNotification = {
        id: 'notif-dm-1',
        userId: 'user-1',
        type: 'MATCH_REMINDER',
        title: 'Message from Rival',
        message: 'Private text',
        href: '/messages?peer=rival',
        entityType: 'DirectMessage',
        entityId: 'dm-1',
        dedupeKey: 'user-1:dm:rival:user-1:1',
        createdAt: new Date(),
      };
      const chatNotification = {
        id: 'notif-chat-1',
        userId: 'user-1',
        type: 'MATCH_REMINDER',
        title: 'Match chat · Rival',
        message: 'Ready?',
        href: '/matches/m-1',
        entityType: 'MatchChatMessage',
        entityId: 'chat-1',
        dedupeKey: 'user-1:match-chat:m-1:1',
        createdAt: new Date(),
      };
      const device = { id: 'dev-1', userId: 'user-1', sessionId: 'sess-1', token: 'fcm-token-12345678901234567890', enabledAt: new Date(Date.now() - 60_000) };
      const prisma: any = {
        pushDevice: {
          findMany: vi.fn().mockResolvedValue([device]),
          findFirst: vi.fn().mockResolvedValue(device),
          updateMany: vi.fn(async () => { order.push('update-lastSyncedAt'); return { count: 1 }; }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        user: {
          findMany: vi.fn().mockResolvedValue([{ id: 'user-1', notificationPreferences: { quietHours: { enabled: false, startHour: 22, endHour: 7 } } }]),
        },
        notification: {
          findMany: vi.fn().mockResolvedValue([dmNotification, chatNotification]),
        },
        pushDelivery: {
          createMany: vi.fn().mockResolvedValue({ count: 1 }),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const syncForUser = vi.fn(async () => { order.push('syncForUser'); });
      const service = new PushService(prisma, { syncForUser } as any);
      (service as any).app = {};
      await service.tick();

      expect(order).toEqual(['syncForUser', 'update-lastSyncedAt']);
      expect(send).toHaveBeenCalledTimes(2);
      for (const call of send.mock.calls) {
        expect(call[0].android.priority).toBe('normal');
        expect(call[0].android.notification.visibility).toBe('private');
      }

      // Now verify quiet hours suppress DM/MatchChat notifications
      send.mockClear();
      prisma.user.findMany.mockResolvedValueOnce([
        { id: 'user-1', notificationPreferences: { quietHours: { enabled: true, startHour: 0, endHour: 0 } } },
      ]);
      // Active quiet hours for the full day using a 0..24 wrap? startHour === endHour isn't active in all impls; pick always-active window around current IST hour
      const istHour = (new Date().getUTCHours() + 5 + Math.floor((new Date().getUTCMinutes() + 30) / 60)) % 24;
      prisma.user.findMany.mockReset();
      prisma.user.findMany.mockResolvedValue([
        { id: 'user-1', notificationPreferences: { quietHours: { enabled: true, startHour: istHour, endHour: (istHour + 2) % 24 } } },
      ]);
      await service.tick();
      expect(send).not.toHaveBeenCalled();
    });

    it('advances lastSyncedAt even when syncForUser throws so failing devices cannot starve delivery', async () => {
      const prisma: any = {
        pushDevice: {
          findMany: vi.fn().mockResolvedValue([{ id: 'dev-fail', userId: 'u-fail', sessionId: 's-1', token: 'tok', enabledAt: new Date(0) }]),
          updateMany: vi.fn().mockResolvedValue({ count: 1 }),
          deleteMany: vi.fn().mockResolvedValue({ count: 0 }),
        },
        user: { findMany: vi.fn().mockResolvedValue([]) },
      };
      const service = new PushService(prisma, { syncForUser: vi.fn().mockRejectedValue(new Error('transient')) } as any);
      (service as any).app = {};
      await service.tick();
      expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith({
        where: { id: 'dev-fail' },
        data: { lastSyncedAt: expect.any(Date) },
      });
    });
  },
);
