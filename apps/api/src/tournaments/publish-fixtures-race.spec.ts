import { ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TournamentFixturePreviewService } from './tournament-fixture-preview.service.js';

describe('TournamentFixturePreviewService.publishFixtures concurrency guard', () => {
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
        findMany: vi.fn().mockResolvedValue([
          { id: 'f1', roundNumber: 1, bracketPosition: 1, homeRegistrationId: 'r1', awayRegistrationId: 'r2', groupId: null, nextFixtureId: null, loserNextFixtureId: null },
        ]),
      },
      $transaction: vi.fn(async (cb: (tx: unknown) => Promise<unknown>) => {
        if (txError) throw txError;
        return cb(txOverrides);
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
      fixture: { updateMany: vi.fn().mockResolvedValue({ count: 0 }) },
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
});
