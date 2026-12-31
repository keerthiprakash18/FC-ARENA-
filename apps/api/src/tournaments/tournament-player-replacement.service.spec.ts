import { BadRequestException, ConflictException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { TournamentPlayerReplacementService } from './tournament-player-replacement.service.js';
import { memberSlotTimestamp, resolveSquadSlots } from './team-slots.js';

function createHarness(options?: {
  mode?: 'TEAM' | 'DUO' | 'SOLO';
  teamSize?: number;
  status?: string;
  baseTime?: Date;
  members?: Array<{ id: string; userId: string; playerCode: string; name: string; createdAt: Date }>;
  registeredByUserId?: string;
  notificationMemberIds?: string[];
  existingInTournament?: { id: string; registrationId: string } | null;
  confirmedMatches?: Array<{ id: string; confirmedResultSubmissionId: string }>;
  unconfirmedMatches?: Array<{ duoGameProgress: unknown }>;
  pendingSubmissions?: Array<{ id: string; matchId: string; duoGames: unknown }>;
}) {
  const baseTime = options?.baseTime ?? new Date('2026-12-01T10:00:00.000Z');
  const members = (
    options?.members ?? [
      { id: 'm-0', userId: 'u-cap', playerCode: 'FCA-P-000001', name: 'CapOne', createdAt: new Date(baseTime.getTime() + 500) },
      { id: 'm-1', userId: 'u-p1', playerCode: 'FCA-P-000002', name: 'PlayerTwo', createdAt: new Date(baseTime.getTime() + 1200) },
      { id: 'm-2', userId: 'u-p2', playerCode: 'FCA-P-000003', name: 'PlayerThree', createdAt: new Date(baseTime.getTime() + 2400) },
    ]
  ).map((m) => ({
    id: m.id,
    userId: m.userId,
    createdAt: new Date(m.createdAt.getTime()),
    user: {
      fullName: m.name,
      player: { playerCode: m.playerCode, identity: { inGameName: m.name } },
    },
  }));

  const state = {
    registeredByUserId: options?.registeredByUserId ?? 'u-cap',
    members,
  };
  const updatedMembers: Array<{ id: string; data: Record<string, unknown> }> = [];
  const upsertedSnapshots: Array<Record<string, unknown>> = [];
  const auditLogs: Array<Record<string, unknown>> = [];
  let updatedRegistration: Record<string, unknown> | null = null;

  const db = {
    tournament: {
      findUnique: vi.fn().mockResolvedValue({
        leagueId: 'league-1',
        status: options?.status ?? 'ACTIVE',
        mode: options?.mode ?? 'TEAM',
        teamSize: options?.teamSize ?? 3,
      }),
    },
    tournamentRegistration: {
      findUnique: vi.fn(async () => ({
        id: 'reg-1',
        tournamentId: 'tour-1',
        entryName: 'Alpha FC',
        groupId: 'grp-1',
        group: { name: 'Group A' },
        status: 'APPROVED',
        createdAt: baseTime,
        registeredByUserId: state.registeredByUserId,
        notificationMemberIds: options?.notificationMemberIds ?? [],
        members: state.members,
      })),
      update: vi.fn(async ({ data }: { data: { registeredByUserId?: string } }) => {
        updatedRegistration = data;
        if (data.registeredByUserId) state.registeredByUserId = data.registeredByUserId;
        return data;
      }),
    },
    player: {
      findUnique: vi.fn(async ({ where }: { where: { playerCode: string } }) => {
        const hit = state.members.find((m) => m.user.player.playerCode === where.playerCode);
        if (hit) {
          return {
            userId: hit.userId,
            playerCode: where.playerCode,
            identity: hit.user.player.identity,
            user: { fullName: hit.user.fullName, status: 'ACTIVE' },
          };
        }
        return {
          userId: 'u-sub',
          playerCode: where.playerCode,
          identity: { inGameName: 'SubStar' },
          user: { fullName: 'SubStar', status: 'ACTIVE' },
        };
      }),
    },
    leagueMember: {
      findUnique: vi.fn().mockResolvedValue({ id: 'lm-1' }),
    },
    tournamentRegistrationMember: {
      findUnique: vi.fn().mockResolvedValue(options?.existingInTournament ?? null),
      update: vi.fn(async ({ where, data }: { where: { id: string }; data: { userId?: string; createdAt?: Date } }) => {
        updatedMembers.push({ id: where.id, data });
        const target = state.members.find((m) => m.id === where.id);
        if (target) {
          if (data.userId) target.userId = data.userId;
          if (data.createdAt) target.createdAt = data.createdAt;
        }
        return target;
      }),
    },
    fixture: {
      count: vi.fn().mockResolvedValue(4),
    },
    match: {
      findMany: vi.fn(async ({ where }: { where: { confirmedResultSubmissionId?: unknown } }) => {
        if (where.confirmedResultSubmissionId === null) {
          return options?.unconfirmedMatches ?? [];
        }
        return (options?.confirmedMatches ?? []).map((m) => ({
          ...m,
          fixture: {
            homeRegistration: { id: 'reg-1', members: state.members.map((x) => ({ userId: x.userId })) },
            awayRegistration: { id: 'reg-2', members: [{ userId: 'u-away-0' }, { userId: 'u-away-1' }, { userId: 'u-away-2' }] },
          },
        }));
      }),
    },
    resultSubmission: {
      findMany: vi.fn().mockResolvedValue(options?.pendingSubmissions ?? []),
    },
    matchResultStatEvent: {
      upsert: vi.fn(async (args: Record<string, unknown>) => {
        upsertedSnapshots.push(args);
        return args;
      }),
    },
    auditLog: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data);
        return data;
      }),
    },
    $transactionWithRetry: vi.fn((work: (tx: typeof db) => Promise<unknown>) => work(db)),
  };

  const auth = {
    assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
  };

  vi.spyOn(db, '$transactionWithRetry');
  return {
    baseTime,
    db,
    state,
    updatedMembers,
    upsertedSnapshots,
    auditLogs,
    getUpdatedRegistration: () => updatedRegistration,
    service: new TournamentPlayerReplacementService(db as never, auth as never),
  };
}

describe('TournamentPlayerReplacementService', () => {
  it('normalizes legacy timestamps and preserves exact slot order when replacing Captain', async () => {
    const h = createHarness({
      confirmedMatches: [{ id: 'match-done', confirmedResultSubmissionId: 'sub-done' }],
      unconfirmedMatches: [
        { duoGameProgress: { revision: 1, games: [{ homePlayerId: 'u-cap', awayPlayerId: 'u-away-0', homeGoals: 2, awayGoals: 1, version: 1 }] } },
      ],
    });
    // Note: in unit test AuthorizationService is constructed directly on tx, so spy prototype
    const { AuthorizationService } = await import('../security/authorization.service.js');
    vi.spyOn(AuthorizationService.prototype, 'assertCanManageTournamentPermission').mockResolvedValue(undefined);

    const preview = await h.service.preview('admin-1', 'tour-1', 'reg-1', {
      outgoingUserId: 'u-cap',
      replacementPlayerCode: 'FCA-P-000099',
    });
    expect(preview.data.outgoing).toMatchObject({ slotIndex: 0, slotLabel: 'Captain' });
    expect(preview.data.liveSavedGameCount).toBe(1);

    const res = await h.service.replace('admin-1', 'tour-1', 'reg-1', {
      outgoingUserId: 'u-cap',
      replacementPlayerCode: 'FCA-P-000099',
    });
    expect(res.data.replacement).toMatchObject({ id: 'u-sub', slotIndex: 0, slotLabel: 'Captain' });

    // Confirmed match APPLY snapshot must freeze the OUTGOING roster BEFORE replacement.
    expect(h.upsertedSnapshots).toHaveLength(1);
    const createPayload = (h.upsertedSnapshots[0] as { create: { payload: { home: { userIds: string[] } } } }).create.payload;
    expect(createPayload.home.userIds).toEqual(['u-cap', 'u-p1', 'u-p2']);

    // All slots stay strictly in order after normalization + Captain replacement.
    const slots = resolveSquadSlots(h.state.members, h.baseTime, h.state.registeredByUserId, 3);
    expect(slots.map((s) => ({ userId: s.member.userId, slotIndex: s.slotIndex }))).toEqual([
      { userId: 'u-sub', slotIndex: 0 },
      { userId: 'u-p1', slotIndex: 1 },
      { userId: 'u-p2', slotIndex: 2 },
    ]);
    expect(h.getUpdatedRegistration()).toEqual({ registeredByUserId: 'u-sub' });
    expect(h.state.members[0].createdAt.getTime()).toBe(memberSlotTimestamp(h.baseTime, 0).getTime());
    expect(h.state.members[1].createdAt.getTime()).toBe(memberSlotTimestamp(h.baseTime, 1).getTime());
    expect(h.state.members[2].createdAt.getTime()).toBe(memberSlotTimestamp(h.baseTime, 2).getTime());
    expect(h.auditLogs[0]).toMatchObject({ action: 'TOURNAMENT_PLAYER_REPLACED' });
  });

  it('guides admins to Swap teammate slots when replacing with someone already in the same team', async () => {
    const h = createHarness({
      existingInTournament: { id: 'm-1', registrationId: 'reg-1' },
    });
    await expect(
      h.service.preview('admin-1', 'tour-1', 'reg-1', {
        outgoingUserId: 'u-cap',
        replacementPlayerCode: 'FCA-P-000002',
      }),
    ).rejects.toThrow(/Swap teammate slots/i);
  });

  it('swaps Category 1 (Slot 0) and Category 2 (Slot 1) without scrambling Slot 2 or creating replacement aliases', async () => {
    const { AuthorizationService } = await import('../security/authorization.service.js');
    vi.spyOn(AuthorizationService.prototype, 'assertCanManageTournamentPermission').mockResolvedValue(undefined);

    const h = createHarness({
      confirmedMatches: [{ id: 'match-done', confirmedResultSubmissionId: 'sub-done' }],
      unconfirmedMatches: [
        { duoGameProgress: { revision: 1, games: [{ homePlayerId: 'u-p1', awayPlayerId: 'u-away-1', homeGoals: 3, awayGoals: 0, version: 1 }] } },
      ],
    });
    const res = await h.service.swapSlots('admin-1', 'tour-1', 'reg-1', {
      firstUserId: 'u-cap',
      secondUserId: 'u-p1',
    });
    expect(res.data.liveSavedGameCount).toBe(1);
    expect(res.data.message).toMatch(/already-saved game/i);

    const slots = resolveSquadSlots(h.state.members, h.baseTime, h.state.registeredByUserId, 3);
    expect(slots.map((s) => ({ userId: s.member.userId, slotIndex: s.slotIndex }))).toEqual([
      { userId: 'u-p1', slotIndex: 0 },
      { userId: 'u-cap', slotIndex: 1 },
      { userId: 'u-p2', slotIndex: 2 },
    ]);
    // Must keep registeredByUserId untouched and log TOURNAMENT_SQUAD_SLOTS_SWAPPED (not REPLACED).
    expect(h.getUpdatedRegistration()).toBeNull();
    expect(h.upsertedSnapshots).toHaveLength(1);
    expect(h.auditLogs[0]).toMatchObject({ action: 'TOURNAMENT_SQUAD_SLOTS_SWAPPED' });
  });

  it('rejects swapping the same player with themselves or a non-member', async () => {
    const h = createHarness();
    await expect(
      h.service.swapSlots('admin-1', 'tour-1', 'reg-1', {
        firstUserId: 'u-cap',
        secondUserId: 'u-cap',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      h.service.swapSlots('admin-1', 'tour-1', 'reg-1', {
        firstUserId: 'u-cap',
        secondUserId: 'u-outsider',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('blocks replacing a player referenced in pending duoGames submissions and updates notificationMemberIds', async () => {
    const { AuthorizationService } = await import('../security/authorization.service.js');
    vi.spyOn(AuthorizationService.prototype, 'assertCanManageTournamentPermission').mockResolvedValue(undefined);

    const blocked = createHarness({
      pendingSubmissions: [
        { id: 'sub-pending', matchId: 'm-1', duoGames: [{ homePlayerId: 'u-cap', awayPlayerId: 'u-away-0', homeGoals: 1, awayGoals: 0 }] },
      ],
    });
    const preview = await blocked.service.preview('admin-1', 'tour-1', 'reg-1', {
      outgoingUserId: 'u-cap',
      replacementPlayerCode: 'FCA-P-000099',
    });
    expect(preview.data.pendingOutgoingSubmissionCount).toBe(1);
    await expect(
      blocked.service.replace('admin-1', 'tour-1', 'reg-1', {
        outgoingUserId: 'u-cap',
        replacementPlayerCode: 'FCA-P-000099',
      }),
    ).rejects.toThrow(ConflictException);

    const allowed = createHarness({ notificationMemberIds: ['u-cap', 'u-p1'] });
    await allowed.service.replace('admin-1', 'tour-1', 'reg-1', {
      outgoingUserId: 'u-cap',
      replacementPlayerCode: 'FCA-P-000099',
    });
    expect(allowed.getUpdatedRegistration()).toEqual({
      registeredByUserId: 'u-sub',
      notificationMemberIds: ['u-sub', 'u-p1'],
    });
  });
});
