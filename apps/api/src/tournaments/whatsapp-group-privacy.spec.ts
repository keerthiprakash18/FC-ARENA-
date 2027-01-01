import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TournamentsService } from './tournaments.service.js';

const WA_URL = 'https://chat.whatsapp.com/AbCdEfGh123456';

function createTournamentFixture(overrides: Partial<Record<string, unknown>> = {}) {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    leagueId: '22222222-2222-4222-8222-222222222222',
    name: 'Weekend Cup',
    code: 'FCA-T-TEST01',
    status: 'REGISTRATION_OPEN',
    visibility: 'LEAGUE',
    registrationMode: 'APPROVAL',
    mode: 'SOLO',
    teamSize: 1,
    maxEntries: 16,
    whatsappGroupUrl: WA_URL,
    league: { id: '22222222-2222-4222-8222-222222222222', name: 'Test League', code: 'TST-1' },
    createdBy: { id: 'owner-1', fullName: 'Owner', player: null },
    _count: { fixtures: 0, registrations: 1 },
    ...overrides,
  };
}

describe('Tournament WhatsApp group link privacy & controls', () => {
  it('strips whatsappGroupUrl from getLeagueTournaments list payloads', async () => {
    const prisma = {
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }) },
      tournament: {
        findMany: vi
          .fn()
          .mockResolvedValueOnce([createTournamentFixture()])
          .mockResolvedValueOnce([])
          .mockResolvedValueOnce([]),
      },
      tournamentRegistration: { groupBy: vi.fn().mockResolvedValue([]) },
    };
    const auth = {
      isLeagueAdmin: vi.fn().mockResolvedValue(false),
      tournamentListScopes: vi.fn().mockResolvedValue({ review: {}, settings: {} }),
      visibleTournamentWhere: vi.fn().mockResolvedValue({}),
    };
    const service = new TournamentsService(prisma as never, auth as never);
    const res = await service.getLeagueTournaments('user-1', '22222222-2222-4222-8222-222222222222');
    expect(res.data.tournaments[0].whatsappGroupUrl).toBeUndefined();
  });

  it('hides whatsappGroupUrl from unapproved league members in getTournament', async () => {
    const prisma = {
      tournament: { findUnique: vi.fn().mockResolvedValue(createTournamentFixture()) },
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }) },
      tournamentRegistration: { count: vi.fn().mockResolvedValue(0) },
      tournamentRegistrationMember: { findFirst: vi.fn().mockResolvedValue(null) },
      fixture: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentGroup: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const auth = {
      canManageTournament: vi.fn().mockResolvedValue(false),
      assertCanAccessTournamentVisibility: vi.fn().mockResolvedValue(undefined),
      canManageFixtures: vi.fn().mockResolvedValue(false),
      canManageTournamentAdmins: vi.fn().mockResolvedValue(false),
      canManageTournamentPermission: vi.fn().mockResolvedValue(false),
    };
    const service = new TournamentsService(prisma as never, auth as never);
    const res = await service.getTournament('pending-user', '11111111-1111-4111-8111-111111111111');
    expect(res.data.tournament.whatsappGroupUrl).toBeNull();
  });

  it('returns whatsappGroupUrl to APPROVED members and admins in getTournament', async () => {
    const prisma = {
      tournament: { findUnique: vi.fn().mockResolvedValue(createTournamentFixture()) },
      leagueMember: { findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }) },
      tournamentRegistration: { count: vi.fn().mockResolvedValue(0) },
      tournamentRegistrationMember: { findFirst: vi.fn().mockResolvedValue({ id: 'reg-mem-1' }) },
      fixture: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentGroup: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const auth = {
      canManageTournament: vi.fn().mockResolvedValue(false),
      assertCanAccessTournamentVisibility: vi.fn().mockResolvedValue(undefined),
      canManageFixtures: vi.fn().mockResolvedValue(false),
      canManageTournamentAdmins: vi.fn().mockResolvedValue(false),
      canManageTournamentPermission: vi.fn().mockResolvedValue(false),
    };
    const service = new TournamentsService(prisma as never, auth as never);
    const approvedRes = await service.getTournament('approved-user', '11111111-1111-4111-8111-111111111111');
    expect(approvedRes.data.tournament.whatsappGroupUrl).toBe(WA_URL);

    auth.canManageTournament.mockResolvedValue(true);
    prisma.tournamentRegistrationMember.findFirst.mockResolvedValue(null);
    const adminRes = await service.getTournament('admin-user', '11111111-1111-4111-8111-111111111111');
    expect(adminRes.data.tournament.whatsappGroupUrl).toBe(WA_URL);
  });

  it('allows admin to rotate or clear whatsappGroupUrl in active tournaments and blocks cancelled ones', async () => {
    const updated = vi.fn().mockResolvedValue({});
    const auditCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      tournament: {
        findUnique: vi.fn().mockResolvedValue(createTournamentFixture({ status: 'ACTIVE' })),
      },
      $transactionWithRetry: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) =>
        cb({
          tournament: {
            findUnique: vi.fn().mockResolvedValue({ status: 'ACTIVE', whatsappGroupUrl: null }),
            update: updated,
          },
          auditLog: { create: auditCreate },
        }),
      ),
    };
    const auth = { assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined) };
    const service = new TournamentsService(prisma as never, auth as never);

    const saved = await service.updateWhatsappGroupUrl(
      'admin-1',
      '11111111-1111-4111-8111-111111111111',
      { whatsappGroupUrl: `${WA_URL}?mode=ac_t` },
    );
    expect(saved.data.whatsappGroupUrl).toBe(WA_URL);
    expect(updated).toHaveBeenCalledWith({
      where: { id: '11111111-1111-4111-8111-111111111111' },
      data: { whatsappGroupUrl: WA_URL },
    });
    expect(auditCreate).toHaveBeenCalled();

    prisma.tournament.findUnique.mockResolvedValue(createTournamentFixture({ status: 'CANCELLED' }));
    await expect(
      service.updateWhatsappGroupUrl('admin-1', '11111111-1111-4111-8111-111111111111', {
        whatsappGroupUrl: WA_URL,
      }),
    ).rejects.toThrow(ConflictException);
  });
});
