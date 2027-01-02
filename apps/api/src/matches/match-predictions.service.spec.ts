import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { COIN_ECONOMY } from '../experience/coin-economy.js';
import { MatchPredictionsService } from './match-predictions.service.js';

const MATCH_ID = '11111111-1111-1111-1111-111111111111';

function buildMocks(overrides?: {
  status?: string;
  confirmedResultSubmissionId?: string | null;
  pendingSubmissions?: number;
  homeMembers?: string[];
  awayMembers?: string[];
  visibility?: 'PUBLIC' | 'LEAGUE';
  homeEntryName?: string | null;
  awayEntryName?: string | null;
  leagueMemberIds?: string[];
}) {
  const balances = new Map<string, number>();
  const coinEntries = new Set<string>();
  const leagueMemberIds = new Set(overrides?.leagueMemberIds ?? ['home-1', 'away-1', 'fan-1', 'fan-2']);
  const preds = new Map<string, { id: string; matchId: string; userId: string; pick: string; status: string; rewardCoins: number; settledAt: Date | null }>();

  const makeMember = (userId: string) => ({
    userId,
    user: {
      fullName: `Full ${userId}`,
      player: { identity: { inGameName: `IGN_${userId}` } },
    },
  });

  const match = {
    id: MATCH_ID,
    status: overrides?.status ?? 'SCHEDULED',
    confirmedResultSubmissionId: overrides?.confirmedResultSubmissionId ?? null,
    tournament: { id: 't1', name: 'ULC', leagueId: 'league-1', visibility: overrides?.visibility ?? 'LEAGUE' },
    fixture: {
      scheduledAt: new Date('2026-12-31T15:00:00Z'),
      roundName: 'Week 4',
      homeRegistration: {
        entryName: overrides?.homeEntryName === undefined ? 'Real' : overrides.homeEntryName,
        members: (overrides?.homeMembers ?? ['home-1']).map(makeMember),
      },
      awayRegistration: {
        entryName: overrides?.awayEntryName === undefined ? 'Barca' : overrides.awayEntryName,
        members: (overrides?.awayMembers ?? ['away-1']).map(makeMember),
      },
    },
    _count: { resultSubmissions: overrides?.pendingSubmissions ?? 0 },
  };

  const prisma = {
    leagueMember: {
      findUnique: vi.fn(async ({ where: { leagueId_userId } }) =>
        leagueMemberIds.has(leagueId_userId.userId) ? { id: `lm-${leagueId_userId.userId}` } : null,
      ),
      findMany: vi.fn(async ({ where: { userId } }) =>
        leagueMemberIds.has(userId) ? [{ leagueId: 'league-1' }] : [],
      ),
    },
    match: {
      findUnique: vi.fn().mockResolvedValue(match),
      findMany: vi.fn().mockResolvedValue([]),
    },
    matchPrediction: {
      findUnique: vi.fn(async ({ where: { matchId_userId } }) => preds.get(`${matchId_userId.matchId}:${matchId_userId.userId}`) ?? null),
      findMany: vi.fn(async ({ where }) => {
        return [...preds.values()].filter((p) => {
          if (where.matchId && p.matchId !== where.matchId) return false;
          if (where.status && typeof where.status === 'string' && p.status !== where.status) return false;
          return true;
        });
      }),
      groupBy: vi.fn(async () => {
        const grouped = new Map<string, number>();
        for (const p of preds.values()) grouped.set(p.pick, (grouped.get(p.pick) ?? 0) + 1);
        return [...grouped.entries()].map(([pick, count]) => ({ pick, _count: { _all: count } }));
      }),
      upsert: vi.fn(async ({ where: { matchId_userId }, create, update }) => {
        const key = `${matchId_userId.matchId}:${matchId_userId.userId}`;
        const existing = preds.get(key);
        const row = existing
          ? { ...existing, ...update }
          : { id: `p-${preds.size + 1}`, ...create, settledAt: null };
        preds.set(key, row);
        return row;
      }),
      updateMany: vi.fn(async ({ where, data }) => {
        let count = 0;
        for (const [k, v] of preds.entries()) {
          if (v.id === where.id && v.status === where.status) {
            preds.set(k, { ...v, ...data });
            count += 1;
          }
        }
        return { count };
      }),
      count: vi.fn().mockResolvedValue(0),
    },
    $executeRaw: vi.fn().mockResolvedValue(1),
    arenaCoinEntry: {
      findUnique: vi.fn(async ({ where: { userId_reference } }) =>
        coinEntries.has(`${userId_reference.userId}:${userId_reference.reference}`) ? { id: 'ok' } : null,
      ),
      create: vi.fn(async ({ data }) => {
        coinEntries.add(`${data.userId}:${data.reference}`);
        return data;
      }),
    },
    playerRewardWallet: {
      update: vi.fn(async ({ where: { userId }, data: { balance: { increment } } }) => {
        const next = (balances.get(userId) ?? 0) + increment;
        balances.set(userId, next);
        return { balance: next };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma)),
  };

  return { service: new MatchPredictionsService(prisma as never), preds, balances, prisma };
}

describe('MatchPredictionsService', () => {
  it('blocks participants from predicting their own match and locks after submission/completion', async () => {
    const { service } = buildMocks();
    await expect(service.submitPrediction('home-1', MATCH_ID, { pick: 'HOME' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.submitPrediction('fan-1', 'bad-id', { pick: 'HOME' })).rejects.toBeInstanceOf(NotFoundException);

    const { service: locked } = buildMocks({ pendingSubmissions: 1 });
    await expect(locked.submitPrediction('fan-1', MATCH_ID, { pick: 'HOME' })).rejects.toBeInstanceOf(ConflictException);
  });

  it('allows spectators to pick/update and idempotently settles winning picks with coins', async () => {
    const { service, balances, preds } = buildMocks();
    await service.submitPrediction('fan-1', MATCH_ID, { pick: 'AWAY' });
    await service.submitPrediction('fan-2', MATCH_ID, { pick: 'DRAW' });
    const updated = await service.submitPrediction('fan-1', MATCH_ID, { pick: 'HOME' });
    expect(updated.data.myPick?.pick).toBe('HOME');
    expect(updated.data.summary).toEqual({ total: 2, home: 1, draw: 1, away: 0 });

    const rewarded1 = await service.settleMatch(MATCH_ID, 3, 1);
    const rewarded2 = await service.settleMatch(MATCH_ID, 3, 1);
    expect(rewarded1).toBe(1);
    expect(rewarded2).toBe(0);
    expect(balances.get('fan-1')).toBe(COIN_ECONOMY.predictionWin);
    expect(balances.get('fan-2')).toBeUndefined();
    expect(preds.get(`${MATCH_ID}:fan-1`)?.status).toBe('WON');
    expect(preds.get(`${MATCH_ID}:fan-2`)?.status).toBe('LOST');
  });

  it('enforces league membership on private tournaments, allows PUBLIC, resolves SOLO names, and uses Serializable tx', async () => {
    const { service: privateSvc } = buildMocks({ visibility: 'LEAGUE', leagueMemberIds: ['home-1', 'away-1'] });
    await expect(privateSvc.getPrediction('outsider', MATCH_ID)).rejects.toBeInstanceOf(ForbiddenException);
    await expect(privateSvc.submitPrediction('outsider', MATCH_ID, { pick: 'HOME' })).rejects.toBeInstanceOf(ForbiddenException);

    const { service: publicSvc, prisma } = buildMocks({
      visibility: 'PUBLIC',
      leagueMemberIds: [],
      homeEntryName: null,
      awayEntryName: null,
    });
    const res = await publicSvc.submitPrediction('spectator', MATCH_ID, { pick: 'HOME' });
    expect(prisma.$transaction).toHaveBeenCalledWith(expect.any(Function), { isolationLevel: 'Serializable' });
    expect(res.data.homeName).toBe('IGN_home-1');
    expect(res.data.awayName).toBe('IGN_away-1');
  });

  it('locks LIVE matches, excludes LIVE and participant matches in listUpcoming, and aggregates leaderboard with groupBy', async () => {
    const { service: liveSvc } = buildMocks({ status: 'LIVE' });
    await expect(liveSvc.submitPrediction('fan-1', MATCH_ID, { pick: 'HOME' })).rejects.toBeInstanceOf(ConflictException);

    const { service, prisma } = buildMocks();
    await service.listUpcoming('fan-1');
    expect(prisma.match.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        status: { in: ['UNSCHEDULED', 'SCHEDULED', 'POSTPONED'] },
        fixture: expect.objectContaining({
          homeRegistration: { members: { none: { userId: 'fan-1' } } },
          awayRegistration: { members: { none: { userId: 'fan-1' } } },
        }),
      }),
    }));

    prisma.matchPrediction.groupBy.mockResolvedValueOnce([
      { userId: 'fan-1', status: 'WON', _count: { _all: 3 }, _sum: { rewardCoins: 75 } },
      { userId: 'fan-1', status: 'LOST', _count: { _all: 1 }, _sum: { rewardCoins: 0 } },
    ] as never);
    const lb = await service.getLeaderboard('fan-1');
    expect(prisma.matchPrediction.groupBy).toHaveBeenCalledWith(expect.objectContaining({
      by: ['userId', 'status'],
    }));
    expect(lb.data.leaders[0]).toMatchObject({ userId: 'fan-1', won: 3, total: 4, coins: 75, accuracy: 75 });
  });
});
