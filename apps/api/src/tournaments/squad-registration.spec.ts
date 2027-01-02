import { describe, expect, it, vi } from 'vitest';
import { RegistrationNotificationsService } from '../notifications/registration-notifications.service.js';
import { duoFixturePlan, duoProgressSummary, readDuoProgress, saveDuoGameProgress } from '../results/duo-progress.js';
import { validateDuoAggregate } from '../results/duo-aggregate.js';
import { memberSlotTimestamp, resolveSquadSlots, squadSlotLabel } from './team-slots.js';
import { TournamentsService } from './tournaments.service.js';

type MemberRow = { id: string; tournamentId: string; registrationId: string; userId: string; createdAt: Date };
type RegistrationRow = {
  id: string;
  tournamentId: string;
  registeredByUserId: string;
  entryName: string | null;
  status: string;
  reviewedByUserId: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
};

function createHarness(options?: { registrationMode?: 'OPEN' | 'APPROVAL' | 'ADMIN_ONLY'; teamSize?: number; maxEntries?: number }) {
  const tournament = {
    id: 'cup-1',
    leagueId: 'league-1',
    name: 'Squad Cup',
    createdByUserId: 'admin-1',
    mode: 'TEAM',
    status: 'REGISTRATION_OPEN',
    registrationMode: options?.registrationMode ?? 'APPROVAL',
    teamSize: options?.teamSize ?? 4,
    maxEntries: options?.maxEntries ?? 16,
  };

  const players = new Map([
    ['u1', { userId: 'u1', playerCode: 'FCA-P-000001', user: { id: 'u1', fullName: 'Player One', status: 'ACTIVE' }, identity: { inGameName: 'P1' } }],
    ['u2', { userId: 'u2', playerCode: 'FCA-P-000002', user: { id: 'u2', fullName: 'Player Two', status: 'ACTIVE' }, identity: { inGameName: 'P2' } }],
    ['u3', { userId: 'u3', playerCode: 'FCA-P-000003', user: { id: 'u3', fullName: 'Player Three', status: 'ACTIVE' }, identity: { inGameName: 'P3' } }],
    ['u4', { userId: 'u4', playerCode: 'FCA-P-000004', user: { id: 'u4', fullName: 'Player Four', status: 'ACTIVE' }, identity: { inGameName: 'P4' } }],
    ['u5', { userId: 'u5', playerCode: 'FCA-P-000005', user: { id: 'u5', fullName: 'Player Five', status: 'ACTIVE' }, identity: { inGameName: 'P5' } }],
    ['no-ign', { userId: 'no-ign', playerCode: 'FCA-P-000006', user: { id: 'no-ign', fullName: 'No IGN', status: 'ACTIVE' }, identity: null }],
  ]);

  const registrations: RegistrationRow[] = [];
  const members: MemberRow[] = [];
  let seq = 0;

  const hydrate = (row: RegistrationRow) => ({
    ...row,
    members: members
      .filter((m) => m.registrationId === row.id)
      .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime())
      .map((m) => ({ ...m })),
  });

  const db = {
    tournament: {
      findUnique: vi.fn().mockImplementation(async () => tournament),
      findUniqueOrThrow: vi.fn().mockImplementation(async () => tournament),
    },
    leagueMember: {
      findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }),
      count: vi.fn().mockResolvedValue(1),
    },
    fixture: {
      count: vi.fn().mockResolvedValue(0),
    },
    player: {
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { userId: string } }) => players.get(where.userId) ?? null),
    },
    tournamentRegistration: {
      findMany: vi.fn().mockImplementation(async ({ where }: { where: { tournamentId: string; status?: { in: string[] }; id?: { not: string } } }) =>
        registrations
          .filter((r) => r.tournamentId === where.tournamentId && (!where.status || where.status.in.includes(r.status)) && r.id !== where.id?.not)
          .map(hydrate),
      ),
      findUnique: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        const found = registrations.find((r) => r.id === where.id);
        return found ? hydrate(found) : null;
      }),
      count: vi.fn().mockImplementation(async ({ where }: { where: { tournamentId: string; status: string } }) =>
        registrations.filter((r) => r.tournamentId === where.tournamentId && r.status === where.status).length,
      ),
      create: vi.fn().mockImplementation(async ({ data }: { data: { tournamentId: string; registeredByUserId: string; entryName: string; status: string } }) => {
        seq += 1;
        const created: RegistrationRow = {
          id: `reg-${seq}`,
          tournamentId: data.tournamentId,
          registeredByUserId: data.registeredByUserId,
          entryName: data.entryName,
          status: data.status,
          reviewedByUserId: null,
          reviewedAt: null,
          createdAt: new Date(1000 + seq),
        };
        registrations.push(created);
        return created;
      }),
      update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Partial<RegistrationRow> }) => {
        const row = registrations.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return row;
      }),
    },
    tournamentRegistrationMember: {
      findFirst: vi.fn().mockImplementation(async ({ where }: { where: { tournamentId: string; userId: string } }) => {
        const found = members.find((m) => m.tournamentId === where.tournamentId && m.userId === where.userId);
        if (!found) return null;
        const reg = registrations.find((r) => r.id === found.registrationId)!;
        return { ...found, registration: hydrate(reg) };
      }),
      count: vi.fn().mockImplementation(async ({ where }: { where: { registrationId: string } }) =>
        members.filter((m) => m.registrationId === where.registrationId).length,
      ),
      create: vi.fn().mockImplementation(async ({ data }: { data: { tournamentId: string; registrationId: string; userId: string; createdAt?: Date } }) => {
        seq += 1;
        const row: MemberRow = { id: `mem-${seq}`, tournamentId: data.tournamentId, registrationId: data.registrationId, userId: data.userId, createdAt: data.createdAt ?? new Date(2000 + seq) };
        members.push(row);
        return row;
      }),
      delete: vi.fn().mockImplementation(async ({ where }: { where: { id: string } }) => {
        const idx = members.findIndex((m) => m.id === where.id);
        if (idx >= 0) members.splice(idx, 1);
      }),
    },
    $transactionWithRetry: vi.fn(),
    $transaction: vi.fn(),
  };

  db.$transactionWithRetry.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));
  db.$transaction.mockImplementation(async (work: (tx: typeof db) => Promise<unknown>) => work(db));

  const authorization = {
    assertCanManageTournament: vi.fn(),
    assertCanManageTournamentPermission: vi.fn(),
  };
  const notifier = { notify: vi.fn().mockResolvedValue(undefined) };

  return {
    db,
    registrations,
    members,
    notifier,
    service: new TournamentsService(db as never, authorization as never, notifier as never),
  };
}

describe('TEAM individual squad registration', () => {
  it('lets 4 players log in individually and join the same team name in APPROVAL mode, unlocking approval at 4/4', async () => {
    const { service, registrations, members, notifier } = createHarness({ registrationMode: 'APPROVAL', teamSize: 4 });

    const r1 = await service.joinSquad('u1', 'cup-1', { entryName: 'INTER MILAN' });
    expect(r1.data).toMatchObject({ memberCount: 1, teamSize: 4, isComplete: false });
    expect(registrations[0]).toMatchObject({ entryName: 'INTER MILAN', status: 'PENDING', registeredByUserId: 'u1' });
    expect(notifier.notify).not.toHaveBeenCalled();

    // Admin cannot approve while incomplete (1/4)
    await expect(service.approveRegistration('admin-1', 'cup-1', registrations[0].id)).rejects.toMatchObject({
      response: { error: { code: 'INCOMPLETE_SQUAD' } },
    });

    const r2 = await service.joinSquad('u2', 'cup-1', { entryName: '  inter   milan ' });
    expect(r2.data).toMatchObject({ memberCount: 2, isComplete: false });

    const r3 = await service.joinSquad('u3', 'cup-1', { registrationId: registrations[0].id });
    expect(r3.data).toMatchObject({ memberCount: 3, isComplete: false });
    expect(notifier.notify).not.toHaveBeenCalled();

    const r4 = await service.joinSquad('u4', 'cup-1', { entryName: 'INTER MILAN' });
    expect(r4.data).toMatchObject({ memberCount: 4, isComplete: true });
    expect(members.map((m) => m.userId)).toEqual(['u1', 'u2', 'u3', 'u4']);
    expect(notifier.notify).toHaveBeenCalledWith(registrations[0].id);

    // 5th player cannot join a full squad
    await expect(service.joinSquad('u5', 'cup-1', { entryName: 'INTER MILAN' })).rejects.toMatchObject({
      response: { error: { code: 'SQUAD_FULL' } },
    });

    // Admin can now approve the complete 4-player squad
    const approved = await service.approveRegistration('admin-1', 'cup-1', registrations[0].id);
    expect(approved.data.registration.status).toBe('APPROVED');
  });

  it('keeps forming squads PENDING in OPEN mode until the 4th player joins, then auto-approves', async () => {
    const { service, registrations, notifier } = createHarness({ registrationMode: 'OPEN', teamSize: 4 });

    await service.joinSquad('u1', 'cup-1', { entryName: 'Arsenal' });
    await service.joinSquad('u2', 'cup-1', { entryName: 'Arsenal' });
    await service.joinSquad('u3', 'cup-1', { entryName: 'Arsenal' });
    expect(registrations[0].status).toBe('PENDING');
    expect(notifier.notify).not.toHaveBeenCalled();

    const r4 = await service.joinSquad('u4', 'cup-1', { entryName: 'Arsenal' });
    expect(r4.data.isComplete).toBe(true);
    expect(registrations[0].status).toBe('APPROVED');
    expect(notifier.notify).toHaveBeenCalledWith(registrations[0].id);
  });

  it('rejects duplicate players and players missing an in-game name', async () => {
    const { service } = createHarness({ registrationMode: 'OPEN', teamSize: 4 });
    await service.joinSquad('u1', 'cup-1', { entryName: 'Real Madrid' });

    await expect(service.joinSquad('u1', 'cup-1', { entryName: 'Barcelona' })).rejects.toMatchObject({
      response: { error: { code: 'PLAYER_ALREADY_REGISTERED' } },
    });
    await expect(service.joinSquad('no-ign', 'cup-1', { entryName: 'Real Madrid' })).rejects.toMatchObject({
      response: { error: { code: 'TEAM_PLAYER_NOT_ELIGIBLE' } },
    });
  });

  it('allows leaving a forming squad, promotes the next captain, and withdraws when empty', async () => {
    const { service, registrations, members } = createHarness({ registrationMode: 'APPROVAL', teamSize: 4 });
    await service.joinSquad('u1', 'cup-1', { entryName: 'AC Milan' });
    await service.joinSquad('u2', 'cup-1', { entryName: 'AC Milan' });

    await service.leaveSquad('u1', 'cup-1');
    expect(members.map((m) => m.userId)).toEqual(['u2']);
    expect(registrations[0].registeredByUserId).toBe('u2');
    expect(registrations[0].status).toBe('PENDING');

    await service.leaveSquad('u2', 'cup-1');
    expect(members).toHaveLength(0);
    expect(registrations[0].status).toBe('WITHDRAWN');

    // Freed name can be started again by u1
    const restarted = await service.joinSquad('u1', 'cup-1', { entryName: 'AC Milan' });
    expect(restarted.data.memberCount).toBe(1);
    expect(registrations).toHaveLength(2);
  });

  it('blocks self-service joining of an admin-created empty APPROVED slot by entryName', async () => {
    const { service, registrations } = createHarness({ registrationMode: 'APPROVAL', teamSize: 4 });
    registrations.push({
      id: 'admin-slot',
      tournamentId: 'cup-1',
      registeredByUserId: 'admin-1',
      entryName: 'Bayern Munich',
      status: 'APPROVED',
      reviewedByUserId: 'admin-1',
      reviewedAt: new Date(),
      createdAt: new Date(500),
    });

    await expect(service.joinSquad('u1', 'cup-1', { entryName: 'Bayern Munich' })).rejects.toMatchObject({
      response: { error: { code: 'SQUAD_NOT_OPEN_FOR_SELF_JOIN' } },
    });
    expect(registrations[0].registeredByUserId).toBe('admin-1');
    expect(registrations[0].status).toBe('APPROVED');
  });

  it('skips pending notifications for incomplete multi-player squads', async () => {
    const notifications = { createForUser: vi.fn() };
    const prisma = {
      tournamentRegistration: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'reg-1',
          status: 'PENDING',
          registeredByUserId: 'u1',
          notificationMemberIds: [],
          entryName: 'INTER MILAN',
          createdAt: new Date(),
          updatedAt: new Date(),
          reviewedAt: null,
          members: [{ userId: 'u1' }],
          tournament: { id: 'cup-1', leagueId: 'league-1', name: 'Cup', createdByUserId: 'admin-1', status: 'REGISTRATION_OPEN', teamSize: 4 },
        }),
      },
      leagueAdmin: { findMany: vi.fn() },
    };
    const svc = new RegistrationNotificationsService(prisma as never, notifications as never);
    await svc.notify('reg-1');
    expect(prisma.leagueAdmin.findMany).not.toHaveBeenCalled();
    expect(notifications.createForUser).not.toHaveBeenCalled();
  });

  it('preserves explicit Captain, Player 1, Player 2, Player 3 slots even when joined out of order', async () => {
    const { service, registrations, members } = createHarness({ registrationMode: 'OPEN', teamSize: 4 });

    const created = await service.joinSquad('u1', 'cup-1', { entryName: 'Real Madrid', slotIndex: 0 });
    expect(created.data).toMatchObject({ slotIndex: 0, slotLabel: 'Captain' });

    // Teammate picks Player 3 (slot 3) before Player 1 (slot 1)
    const p3 = await service.joinSquad('u4', 'cup-1', { registrationId: registrations[0].id, slotIndex: 3 });
    expect(p3.data).toMatchObject({ slotIndex: 3, slotLabel: 'Player 3' });

    // Trying to claim already-taken Player 3 slot fails
    await expect(service.joinSquad('u2', 'cup-1', { registrationId: registrations[0].id, slotIndex: 3 })).rejects.toMatchObject({
      response: { error: { code: 'SQUAD_SLOT_TAKEN' } },
    });

    const p1 = await service.joinSquad('u2', 'cup-1', { registrationId: registrations[0].id, slotIndex: 1 });
    expect(p1.data).toMatchObject({ slotIndex: 1, slotLabel: 'Player 1' });

    const p2 = await service.joinSquad('u3', 'cup-1', { registrationId: registrations[0].id, slotIndex: 2 });
    expect(p2.data).toMatchObject({ slotIndex: 2, slotLabel: 'Player 2', isComplete: true });

    const resolved = resolveSquadSlots(members, registrations[0].createdAt, registrations[0].registeredByUserId, 4);
    expect(resolved.map((r) => [squadSlotLabel(r.slotIndex, 'TEAM'), r.member.userId])).toEqual([
      ['Captain', 'u1'],
      ['Player 1', 'u2'],
      ['Player 2', 'u3'],
      ['Player 3', 'u4'],
    ]);
  });

  it('pairs 4v4 TEAM matches strictly by role slot (Captain vs Captain, Player 1 vs Player 1, ...) and aggregates totals', () => {
    const regBase = new Date('2026-12-14T10:00:00.000Z');
    const home = [
      { userId: 'zzz-home-cap', createdAt: memberSlotTimestamp(regBase, 0) },
      { userId: 'mmm-home-p1', createdAt: memberSlotTimestamp(regBase, 1) },
      { userId: 'aaa-home-p2', createdAt: memberSlotTimestamp(regBase, 2) },
      { userId: 'bbb-home-p3', createdAt: memberSlotTimestamp(regBase, 3) },
    ];
    const away = [
      { userId: 'yyy-away-cap', createdAt: memberSlotTimestamp(regBase, 0) },
      { userId: 'ccc-away-p1', createdAt: memberSlotTimestamp(regBase, 1) },
      { userId: 'ddd-away-p2', createdAt: memberSlotTimestamp(regBase, 2) },
      { userId: 'xxx-away-p3', createdAt: memberSlotTimestamp(regBase, 3) },
    ];

    const empty = readDuoProgress(null);
    const plan = duoFixturePlan(empty, home, away, 4);
    expect(plan.pairings).toEqual([
      { homePlayerId: 'zzz-home-cap', awayPlayerId: 'yyy-away-cap' },
      { homePlayerId: 'mmm-home-p1', awayPlayerId: 'ccc-away-p1' },
      { homePlayerId: 'aaa-home-p2', awayPlayerId: 'ddd-away-p2' },
      { homePlayerId: 'bbb-home-p3', awayPlayerId: 'xxx-away-p3' },
    ]);

    const team4 = { mode: 'TEAM', duoAggregateEnabled: true, duoGamesPerFixture: 4, teamSize: 4 };
    let progress = empty;
    for (const [idx, pair] of plan.pairings.entries()) {
      progress = saveDuoGameProgress(team4, home, away, progress, {
        homePlayerId: pair.homePlayerId,
        awayPlayerId: pair.awayPlayerId,
        homeGoals: idx + 1,
        awayGoals: 1,
        expectedVersion: 0,
      });
    }
    const summary = duoProgressSummary(progress, 4);
    expect(summary).toMatchObject({ completedGames: 4, homeScore: 10, awayScore: 4, complete: true });
    expect(validateDuoAggregate(team4, home, away, { homeScore: 10, awayScore: 4, duoGames: progress.games })).toHaveLength(4);
  });

  it('registers SOLO players even when playerCode contains lowercase characters', async () => {
    const tournament = { id: 'solo-cup', leagueId: 'league-1', name: 'Solo Cup', mode: 'SOLO', status: 'REGISTRATION_OPEN', registrationMode: 'APPROVAL', teamSize: 1, maxEntries: 16 };
    const player = { userId: 'u-solo', playerCode: 'CH-abc123-1', user: { id: 'u-solo', fullName: 'Solo Player', status: 'ACTIVE' }, identity: { inGameName: 'SoloIGN' } };
    const db = {
      tournament: { findUnique: vi.fn().mockResolvedValue(tournament) },
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm' }), count: vi.fn().mockResolvedValue(1) },
      player: { findUnique: vi.fn().mockResolvedValue(player), findMany: vi.fn().mockResolvedValue([player]) },
      tournamentRegistrationMember: { findMany: vi.fn().mockResolvedValue([]), createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      tournamentRegistration: {
        findMany: vi.fn().mockResolvedValue([]),
        count: vi.fn().mockResolvedValue(0),
        create: vi.fn().mockResolvedValue({ id: 'reg-solo', entryName: 'Belgium', status: 'PENDING', createdAt: new Date() }),
      },
      $transactionWithRetry: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
    };
    const svc = new TournamentsService(db as never, {} as never);
    const result = await svc.register('u-solo', 'solo-cup', { entryName: 'Belgium', inGameName: 'SoloIGN' });
    expect(result.success).toBe(true);
    expect(db.tournamentRegistration.create).toHaveBeenCalledTimes(1);
  });

  it('hard-blocks self-registration and squad joining on PRIVATE tournaments inside a league', async () => {
    const privateTournament = {
      id: 'winter-masters',
      leagueId: 'global-league',
      name: 'Winter Masters',
      visibility: 'PRIVATE',
      mode: 'TEAM',
      status: 'REGISTRATION_OPEN',
      registrationMode: 'OPEN',
      teamSize: 4,
      maxEntries: 16,
    };
    const db = {
      tournament: { findUnique: vi.fn().mockResolvedValue(privateTournament) },
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm-ordinary' }) },
    };
    const svc = new TournamentsService(db as never, {} as never);
    await expect(
      svc.register('ordinary-member', 'winter-masters', { entryName: 'Intruder FC', playerCodes: ['FCA-1', 'FCA-2', 'FCA-3', 'FCA-4'] }),
    ).rejects.toMatchObject({
      status: 403,
      response: { error: { code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED' } },
    });
    await expect(
      svc.joinSquad('ordinary-member', 'winter-masters', { entryName: 'Intruder FC' }),
    ).rejects.toMatchObject({
      status: 403,
      response: { error: { code: 'PRIVATE_TOURNAMENT_SELF_REGISTRATION_DISABLED' } },
    });
  });
});
