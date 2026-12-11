import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

import {
  AuthService,
} from './auth.service.js';


describe(
  'AuthService registration without mandatory email OTP',
  () => {
    beforeEach(
      () => {
        process.env.JWT_ACCESS_SECRET =
          'test-access-secret';

        process.env.JWT_REFRESH_SECRET =
          'test-refresh-secret';
      },
    );


    it(
      'creates a new player account as active without sending a verification OTP',
      async () => {
        const userCreate =
          vi.fn()
            .mockResolvedValue({
              id:
                'user-1',
              fullName:
                'Test Player',
              email:
                'player@example.com',
              status:
                'ACTIVE',
            });

        const tx = {
          user: {
            create:
              userCreate,
          },

          player: {
            create:
              vi.fn()
                .mockResolvedValue({
                  id:
                    'player-1',
                  serialNumber:
                    1,
                }),

            update:
              vi.fn()
                .mockResolvedValue({
                  id:
                    'player-1',
                  playerCode:
                    'FCA-P-000001',
                }),
          },

          playerIdentity: {
            create:
              vi.fn()
                .mockResolvedValue({
                  id:
                    'identity-1',
                }),
          },
        };

        const prisma = {
          user: {
            findFirst:vi.fn().mockResolvedValue(null),
            findUnique:
              vi.fn()
                .mockResolvedValue(
                  null,
                ),
          },

          playerIdentity: {
            findUnique:
              vi.fn()
                .mockResolvedValue(
                  null,
                ),
          },

          $transaction:
            vi.fn(
              async (
                callback:
                  (
                    client:
                      typeof tx,
                  ) =>
                    Promise<unknown>,
              ) =>
                callback(
                  tx,
                ),
            ),
        };

        const mail = {
          sendVerificationOtp:
            vi.fn(),
        };

        const service =
          new AuthService(
            prisma as never,
            {} as never,
            mail as never,
          );

        const result =
          await service.register({
            dateOfBirth:'1995-06-15',phoneNumber:'+919876543210',
            fullName:
              'Test Player',
            email:
              'player@example.com',
            inGameName:
              'TESTPLAYER',
            password:
              'Password1',
            confirmPassword:
              'Password1',
          });

        expect(
          userCreate,
        ).toHaveBeenCalledWith({
          data: expect.objectContaining({
            email:
              'player@example.com',
            status:
              'ACTIVE',
          }),
        });

        expect(
          mail.sendVerificationOtp,
        ).not.toHaveBeenCalled();

        expect(
          result,
        ).toMatchObject({
          success:
            true,

          data: {
            message:
              'Registration successful. Your account is ready to sign in.',

            user: {
              status:
                'ACTIVE',
            },

            player: {
              playerCode:
                'FCA-P-000001',
            },
          },
        });
      },
    );

    it(
      'returns specific conflict codes and messages for duplicate email, phone, IGN, and Game UID',
      async () => {
        const baseInput = {
          dateOfBirth: '1998-05-10',
          phoneNumber: '9488681735',
          fullName: 'Alpha Player',
          email: 'alpha@example.com',
          inGameName: 'ALPHA',
          gameUid: '1050826633895358464',
          password: 'Password1',
          confirmPassword: 'Password1',
        };

        const makeService = (overrides: {
          userFindUnique?: unknown;
          userFindFirst?: (args: { where?: { email?: unknown; phoneNumber?: unknown } }) => Promise<unknown>;
          identityFindUnique?: (args: { where: { inGameNameNormalized?: string; gameUid?: string } }) => Promise<unknown>;
        }) =>
          new AuthService(
            {
              user: {
                findUnique: vi.fn().mockResolvedValue(overrides.userFindUnique ?? null),
                findFirst: vi.fn(overrides.userFindFirst ?? (async () => null)),
              },
              playerIdentity: {
                findUnique: vi.fn(
                  overrides.identityFindUnique ?? (async () => null),
                ),
              },
            } as never,
            {} as never,
            { sendVerificationOtp: vi.fn() } as never,
          );

        await expect(
          makeService({ userFindUnique: { id: 'u1' } }).register(baseInput),
        ).rejects.toMatchObject({
          response: { error: { code: 'EMAIL_TAKEN' } },
        });

        await expect(
          makeService({
            userFindFirst: async ({ where }) =>
              where?.phoneNumber ? { id: 'u2' } : null,
          }).register(baseInput),
        ).rejects.toMatchObject({
          response: { error: { code: 'PHONE_NUMBER_TAKEN' } },
        });

        await expect(
          makeService({
            identityFindUnique: async ({ where }) =>
              where.inGameNameNormalized ? { id: 'p1' } : null,
          }).register(baseInput),
        ).rejects.toMatchObject({
          response: { error: { code: 'INGAME_NAME_TAKEN' } },
        });

        await expect(
          makeService({
            identityFindUnique: async ({ where }) =>
              where.gameUid ? { id: 'p2' } : null,
          }).register(baseInput),
        ).rejects.toMatchObject({
          response: { error: { code: 'GAME_UID_TAKEN' } },
        });
      },
    );
  },
);
