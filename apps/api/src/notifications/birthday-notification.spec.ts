import { describe, expect, it, vi } from 'vitest';
import { getBirthdayMatch } from '../auth/date-of-birth.service.js';
import { NotificationsService } from './notifications.service.js';
import type { PrismaService } from '../database/prisma.service.js';

describe('Birthday notification synchronization', () => {
  it('creates an annual birthday wish notification when user DOB matches today in IST', async () => {
    const todayIso = getBirthdayMatch('1998-01-01').todayIso;
    const [year, month, day] = todayIso.split('-');
    const dobDate = new Date(`${Number(year) - 24}-${month}-${day}T00:00:00.000Z`);

    const emptyModel = { findMany: vi.fn(async () => []) };
    const created: any[] = [];
    const prisma = {
      user: {
        findUnique: vi.fn(async () => ({
          notificationPreferences: null,
          dateOfBirth: dobDate,
          fullName: 'Karthik Player',
          player: { identity: { inGameName: 'KingKP' } },
        })),
      },
      notification: {
        findMany: vi.fn(async () => []),
        createMany: vi.fn(async ({ data }: any) => {
          created.push(...data);
          return { count: data.length };
        }),
        count: vi.fn(async () => created.length),
      },
      achievement: emptyModel,
      ballonSeason: emptyModel,
      fixture: emptyModel,
      leagueAdmin: emptyModel,
      leagueApplication: emptyModel,
      leagueMember: emptyModel,
      matchDispute: emptyModel,
      pushDelivery: emptyModel,
      resultSubmission: emptyModel,
      seasonalAward: emptyModel,
      tournament: emptyModel,
      tournamentRegistration: emptyModel,
      $transaction: vi.fn(async (ops: any[]) => Promise.all(ops)),
    } as unknown as PrismaService;

    const service = new NotificationsService(prisma);
    await service.getNotifications('user-bday', true);

    expect(created).toHaveLength(1);
    expect(created[0]).toMatchObject({
      userId: 'user-bday',
      type: 'ACHIEVEMENT_RECEIVED',
      title: 'Happy Birthday, KingKP!',
      entityType: 'BIRTHDAY',
      entityId: `${year}:${month}-${day}`,
      dedupeKey: `user-bday:birthday:${year}:${month}-${day}`,
      href: '/dashboard',
    });
    expect(created[0].message).toContain('24th birthday');
  });
});
