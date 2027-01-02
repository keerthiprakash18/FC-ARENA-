import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TournamentFixturePreviewService } from './tournament-fixture-preview.service.js';

describe('TournamentFixturePreviewService.publishFixtures concurrency guard', () => {
  const defaultFixtures = [
    { id: 'f1', roundNumber: 1, bracketPosition: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2', groupId: null, nextFixtureId: null, loserNextFixtureId: null },
  ];
  const buildService = (txOverrides: Record<string, unknown>, txError?: unknown) => {
    const prisma = {
      tournament: {
        findUnique: vi.fn().mockResolvedValue({
          id: 't1',
          leagueId: 'l1',
          status: 'DRAFT',
          groupMode: 'SINGLE_GROUP',
          legType: 'SINGLE',
          competitionFormat: 'LEAGUE_ROUND_ROBIN',
        }),
      },
      fixture: {
        findMany: vi.fn().mockResolvedValue(defaultFixtures),
      },
      $transactionWithRetry: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
        if (txError) throw txError;
        return cb({
          fixture: {
            findMany: vi.fn().mockResolvedValue(defaultFixtures),
            updateMany: vi.fn().mockResolvedValue({ count: 0 }),
          },
          ...txOverrides,
        });
      }),
    };
    const auth = {
      assertTournamentAdminAccess: vi.fn().mockResolvedValue(undefined),
    };
    const service = new TournamentFixturePreviewService(prisma as never, auth as never);
    // Bypass unrelated fixture-set validation to test concurrency guard in isolation.
    vi.spyOn(service as never, 'validateFixtureSet' as never).mockResolvedValue(undefined as never);
    vi.spyOn(service as never, 'getAdminTournament' as never).mockResolvedValue({
      id: 't1',
      leagueId: 'l1',
      status: 'DRAFT',
      groupMode: 'SINGLE_GROUP',
      legType: 'SINGLE',
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
    } as never);
    return { service, prisma };
  };

  it('throws 409 FIXTURES_ALREADY_PUBLISHED when atomic claim returns count 0', async () => {
    const matchCreate = vi.fn();
    const { service } = buildService({
      fixture: {
        findMany: vi.fn().mockResolvedValue(defaultFixtures),
        updateMany: vi.fn().mockResolvedValue({ count: 0 }),
      },
      match: { findUnique: vi.fn(), create: matchCreate, update: vi.fn() },
      tournament: { update: vi.fn() },
    });

    await expect(service.publishFixtures('u1', 't1', {})).rejects.toBeInstanceOf(ConflictException);
    expect(matchCreate).not.toHaveBeenCalled();
  });

  it('maps Prisma P2002 unique constraint race to 409 ConflictException', async () => {
    const { service } = buildService({}, { code: 'P2002' });

    await expect(service.publishFixtures('u1', 't1', {})).rejects.toMatchObject({
      status: 409,
    });
  });

  it('validates ELITE_CUP schedules by participant presence, uniqueness, and effective degree instead of full round-robin', async () => {
    const prisma = {
      tournamentRegistration: {
        findMany: vi.fn().mockResolvedValue([
          { id: 'r1', groupId: null },
          { id: 'r2', groupId: null },
          { id: 'r3', groupId: null },
          { id: 'r4', groupId: null },
        ]),
      },
    };
    const service = new TournamentFixturePreviewService(prisma as never, {} as never);
    // 4 teams => capped degree = 3 (6 matches total). Give each team 2 matches (incomplete degree = 2, not 3).
    const underfilled = [
      { id: 'f1', groupId: null, roundNumber: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2' },
      { id: 'f2', groupId: null, roundNumber: 1, homeRegistrationId: 'r3', awayRegistrationId: 'r4' },
      { id: 'f3', groupId: null, roundNumber: 2, homeRegistrationId: 'r1', awayRegistrationId: 'r3' },
      { id: 'f4', groupId: null, roundNumber: 2, homeRegistrationId: 'r2', awayRegistrationId: 'r4' },
    ];
    await expect(
      (service as any).validateFixtureSet('t1', underfilled, 'SINGLE_LEG', 'ELITE_CUP', ['r1', 'r2', 'r3', 'r4'], undefined, prisma),
    ).rejects.toMatchObject({
      response: { error: { code: 'INVALID_ELITE_CUP_MATCH_COUNTS' } },
    });

    const validFull = [
      ...underfilled,
      { id: 'f5', groupId: null, roundNumber: 3, homeRegistrationId: 'r1', awayRegistrationId: 'r4' },
      { id: 'f6', groupId: null, roundNumber: 3, homeRegistrationId: 'r2', awayRegistrationId: 'r3' },
    ];
    await expect(
      (service as any).validateFixtureSet('t1', validFull, 'SINGLE_LEG', 'ELITE_CUP', ['r1', 'r2', 'r3', 'r4'], undefined, prisma),
    ).resolves.toBeUndefined();
  });
});
