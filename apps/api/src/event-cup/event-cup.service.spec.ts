import { describe, expect, it, vi } from 'vitest';
import {
  buildEventTimeline,
  computeCurrentWindowBoundsIst,
  isSafeHttpsUrl,
  maskGameUid,
  normalizeGameUid,
  resolveCompetitionShape,
  validateEventScheduleDates,
} from './event-cup.helpers.js';
import { EventCupService } from './event-cup.service.js';

describe('EventCup helpers', () => {
  it('normalizes and masks FC Mobile Game UIDs safely without leaking full UID', () => {
    expect(normalizeGameUid(' 1234-5678 9012 ')).toBe('123456789012');
    expect(normalizeGameUid('abc')).toBeNull();
    expect(maskGameUid('1234-5678 9012')).toBe('••••9012');
    expect(maskGameUid(null)).toBeNull();
  });

  it('computes 7:00 AM -> 7:00 AM IST 24-hour window bounds accurately', () => {
    // 2026-12-31 08:30 IST = 03:00 UTC -> same-day 07:00 IST (01:30 UTC) to next day 07:00 IST
    const morning = new Date('2026-12-31T03:00:00.000Z');
    const b1 = computeCurrentWindowBoundsIst(7, 24, morning);
    expect(b1.windowStart.toISOString()).toBe('2026-12-31T01:30:00.000Z');
    expect(b1.windowEnd.toISOString()).toBe('2027-01-01T01:30:00.000Z');

    // 2026-12-31 05:30 IST = 00:00 UTC -> belongs to previous day's 07:00 IST window!
    const early = new Date('2026-12-31T00:00:00.000Z');
    const b2 = computeCurrentWindowBoundsIst(7, 24, early);
    expect(b2.windowStart.toISOString()).toBe('2026-12-30T01:30:00.000Z');
    expect(b2.windowEnd.toISOString()).toBe('2026-12-31T01:30:00.000Z');
  });

  it('allows only HTTPS URLs for sponsor/banner/screenshot fields', () => {
    expect(isSafeHttpsUrl('https://fcarena.in/banner.png')).toBe('https://fcarena.in/banner.png');
    expect(isSafeHttpsUrl('javascript:alert(1)')).toBeNull();
    expect(isSafeHttpsUrl('http://insecure.example/x.png')).toBeNull();
  });

  it('maps owner-selected formats (League, Knockout, Groups+KO, UCL) accurately', () => {
    expect(resolveCompetitionShape('LEAGUE_ROUND_ROBIN')).toMatchObject({
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
      format: 'ROUND_ROBIN',
      groupMode: 'SINGLE_GROUP',
      legType: 'SINGLE_LEG',
      qualifiersPerGroup: null,
    });
    expect(resolveCompetitionShape('DOUBLE_ROUND_ROBIN')).toMatchObject({
      competitionFormat: 'DOUBLE_ROUND_ROBIN',
      legType: 'HOME_AWAY',
      groupMode: 'SINGLE_GROUP',
    });
    expect(resolveCompetitionShape('SINGLE_ELIMINATION')).toMatchObject({
      competitionFormat: 'SINGLE_ELIMINATION',
      format: 'KNOCKOUT',
      groupMode: 'SINGLE_GROUP',
      qualifiersPerGroup: null,
    });
    expect(resolveCompetitionShape('UCL_CUP', 'HOME_AWAY', 4)).toMatchObject({
      competitionFormat: 'UCL_CUP',
      groupMode: 'MULTIPLE_GROUPS',
      legType: 'HOME_AWAY',
      qualifiersPerGroup: 4,
    });
    expect(buildEventTimeline('Knockout Cup', 'SINGLE_ELIMINATION')[1].label).toContain('Early Rounds');
  });
});

describe('EventCupService invariants', () => {
  it('blocks non-SUPER_ADMIN users from creating or managing Event Cups', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'u1', role: 'USER', status: 'ACTIVE' }),
      },
    };
    const service = new EventCupService(prisma as never);
    await expect(service.adminList('u1')).rejects.toMatchObject({
      response: { error: { code: 'SUPER_ADMIN_ONLY' } },
    });
    await expect(service.adminCreate('u1', { name: 'Fake Cup' })).rejects.toMatchObject({
      response: { error: { code: 'SUPER_ADMIN_ONLY' } },
    });
  });

  it('routes 5 concurrent requests for the final slot atomically: 1 CONFIRMED, 4 FIFO WAITLISTED', async () => {
    // Simulated serialized DB lock via queue to mimic PostgreSQL SELECT ... FOR UPDATE.
    let lockChain = Promise.resolve();
    const state = {
      campaign: {
        id: 'camp-1',
        tournamentId: 'tour-1',
        slug: 'tots-s1',
        status: 'OPEN',
        slotCap: 64,
        registrationDeadlineAt: null as Date | null,
      },
      entries: Array.from({ length: 63 }, (_, i) => ({
        id: `existing-${i + 1}`,
        campaignId: 'camp-1',
        registrationId: `reg-${i + 1}`,
        userId: `old-user-${i + 1}`,
        status: 'CONFIRMED',
        slotNumber: i + 1,
        waitlistOrder: null as number | null,
        normalizedGameUid: `UID${10000 + i}`,
        maskedGameUid: `••••${1000 + i}`,
        idempotencyKey: null as string | null,
      })),
    };

    const makeTx = () => ({
      $queryRaw: vi.fn().mockImplementation(async () => [state.campaign]),
      eventCampaignEntry: {
        findUnique: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where.campaignId_idempotencyKey) {
            return state.entries.find((e) => e.idempotencyKey === where.campaignId_idempotencyKey.idempotencyKey) ?? null;
          }
          return state.entries.find((e) => e.userId === where.campaignId_userId.userId) ?? null;
        }),
        findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where.normalizedGameUid) {
            return state.entries.find(
              (e) =>
                e.normalizedGameUid === where.normalizedGameUid &&
                e.userId !== where.userId?.not &&
                ['CONFIRMED', 'WAITLISTED'].includes(e.status),
            ) ?? null;
          }
          return null;
        }),
        count: vi.fn().mockImplementation(async ({ where }: any) =>
          state.entries.filter((e) => e.status === where.status).length,
        ),
        findMany: vi.fn().mockImplementation(async ({ where }: any) =>
          state.entries.filter((e) => e.status === where.status && e.slotNumber !== null),
        ),
        aggregate: vi.fn().mockImplementation(async () => {
          const waits = state.entries.filter((e) => e.status === 'WAITLISTED').map((e) => e.waitlistOrder ?? 0);
          return { _max: { waitlistOrder: waits.length ? Math.max(...waits) : null } };
        }),
        create: vi.fn().mockImplementation(async ({ data }: any) => {
          state.entries.push(data);
          return data;
        }),
      },
      tournament: {
        findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_OPEN' }),
      },
      playerIdentity: {
        findFirst: vi.fn().mockResolvedValue(null),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      tournamentRegistration: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockImplementation(async ({ data }: any) => data),
      },
      tournamentRegistrationMember: { create: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
    });

    const prisma = {
      user: {
        findUnique: vi.fn().mockImplementation(async ({ where }: any) => ({
          id: where.id,
          fullName: `Player ${where.id}`,
          status: 'ACTIVE',
          player: { id: `p-${where.id}`, playerCode: `FCA-P-${where.id}`, identity: { inGameName: `IGN-${where.id}`, gameUid: null } },
        })),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) => {
        const next = lockChain.then(() => fn(makeTx()));
        lockChain = next.then(() => undefined, () => undefined);
        return next;
      }),
      eventCampaignEntry: {
        groupBy: vi.fn().mockImplementation(async () => [
          { status: 'CONFIRMED', _count: { _all: state.entries.filter((e) => e.status === 'CONFIRMED').length } },
          { status: 'WAITLISTED', _count: { _all: state.entries.filter((e) => e.status === 'WAITLISTED').length } },
        ]),
      },
    };

    const service = new EventCupService(prisma as never);
    const results = await Promise.all(
      ['uA', 'uB', 'uC', 'uD', 'uE'].map((uid, idx) =>
        service.register('tots-s1', uid, { gameUid: `9999-000${idx}`, idempotencyKey: `key-${uid}` }),
      ),
    );

    const confirmed = results.filter((r) => r.data.entry.status === 'CONFIRMED');
    const waitlisted = results.filter((r) => r.data.entry.status === 'WAITLISTED');
    expect(confirmed).toHaveLength(1);
    expect(confirmed[0].data.entry.slotNumber).toBe(64);
    expect(waitlisted).toHaveLength(4);
    expect(waitlisted.map((w) => w.data.entry.waitlistOrder).sort((a, b) => (a ?? 0) - (b ?? 0))).toEqual([1, 2, 3, 4]);
    expect(state.entries.filter((e) => e.status === 'CONFIRMED')).toHaveLength(64);
  });

  it('rejects duplicate normalized Game UIDs across different accounts', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'u-dup',
          fullName: 'Clone',
          status: 'ACTIVE',
          player: { id: 'p-dup', playerCode: 'FCA-P-999', identity: { inGameName: 'Clone', gameUid: null } },
        }),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'c1', tournamentId: 't1', slug: 's1', status: 'OPEN', slotCap: 64, registrationDeadlineAt: null },
          ]),
          tournament: {
            findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_OPEN' }),
          },
          eventCampaignEntry: {
            findUnique: vi.fn().mockResolvedValue(null),
            findFirst: vi.fn().mockResolvedValue({ id: 'existing-owner' }),
          },
        }),
      ),
    };
    const service = new EventCupService(prisma as never);
    await expect(service.register('s1', 'u-dup', { gameUid: '1234-5678 9012' })).rejects.toMatchObject({
      response: { error: { code: 'DUPLICATE_GAME_UID' } },
    });
  });

  it('promotes Waitlist #1 atomically when a confirmed player withdraws before kickoff', async () => {
    const updates: Array<{ id: string; data: any }> = [];
    const prisma = {
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'c1', tournamentId: 't1', slug: 's1', status: 'OPEN', slotCap: 64, registrationDeadlineAt: null },
          ]),
          tournament: {
            findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_OPEN' }),
          },
          eventCampaignEntry: {
            findUnique: vi.fn().mockResolvedValue({
              id: 'e-withdraw',
              registrationId: 'r-withdraw',
              status: 'CONFIRMED',
              slotNumber: 12,
            }),
            update: vi.fn().mockImplementation(async ({ where, data }: any) => {
              updates.push({ id: where.id, data });
              return data;
            }),
            findFirst: vi.fn().mockResolvedValue({
              id: 'e-wait-1',
              registrationId: 'r-wait-1',
              userId: 'u-promoted',
            }),
            findMany: vi.fn().mockResolvedValue([{ id: 'e-wait-2' }]),
          },
          tournamentRegistration: { update: vi.fn().mockResolvedValue({}) },
          notification: { upsert: vi.fn().mockResolvedValue({}) },
        }),
      ),
      eventCampaignEntry: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const service = new EventCupService(prisma as never);
    const res = await service.withdraw('s1', 'u-leaving');

    expect(res.data.promotedUserId).toBe('u-promoted');
    expect(res.data.freedSlot).toBe(12);
    expect(updates.find((u) => u.id === 'e-wait-1')?.data).toMatchObject({
      status: 'CONFIRMED',
      slotNumber: 12,
      waitlistOrder: null,
    });
    expect(updates.find((u) => u.id === 'e-wait-2')?.data).toMatchObject({ waitlistOrder: 1 });
  });

  it('excludes walkovers, self-referrals, and duplicate Game UIDs from Verified Active referrals', async () => {
    const prisma = {
      eventCampaign: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'c1',
          slug: 's1',
          status: 'LIVE',
          tournamentId: 't1',
          tournament: { id: 't1', name: 'TOTS', code: 'T1', status: 'ACTIVE', mode: 'SOLO', competitionFormat: 'GROUP_STAGE_KNOCKOUT', groups: [] },
        }),
      },
      auditLog: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([
            { actorUserId: 'ref-valid', targetId: 'owner-1', metadata: { referralCode: 'FCA-P-000001' }, createdAt: new Date() },
            { actorUserId: 'ref-pending', targetId: 'owner-1', metadata: { referralCode: 'FCA-P-000001' }, createdAt: new Date() },
            { actorUserId: 'owner-1', targetId: 'owner-1', metadata: { referralCode: 'FCA-P-000001' }, createdAt: new Date() },
            { actorUserId: 'ref-dup', targetId: 'owner-1', metadata: { referralCode: 'FCA-P-000001' }, createdAt: new Date() },
          ])
          .mockResolvedValueOnce([]),
      },
      eventCampaignReferralFlag: { findMany: vi.fn().mockResolvedValue([]) },
      eventCampaignWalkoverClaim: {
        findMany: vi.fn().mockResolvedValue([{ matchId: 'walkover-match' }]),
      },
      eventCampaignEntry: {
        findMany: vi.fn().mockResolvedValue([
          { userId: 'owner-1', normalizedGameUid: 'UID1111', status: 'CONFIRMED' },
          { userId: 'ref-dup', normalizedGameUid: 'UID1111', status: 'CONFIRMED' },
        ]),
      },
      match: {
        findMany: vi.fn().mockResolvedValue([
          {
            fixture: {
              homeRegistration: { members: [{ userId: 'ref-valid' }] },
              awayRegistration: { members: [{ userId: 'other-1' }] },
            },
          },
        ]),
      },
      user: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'owner-1', fullName: 'Owner', player: { playerCode: 'FCA-P-000001', identity: { inGameName: 'OwnerFC' } } },
        ]),
      },
      player: { findUnique: vi.fn().mockResolvedValue({ playerCode: 'FCA-P-000001' }) },
    };

    const service = new EventCupService(prisma as never);
    const res = await service.getReferralLeaderboard('s1', 'owner-1');
    expect(res.data.kpis).toEqual({
      eventSignups: 4,
      verifiedActive: 1,
      pendingOneMatch: 1,
      blockedFraud: 2,
    });
  });

  it('never leaks email, phone, DOB, or full Game UID in share-card payloads', async () => {
    const prisma = {
      eventCampaign: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'c1',
          slug: 's1',
          theme: 'TOTS',
          editionLabel: 'Season 1 · Solo',
          status: 'OPEN',
          slotCap: 64,
          disclaimerText: 'Unofficial community tournament.',
          tournament: { id: 't1', name: 'Community TOTS Cup', code: 'EC-TOTS', status: 'REGISTRATION_OPEN', mode: 'SOLO', competitionFormat: 'GROUP_STAGE_KNOCKOUT', groups: [] },
        }),
      },
      eventCampaignEntry: {
        groupBy: vi.fn().mockResolvedValue([{ status: 'CONFIRMED', _count: { _all: 42 } }]),
        findUnique: vi.fn().mockResolvedValue({
          slotNumber: 42,
          waitlistOrder: null,
          maskedGameUid: '••••4821',
          registration: { entryName: 'கார்த்திக் FC', group: { name: 'Group D' }, standing: null },
        }),
      },
      player: {
        findUnique: vi.fn().mockResolvedValue({
          playerCode: 'FCA-P-000042',
          user: { fullName: 'Karthik' },
          identity: { inGameName: 'கார்த்திக் FC', gameUid: '998877664821', isVerified: true },
        }),
      },
    };
    const service = new EventCupService(prisma as never);
    const res = await service.getShareCardData('s1', 'ENTRY_PASS', 'u42');
    const serialized = JSON.stringify(res.data);
    expect(serialized).not.toContain('998877664821');
    expect(serialized).not.toContain('email');
    expect(serialized).not.toContain('phone');
    expect(serialized).not.toContain('dateOfBirth');
    expect(res.data.maskedGameUid).toBe('••••4821');
    expect(res.data.displayName).toBe('கார்த்திக் FC');
  });

  it('blocks register once linked tournament registration is closed for the draw', async () => {
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'u-late',
          fullName: 'Late Player',
          status: 'ACTIVE',
          player: { id: 'p-late', playerCode: 'FCA-P-777', identity: { inGameName: 'Late', gameUid: '55551234' } },
        }),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'c1', tournamentId: 't1', slug: 's1', status: 'OPEN', slotCap: 64, registrationDeadlineAt: null },
          ]),
          tournament: { findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_CLOSED' }) },
        }),
      ),
    };
    const service = new EventCupService(prisma as never);
    await expect(service.register('s1', 'u-late', {})).rejects.toMatchObject({
      response: { error: { code: 'EVENT_REG_CLOSED' } },
    });
  });

  it('lets SUPER_ADMIN remove a confirmed player and FIFO auto-promote Waitlist #1 while blocking non-owners', async () => {
    const updates: Array<{ id: string; data: any }> = [];
    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValueOnce({ id: 'u-normal', role: 'USER', status: 'ACTIVE' })
          .mockResolvedValue({ id: 'owner', role: 'SUPER_ADMIN', status: 'ACTIVE' }),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'c1', tournamentId: 't1', slug: 's1', status: 'OPEN', slotCap: 64, registrationDeadlineAt: null },
          ]),
          eventCampaignEntry: {
            findFirst: vi.fn()
              .mockResolvedValueOnce({ id: 'e-1', registrationId: 'r-1', userId: 'u-1', status: 'CONFIRMED', slotNumber: 7 })
              .mockResolvedValueOnce({ id: 'e-wl-1', registrationId: 'r-wl-1', userId: 'u-wl-1' }),
            update: vi.fn().mockImplementation(async ({ where, data }: any) => {
              updates.push({ id: where.id, data });
              return data;
            }),
            findMany: vi.fn().mockResolvedValue([{ id: 'e-wl-2' }]),
          },
          tournamentRegistration: { update: vi.fn().mockResolvedValue({}) },
          notification: { upsert: vi.fn().mockResolvedValue({}) },
          auditLog: { create: vi.fn().mockResolvedValue({}) },
        }),
      ),
      eventCampaignEntry: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const service = new EventCupService(prisma as never);
    await expect(service.adminListEntries('u-normal', 'c1')).rejects.toMatchObject({
      response: { error: { code: 'SUPER_ADMIN_ONLY' } },
    });
    const removed = await service.adminRemoveEntry('owner', 'c1', 'e-1', { status: 'DISQUALIFIED', reason: 'Duplicate account' });
    expect(removed.data.freedSlot).toBe(7);
    expect(removed.data.promotedUserId).toBe('u-wl-1');
    expect(updates.find((u) => u.id === 'e-wl-1')?.data).toMatchObject({ status: 'CONFIRMED', slotNumber: 7 });
    expect(updates.find((u) => u.id === 'e-wl-2')?.data).toMatchObject({ waitlistOrder: 1 });
  });

  it('validates schedule date order and reflects IST dates in timeline', () => {
    const reg = new Date('2027-01-02T18:29:00.000Z');
    const start = new Date('2027-01-03T13:30:00.000Z');
    const end = new Date('2027-01-14T16:30:00.000Z');
    expect(validateEventScheduleDates({ registrationDeadlineAt: reg, startAt: start, endAt: end })).toBeNull();
    expect(validateEventScheduleDates({ registrationDeadlineAt: start, startAt: reg })).toContain('on or before');
    expect(validateEventScheduleDates({ startAt: end, endAt: start })).toContain('on or after');

    const tl = buildEventTimeline('League Format', 'LEAGUE_ROUND_ROBIN', {
      registrationDeadlineAt: reg,
      startAt: start,
      endAt: end,
    });
    expect(tl[0].window).toContain('Closes');
    expect(tl[1].window).toContain('Starts');
    expect(tl[3].window).toContain('Ends');
  });

  it('blocks deleting an Event Cup with verified matches and deletes mistake cups cleanly', async () => {
    const deletedNotifications: any[] = [];
    const auditLogs: any[] = [];
    const deletedTournaments: string[] = [];

    const makePrisma = (completedMatches: number, role = 'SUPER_ADMIN') => ({
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'owner', role, status: 'ACTIVE' }),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'camp-del', tournamentId: 'tour-del', slug: 'mistake-cup', status: 'OPEN' },
          ]),
          tournament: {
            findUnique: vi.fn().mockResolvedValue({ id: 'tour-del', name: 'Mistake Cup', code: 'EC-MIST' }),
            delete: vi.fn().mockImplementation(async ({ where }: any) => {
              deletedTournaments.push(where.id);
              return {};
            }),
          },
          match: { count: vi.fn().mockResolvedValue(completedMatches) },
          fixture: { count: vi.fn().mockResolvedValue(0) },
          eventCampaignEntry: {
            count: vi.fn().mockResolvedValueOnce(2).mockResolvedValueOnce(1),
          },
          fantasyRoundFixture: { count: vi.fn().mockResolvedValue(0) },
          fantasyAsset: { count: vi.fn().mockResolvedValue(0) },
          notification: {
            deleteMany: vi.fn().mockImplementation(async (args: any) => {
              deletedNotifications.push(args);
              return { count: 2 };
            }),
          },
          auditLog: {
            create: vi.fn().mockImplementation(async (args: any) => {
              auditLogs.push(args);
              return {};
            }),
          },
        }),
      ),
    });

    const nonOwnerService = new EventCupService(makePrisma(0, 'USER') as never);
    await expect(nonOwnerService.adminDelete('owner', 'camp-del')).rejects.toMatchObject({
      response: { error: { code: 'SUPER_ADMIN_ONLY' } },
    });

    const playedService = new EventCupService(makePrisma(3) as never);
    await expect(playedService.adminDelete('owner', 'camp-del')).rejects.toMatchObject({
      response: { error: { code: 'EVENT_CUP_HAS_VERIFIED_MATCHES' } },
    });
    expect(deletedTournaments).toHaveLength(0);

    const cleanService = new EventCupService(makePrisma(0) as never);
    const res = await cleanService.adminDelete('owner', 'camp-del');
    expect(res.data).toMatchObject({
      deletedId: 'camp-del',
      slug: 'mistake-cup',
      removedConfirmedCount: 2,
      removedWaitlistCount: 1,
    });
    expect(deletedTournaments).toEqual(['tour-del']);
    expect(deletedNotifications).toHaveLength(1);
    expect(auditLogs[0].data.action).toBe('EVENT_CUP_DELETED');
  });

  it('defaults Event Cup host league to FC ARENA GLOBAL and auto-enrolls players under the 4-league limit', async () => {
    const createdTournaments: any[] = [];
    const createdMemberships: any[] = [];

    const prismaCreate = {
      user: {
        findUnique: vi.fn().mockResolvedValue({ id: 'owner', role: 'SUPER_ADMIN', status: 'ACTIVE' }),
      },
      league: {
        findFirst: vi.fn().mockImplementation(async ({ where }: any) => {
          if (where?.name?.equals === 'FC ARENA GLOBAL') {
            return { id: 'global-league-id', name: 'FC ARENA GLOBAL' };
          }
          return { id: 'old-league-id', name: 'FC ARENA TAMIL' };
        }),
      },
      eventCampaign: { findUnique: vi.fn().mockResolvedValue(null) },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          tournament: {
            create: vi.fn().mockImplementation(async ({ data }: any) => {
              createdTournaments.push(data);
              return { ...data, league: { name: 'FC ARENA GLOBAL' } };
            }),
          },
          eventCampaign: {
            create: vi.fn().mockImplementation(async ({ data }: any) => data),
          },
        }),
      ),
    };
    const createSvc = new EventCupService(prismaCreate as never);
    const created = await createSvc.adminCreate('owner', { name: 'Global Jan Cup', slotCap: 64 });
    expect(createdTournaments[0].leagueId).toBe('global-league-id');
    expect(created.data.campaign.leagueName).toBe('FC ARENA GLOBAL');

    // Auto-enroll under 4 leagues (cap 1000), skip gracefully at 4 leagues
    const makeRegPrisma = (userLeagueCount: number) => ({
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'u-join',
          fullName: 'Joiner',
          status: 'ACTIVE',
          player: { id: 'p-join', playerCode: 'FCA-P-888', identity: { inGameName: 'JoinerFC', gameUid: '44556677' } },
        }),
      },
      $transaction: vi.fn().mockImplementation(async (fn: any) =>
        fn({
          $queryRaw: vi.fn().mockResolvedValue([
            { id: 'c1', tournamentId: 't1', slug: 's1', status: 'OPEN', slotCap: 64, registrationDeadlineAt: null },
          ]),
          tournament: {
            findUnique: vi.fn().mockResolvedValue({ status: 'REGISTRATION_OPEN', leagueId: 'global-league-id' }),
          },
          eventCampaignEntry: {
            findUnique: vi.fn().mockResolvedValue(null),
            findFirst: vi.fn().mockResolvedValue(null),
            count: vi.fn().mockResolvedValue(0),
            findMany: vi.fn().mockResolvedValue([]),
            create: vi.fn().mockImplementation(async ({ data }: any) => data),
          },
          tournamentRegistration: {
            findFirst: vi.fn().mockResolvedValue(null),
            create: vi.fn().mockImplementation(async ({ data }: any) => data),
          },
          tournamentRegistrationMember: { create: vi.fn().mockResolvedValue({}) },
          leagueMember: {
            findUnique: vi.fn().mockResolvedValue(null),
            count: vi.fn().mockResolvedValue(userLeagueCount),
            create: vi.fn().mockImplementation(async ({ data }: any) => {
              createdMemberships.push(data);
              return data;
            }),
          },
          league: {
            findUnique: vi.fn().mockResolvedValue({ maxMembers: 1000, _count: { members: 120 } }),
          },
          notification: { upsert: vi.fn().mockResolvedValue({}) },
        }),
      ),
      eventCampaignEntry: { groupBy: vi.fn().mockResolvedValue([{ status: 'CONFIRMED', _count: { _all: 1 } }]) },
    });

    await new EventCupService(makeRegPrisma(1) as never).register('s1', 'u-join', {});
    expect(createdMemberships).toHaveLength(1);
    expect(createdMemberships[0]).toMatchObject({ leagueId: 'global-league-id', userId: 'u-join', type: 'SECONDARY' });

    const atCapRes = await new EventCupService(makeRegPrisma(4) as never).register('s1', 'u-join', {});
    expect(atCapRes.data.entry.status).toBe('CONFIRMED');
    expect(createdMemberships).toHaveLength(1);
  });
});
