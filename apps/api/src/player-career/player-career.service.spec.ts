import { describe, expect, it, vi } from 'vitest';
import { PlayerCareerService } from './player-career.service.js';
import type { PrismaService } from '../database/prisma.service.js';

function setup(identity: {
  inGameName: string;
  gameUid: string | null;
  isVerified: boolean;
  lockedAt: Date | null;
} | null = {
  inGameName: 'Old Name',
  gameUid: 'old-uid',
  isVerified: false,
  lockedAt: null,
}) {
  const current = {
    id: 'user-1',
    fullName: 'Old Full Name',
    email: 'player@example.com',
    phoneNumber: null,
    createdAt: new Date('2026-01-01T00:00:00.000Z'),
    player: {
      id: 'player-1',
      playerCode: 'FCA-0001',
      profileImageUrl: null,
      identity,
    },
  };
  const tx = {
    user: {
      findUnique: vi.fn().mockResolvedValue(current),
      update: vi.fn().mockResolvedValue(undefined),
    },
    playerIdentity: {
      updateMany: vi.fn().mockResolvedValue({ count: 1 }),
    },
  };
  const prisma = {
    $transaction: vi.fn(async (callback: (value: typeof tx) => unknown) => callback(tx)),
  };
  return { service: new PlayerCareerService(prisma as unknown as PrismaService), tx };
}

describe('PlayerCareerService profile updates', () => {
  it('updates editable account and identity fields and never accepts email', async () => {
    const { service, tx } = setup();
    const result = await service.updateMyProfile('user-1', Object.assign({
      fullName: ' New Full Name ',
      phoneNumber: ' +15550100123 ',
      inGameName: ' New Name ',
      gameUid: ' new-uid ',
    }, { email: 'must-not-change@example.com' }));

    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { fullName: 'New Full Name', phoneNumber: '+15550100123' },
    });
    expect(tx.playerIdentity.updateMany).toHaveBeenCalledWith({
      where: { playerId: 'player-1', isVerified: false, lockedAt: null },
      data: {
        inGameName: 'New Name',
        inGameNameNormalized: 'new name',
        gameUid: 'new-uid',
      },
    });
    expect(result.data.profile.email).toBe('player@example.com');
    expect(tx.user.update.mock.calls[0][0].data.email).toBeUndefined();
  });

  it('rejects identity changes after verification or locking', async () => {
    const { service, tx } = setup({
      inGameName: 'Verified Name',
      gameUid: 'verified-uid',
      isVerified: true,
      lockedAt: new Date('2026-02-01T00:00:00.000Z'),
    });

    await expect(
      service.updateMyProfile('user-1', { inGameName: 'Attempted Change' }),
    ).rejects.toMatchObject({
      response: {
        error: { code: 'PLAYER_IDENTITY_LOCKED' },
      },
    });
    expect(tx.playerIdentity.updateMany).not.toHaveBeenCalled();
  });

  it('normalizes valid phone numbers and rejects invalid phone text', async () => {
    const { service, tx } = setup();
    await service.updateMyProfile('user-1', { phoneNumber: '98765 43210' });
    expect(tx.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { phoneNumber: '+919876543210' },
    });

    await expect(service.updateMyProfile('user-1', { phoneNumber: 'not-a-phone' })).rejects.toMatchObject({
      response: { error: { code: 'INVALID_WHATSAPP_NUMBER' } },
    });
  });
});

describe('PlayerCareerService dashboard latest activity', () => {
  it('fetches 15 matches on dashboard and sorts matchHistory and recentForm by confirmedAt descending', async () => {
    const makeMatch = (
      id: string,
      sequence: number,
      reviewedAt: Date | null,
      updatedAt: Date,
      homeScore: number,
      awayScore: number,
    ) => ({
      id,
      matchCode: `M-${id}`,
      status: 'COMPLETED',
      confirmedResultSubmissionId: `sub-${id}`,
      tournament: {
        id: 't-1',
        name: 'Cup',
        code: 'CUP',
        mode: 'SOLO',
        format: 'LEAGUE',
        competitionFormat: 'LEAGUE_ROUND_ROBIN',
        legType: 'SINGLE_LEG',
        duoAggregateEnabled: false,
        league: { id: 'l-1', name: 'Arena League' },
      },
      confirmedResult: {
        id: `sub-${id}`,
        homeScore,
        awayScore,
        duoGames: null,
        source: 'MANUAL',
        reviewedAt,
        updatedAt,
        statEvents: [],
      },
      fixture: {
        id: `fix-${id}`,
        groupId: null,
        phase: 'STAGE',
        sequence,
        matchday: sequence,
        roundNumber: sequence,
        roundName: `MD ${sequence}`,
        scheduledAt: reviewedAt ?? updatedAt,
        venue: null,
        homeRegistrationId: 'reg-home',
        awayRegistrationId: `reg-away-${id}`,
        status: 'COMPLETED',
        homeRegistration: {
          id: 'reg-home',
          entryName: 'My Club',
          members: [{ userId: 'user-1', user: { id: 'user-1', fullName: 'Me', player: { identity: { inGameName: 'Me' } } } }],
        },
        awayRegistration: {
          id: `reg-away-${id}`,
          entryName: `Opp ${id}`,
          members: [{ userId: `opp-${id}`, user: { id: `opp-${id}`, fullName: `Opp ${id}`, player: { identity: { inGameName: `Opp ${id}` } } } }],
        },
      },
    });

    const matchFindMany = vi.fn().mockResolvedValue([
      // Returned in updatedAt order: older confirmed match first because it was edited later
      makeMatch('edited-old', 1, new Date('2026-10-01T10:00:00.000Z'), new Date('2026-11-20T10:00:00.000Z'), 0, 1),
      makeMatch('newest', 2, new Date('2026-11-18T10:00:00.000Z'), new Date('2026-11-18T10:00:00.000Z'), 3, 1),
      makeMatch('middle', 3, new Date('2026-11-10T10:00:00.000Z'), new Date('2026-11-10T10:00:00.000Z'), 1, 1),
      makeMatch('second-newest', 4, null, new Date('2026-11-15T10:00:00.000Z'), 2, 0),
    ]);

    const prisma = {
      user: {
        findUnique: vi.fn().mockResolvedValue({
          id: 'user-1',
          fullName: 'Me',
          email: 'me@example.com',
          phoneNumber: null,
          createdAt: new Date('2026-01-01T00:00:00.000Z'),
          player: { playerCode: 'FCA-1', profileImageUrl: null, whatsappNumber: null, whatsappShareEnabled: false, identity: null },
          leagueMemberships: [{ id: 'lm-1', type: 'PRIMARY', joinedAt: new Date('2026-01-01T00:00:00.000Z'), league: { id: 'l-1', name: 'Arena League', code: 'AL', logoUrl: null, region: null } }],
        }),
      },
      playerTournamentStatistic: { findMany: vi.fn().mockResolvedValue([]) },
      tournamentRegistrationMember: { findMany: vi.fn().mockResolvedValue([]) },
      match: { findMany: matchFindMany },
      achievement: { count: vi.fn().mockResolvedValue(0) },
    };

    const service = new PlayerCareerService(prisma as unknown as PrismaService);
    const result = await service.getMyCareer('user-1', true);

    expect(matchFindMany.mock.calls[0][0].take).toBe(15);
    expect(result.data.matchHistory.map((m) => m.id)).toEqual([
      'newest',
      'second-newest',
      'middle',
    ]);
    // Recent form is oldest->newest across top 5 confirmed matches: [L, D, W, W]
    expect(result.data.lifetimeStatistics.form).toEqual(['L', 'D', 'W', 'W']);
  });
});
