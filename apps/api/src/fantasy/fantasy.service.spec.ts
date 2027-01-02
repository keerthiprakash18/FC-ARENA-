import { afterEach, describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../database/prisma.service.js';
import type { AuthorizationService } from '../security/authorization.service.js';
import { FantasyService, computeFantasyTransferWindow } from './fantasy.service.js';
import { FantasyNotificationsService } from './fantasy-notifications.service.js';
import { FANTASY_RULES } from './fantasy.engine.js';

afterEach(() => vi.unstubAllEnvs());
describe('Fantasy release gate and scoped privileges', () => {
  it('answers flag-off config without querying optional tables or roles', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'false');
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    expect((await service.config('user')).data).toMatchObject({ enabled: false, virtualCurrency: true, manageableTournaments: [] });
    await expect(service.contests('user')).rejects.toThrow(/not available/);
    await expect(service.resultsChanged('tournament')).resolves.toBeUndefined();
  });
  it.each(['TOURNAMENT', 'LEAGUE'])('recognizes a scoped %s MATCH_OFFICIAL as a result insider', async scope => {
    const authorization = { hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn(async (_user: string, role: string, actualScope: string) => role === 'MATCH_OFFICIAL' && actualScope === scope) };
    const prisma = { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) } };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const policy = service as unknown as { adminParticipant(userId: string, tournamentId: string): Promise<boolean> };
    expect(await policy.adminParticipant('official', 'tournament')).toBe(true);
    expect(authorization.hasScopedRole).toHaveBeenCalledWith('official', 'MATCH_OFFICIAL', scope, scope === 'LEAGUE' ? 'league' : 'tournament');
  });
  it('uses the specific settings permission for administration', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const authorization = { assertCanManageTournamentPermission: vi.fn().mockRejectedValue(new Error('MANAGE_SETTINGS required')) };
    const service = new FantasyService({} as PrismaService, authorization as unknown as AuthorizationService);
    await expect(service.createContest('fixture-only-admin', 'tournament', {})).rejects.toThrow('MANAGE_SETTINGS required');
    expect(authorization.assertCanManageTournamentPermission).toHaveBeenCalledWith('fixture-only-admin', 'tournament', 'MANAGE_SETTINGS');
  });
});

describe('Fantasy finalization after official changes', () => {
  function fixture(verified: boolean) {
    return { fixtureId: 'fixture', homeRegistrationId: 'a', awayRegistrationId: 'b', fixture: {
      id: 'fixture', status: verified ? 'COMPLETED' : 'SCHEDULED', sequence: 1, homeRegistrationId: 'a', awayRegistrationId: 'b',
      match: verified ? { id: 'match', status: 'COMPLETED', confirmedResultSubmissionId: 'result', disputes: [],
        confirmedResult: { id: 'result', status: 'CONFIRMED', homeScore: 1, awayScore: 1, duoGames: null,
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'a', userIds: ['a'] }, away: { registrationId: 'b', userIds: ['b'] } } }] } } : null } };
  }
  it.each([false, true])('reopens invalidated final rounds and preserves canonical corrected finality (verified=%s)', async verified => {
    const round = { id: 'round', status: 'FINALIZED', finalizedAt: new Date(), fixtures: [fixture(verified)], valuations: [], sourceHash: 'old', revision: 1 };
    const contest = { id: 'contest', tournamentId: 'tournament', status: 'COMPLETED', rules: FANTASY_RULES,
      tournament: { mode: 'SOLO', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' }, assets: [], entries: [], rounds: [round] };
    const tx = { fantasyRound: { update: vi.fn().mockResolvedValue({}) }, fantasyContest: { update: vi.fn().mockResolvedValue({}) }, auditLog: { create: vi.fn().mockResolvedValue({}) } };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { recalculate(tx: unknown, contest: unknown, round: unknown, now: Date): Promise<void> };
    await internal.recalculate(tx, contest, round, new Date());
    expect(round.status).toBe(verified ? 'FINALIZED' : 'LOCKED');
    expect(contest.status).toBe(verified ? 'COMPLETED' : 'PAUSED');
    expect(round.revision).toBe(2);
    expect(tx.fantasyContest.update).toHaveBeenCalledTimes(verified ? 0 : 1);
    expect(tx.auditLog.create.mock.calls.some(([input]) => input.data.action === 'FANTASY_FINALIZATION_REOPENED')).toBe(!verified);
  });
});

describe('Fantasy historical valuation source', () => {
  it('uses frozen old rosters, globally chronological form and per-game Duo historical goals', async () => {
    const sample = (id: string, tournamentId: string, reviewedAt: string, gameCount: number) => ({
      id, tournamentId, sequence: 1, status: 'COMPLETED', updatedAt: new Date(reviewedAt), homeRegistrationId: 'old-registration', awayRegistrationId: 'opponent',
      match: { id: `match-${id}`, status: 'COMPLETED', confirmedResultSubmissionId: `result-${id}`, disputes: [],
        confirmedResult: { id: `result-${id}`, status: 'CONFIRMED', reviewedAt: new Date(reviewedAt), homeScore: gameCount === 2 ? 5 : 10, awayScore: gameCount === 2 ? 3 : 6,
          duoGames: Array.from({ length: gameCount }, (_, index) => ({ homePlayerId: index % 2 ? 'a2' : 'a1', awayPlayerId: index % 2 ? 'b2' : 'b1', homeGoals: index % 2 ? 2 : 3, awayGoals: index % 2 ? 2 : 1 })),
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'old-registration', userIds: ['a1', 'a2'] }, away: { registrationId: 'opponent', userIds: ['b1', 'b2'] } } }] } } });
    const fixtures = [sample('new', 't2', '2026-12-01', 4), sample('old', 't1', '2026-11-01', 2)];
    const tx = { fixture: { findMany: vi.fn().mockResolvedValue(fixtures) }, tournament: { findMany: vi.fn().mockResolvedValue([
      { id: 't2', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' }, { id: 't1', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' }]) } };
    const contest = { tournament: { mode: 'DUO', leagueId: 'league' }, assets: [{ registration: { members: [{ userId: 'a1' }, { userId: 'a2' }] } }] };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { history(tx: unknown, contest: unknown): Promise<Map<string, Array<{ scored: number; conceded: number }>>> };
    const history = await internal.history(tx, contest);
    expect(history.get('a1,a2')).toEqual([{ scored: 2.5, conceded: 1.5 }, { scored: 2.5, conceded: 1.5 }]);
    const query = JSON.stringify(tx.fixture.findMany.mock.calls[0]);
    expect(query).toContain('array_contains'); expect(query).toContain('PUBLIC'); expect(query).toContain('DUO');
    expect(tx.tournament.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('Fantasy manager eligibility snapshots', () => {
  const selected = [{ assetId: 'asset-a', name: 'A', price: 18 }, { assetId: 'asset-b', name: 'B', price: 18 }];
  const squad = (id: string, roundId: string, lockedAt: Date | null = null) => ({ id, roundId, picks: selected,
    captainAssetId: 'asset-a', viceCaptainAssetId: 'asset-b', lockedAt, points: -400, transferPenaltyPoints: 400, breakdown: [] });
  const tournament = { status: 'ACTIVE', id: 'tournament', createdByUserId: 'organizer', leagueId: 'league', mode: 'SOLO',
    competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' };

  it('rejects a manager promoted before another squad save', async () => {
    const authorization = { hasTournamentPermission: vi.fn().mockResolvedValue(true) };
    const prisma = { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) } };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as { prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<unknown> };
    await expect(internal.prepareSquad({}, { tournament: { status: 'ACTIVE' }, status: 'OPEN', tournamentId: 'tournament',
      rules: { ...FANTASY_RULES, allowAdminParticipation: false },
      rounds: [{ id: 'current', status: 'OPEN', deadlineAt: new Date(Date.now() + 60_000) }] }, 'promoted',
    { roundId: 'current', expectedRevision: 1 }, new Date())).rejects.toThrow(/administrators cannot enter/);
  });

  it('excludes a promoted manager at lock while retaining picks and already locked history', async () => {
    const now = new Date();
    const earlier = new Date(now.getTime() - 60_000);
    const prior = squad('historical', 'prior', earlier);
    const excluded = squad('excluded', 'current');
    const eligible = squad('eligible', 'current');
    const round = { id: 'current', status: 'OPEN', deadlineAt: earlier, lockedAt: null };
    const contest = { id: 'contest', tournamentId: 'tournament', tournament, rules: { ...FANTASY_RULES, allowAdminParticipation: false }, entries: [
      { id: 'promoted-entry', managerUserId: 'promoted', squads: [prior, excluded] },
      { id: 'eligible-entry', managerUserId: 'eligible', squads: [eligible] },
    ] };
    const tx = { user: { findMany: vi.fn().mockResolvedValue([{ id: 'promoted' }]) },
      fantasySquad: { updateMany: vi.fn().mockResolvedValue({ count: 1 }) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) }, auditLog: { create: vi.fn().mockResolvedValue({}) } };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { lockRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string | null): Promise<void> };
    await internal.lockRound(tx, contest, round, now, null);
    expect(excluded).toMatchObject({ lockedAt: null, points: 0, picks: selected, breakdown: [] });
    expect(eligible.lockedAt).toEqual(now);
    expect(prior).toMatchObject({ lockedAt: earlier, points: -400, picks: selected });
    expect(tx.fantasySquad.updateMany).toHaveBeenCalledWith({ where: { roundId: 'current', entryId: { in: ['promoted-entry'] } },
      data: { lockedAt: null, points: 0, breakdown: [] } });
    expect(tx.auditLog.create.mock.calls.some(([input]) => input.data.action === 'FANTASY_MANAGERS_EXCLUDED' && input.data.metadata.checkpoint === 'LOCK')).toBe(true);
    const query = JSON.stringify(tx.user.findMany.mock.calls[0]);
    for (const role of ['SUPER_ADMIN', 'OWNER', 'VERIFY_SCORES', 'MANAGE_RESULTS', 'MANAGE_SETTINGS', 'TOURNAMENT_ADMIN', 'MATCH_OFFICIAL']) expect(query).toContain(role);
    await internal.lockRound(tx, contest, round, new Date(now.getTime() + 1000), null);
    expect(tx.user.findMany).toHaveBeenCalledTimes(1);
    expect(eligible.lockedAt).toEqual(now);
  });

  it('does not carry a promoted manager forward and leaves the prior squad intact', async () => {
    const now = new Date();
    const priorSquad = squad('prior-squad', 'prior', now);
    const previous = { id: 'prior', number: 1, status: 'FINALIZED', valuations: [] };
    const round = { id: 'next', number: 2, status: 'DRAFT', deadlineAt: new Date(now.getTime() + 60_000),
      squadSize: 2, fixtures: [{ fixtureId: 'fixture' }] };
    const assets = ['a', 'b'].map(id => ({ id: `asset-${id}`, registrationId: id, initialMemberIds: [id],
      registration: { status: 'APPROVED', members: [{ userId: id }] } }));
    const contest = { id: 'contest', tournamentId: 'tournament', tournament, budget: 100, assets, rules: { ...FANTASY_RULES, allowAdminParticipation: false },
      rounds: [previous, round], entries: [{ id: 'promoted-entry', managerUserId: 'promoted', squads: [priorSquad] },
        { id: 'eligible-entry', managerUserId: 'eligible', squads: [squad('eligible-prior', 'prior', now)] }] };
    const tx = { user: { findMany: vi.fn().mockResolvedValue([{ id: 'promoted' }]) },
      fantasyValuation: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) }, fantasyRoundFixture: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) }, fantasySquad: { create: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) } };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as {
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      validateRoundFixtures(): Promise<unknown[]>; initializeAssets(): Promise<void>; load(): Promise<unknown>; history(): Promise<Map<string, unknown[]>>;
    };
    vi.spyOn(internal, 'validateRoundFixtures').mockResolvedValue([{ id: 'fixture', publishedAt: now, homeRegistrationId: 'a', awayRegistrationId: 'b' }]);
    vi.spyOn(internal, 'initializeAssets').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets });
    vi.spyOn(internal, 'history').mockResolvedValue(new Map());
    await internal.openRound(tx, contest, round, now, 'organizer');
    expect(tx.user.findMany).toHaveBeenCalledTimes(1);
    expect(tx.fantasySquad.create).toHaveBeenCalledTimes(1);
    expect(tx.fantasySquad.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ entryId: 'eligible-entry', roundId: 'next' }) }));
    expect(priorSquad).toMatchObject({ lockedAt: now, points: -400, picks: selected });
    expect(tx.auditLog.create.mock.calls.some(([input]) => input.data.action === 'FANTASY_MANAGERS_EXCLUDED' && input.data.metadata.checkpoint === 'CARRYOVER')).toBe(true);
  });

  it('recalculates locked historical squads without rechecking roles, skips exclusions, and links notifications to the contest page', async () => {
    const now = new Date();
    const fixture = { id: 'fixture', sequence: 1, status: 'COMPLETED', homeRegistrationId: 'a', awayRegistrationId: 'b',
      match: { id: 'match', status: 'COMPLETED', confirmedResultSubmissionId: 'result', disputes: [],
        confirmedResult: { id: 'result', status: 'CONFIRMED', homeScore: 1, awayScore: 0, duoGames: null,
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'a', userIds: ['a'] }, away: { registrationId: 'b', userIds: ['b'] } } }] } } };
    const round = { id: 'current', status: 'FINALIZED', sourceHash: null, revision: 0, name: 'Round',
      fixtures: [{ fixtureId: 'fixture', homeRegistrationId: 'a', awayRegistrationId: 'b', fixture }],
      valuations: [{ assetId: 'asset-a', memberIds: ['a'] }, { assetId: 'asset-b', memberIds: ['b'] }] };
    const contest = { id: 'contest', tournamentId: 'tournament', status: 'OPEN', tournament, rules: FANTASY_RULES,
      assets: [{ id: 'asset-a', registrationId: 'a', name: 'A' }, { id: 'asset-b', registrationId: 'b', name: 'B' }],
      entries: [{ id: 'former-manager', managerUserId: 'now-an-admin', squads: [{ ...squad('historical', 'current', now), transferPenaltyPoints: 0 }] },
        { id: 'excluded-entry', managerUserId: 'promoted-before-lock', squads: [{ ...squad('excluded', 'current'), points: 0 }] }] };
    const tx = { user: { findMany: vi.fn() }, fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) }, notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) } };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { recalculate(tx: unknown, contest: unknown, round: unknown, now: Date): Promise<void> };
    await internal.recalculate(tx, contest, round, now);
    expect(tx.user.findMany).not.toHaveBeenCalled();
    expect(tx.fantasySquad.update).toHaveBeenCalledTimes(1);
    expect(tx.fantasySquad.update).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'historical' }, data: expect.objectContaining({ points: 3000 }) }));
    expect(tx.notification.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ href: '/fantasy/contest' }) }));
  });

  it('omits excluded and not-yet-locked squads from rankings while retaining prior valid points', async () => {
    const prior = { id: 'prior', status: 'FINALIZED' };
    const current = { id: 'current', status: 'LOCKED' };
    const contest = { status: 'OPEN', rounds: [prior, current], entries: [
      { id: 'promoted-entry', managerUserId: 'promoted', name: 'Prior manager', manager: { fullName: 'Promoted' },
        squads: [{ ...squad('history', 'prior', new Date()), points: 1200, transferPenaltyPoints: 0 }, { ...squad('excluded', 'current'), points: 0 }] },
      { id: 'new-entry', managerUserId: 'new', name: 'Unscored', manager: { fullName: 'New' }, squads: [squad('unlocked', 'current')] },
    ] };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { access(): Promise<unknown>; reconcile(): Promise<void>; load(): Promise<unknown> };
    vi.spyOn(internal, 'access').mockResolvedValue({});
    vi.spyOn(internal, 'reconcile').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValue(contest);
    expect((await service.leaderboard('promoted', 'contest')).data.rows).toEqual([expect.objectContaining({ entryId: 'promoted-entry', points: 12 })]);
    expect((await service.leaderboard('promoted', 'contest', 'current')).data.rows).toEqual([]);
  });
});


describe('Fantasy starts with the tournament', () => {
  it.each(['DRAFT', 'REGISTRATION_OPEN', 'REGISTRATION_CLOSED', 'COMPLETED', 'CANCELLED'])('blocks opening and squad writes when tournament is %s', async status => {
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as {
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      prepareSquad(tx: unknown, contest: unknown, actor: string, dto: unknown, now: Date): Promise<void>;
    };
    await expect(internal.openRound({}, { tournament: { status } }, {}, new Date(), 'admin')).rejects.toThrow(/Start the tournament/);
    await expect(internal.prepareSquad({}, { tournament: { status } }, 'manager', {}, new Date())).rejects.toThrow(/Start the tournament/);
  });
});

describe('Fantasy transfer cadence windows (weekly and every 5 rounds)', () => {
  const tournament = { status: 'ACTIVE', id: 'tournament', createdByUserId: 'organizer', leagueId: 'league', mode: 'SOLO',
    competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' };
  const makeAsset = (id: string) => ({ id, registrationId: id, name: id.toUpperCase(), initialMemberIds: [],
    registration: { status: 'APPROVED', members: [{ userId: `u-${id}` }] } });
  const round = (id: string, number: number, status: string, offsetDays: number, availableIds: string[]) => ({
    id, number, status, squadSize: 2, deadlineAt: new Date(Date.now() + offsetDays * 86_400_000),
    fixtures: [{ fixtureId: `fix-${number}`, fixture: { status: 'SCHEDULED', match: null, scheduledAt: null } }],
    valuations: ['a', 'b', 'c'].map(assetId => ({ assetId, price: 20, available: availableIds.includes(assetId), memberIds: [`u-${assetId}`] })),
  });
  const makeService = () => {
    const authorization = { hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const prisma = { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) } };
    return new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
  };

  it('blocks healthy changes inside the 7-day weekly window, permits emergency unavailable swaps, and unlocks after 7 days', async () => {
    const service = makeService();
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ transfersUsed: number; penalty: number }>;
    };
    const r1Locked = new Date(Date.now() - 2 * 86_400_000);
    const priorSquad = { id: 'sq1', roundId: 'r1', picks: [{ assetId: 'a', name: 'A', price: 20 }, { assetId: 'b', name: 'B', price: 20 }],
      captainAssetId: 'a', viceCaptainAssetId: 'b', lockedAt: r1Locked, createdAt: r1Locked, transfersUsed: 0, transferPenaltyPoints: 0, revision: 1 };
    const baseContest = (availableIds: string[]) => ({
      id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 1, transferPenalty: 4,
      rules: { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7 },
      tournament, assets: ['a', 'b', 'c'].map(makeAsset),
      rounds: [round('r1', 1, 'FINALIZED', -2, ['a', 'b', 'c']), round('r2', 2, 'OPEN', 5, availableIds)],
      entries: [{ id: 'entry-1', managerUserId: 'manager', name: 'My XI', squads: [priorSquad], transfers: [] }],
    });
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    // Inside 7 days: replacing healthy 'b' with 'c' is rejected.
    await expect(internal.prepareSquad(tx, baseContest(['a', 'b', 'c']), 'manager',
      { roundId: 'r2', name: 'My XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date())).rejects.toThrow(/Weekly team lock active/);
    // Inside 7 days: replacing unavailable 'b' with 'c' succeeds free of transfer penalty!
    const emergency = await internal.prepareSquad(tx, baseContest(['a', 'c']), 'manager',
      { roundId: 'r2', name: 'My XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date());
    expect(emergency.penalty).toBe(0);
    // After 7 days: replacing healthy 'b' with 'c' unlocks cleanly!
    const r1Old = new Date(Date.now() - 8 * 86_400_000);
    priorSquad.lockedAt = r1Old; priorSquad.createdAt = r1Old;
    const unlocked = await internal.prepareSquad(tx, baseContest(['a', 'b', 'c']), 'manager',
      { roundId: 'r2', name: 'My XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date());
    expect(unlocked.transfersUsed).toBe(1); expect(unlocked.penalty).toBe(0);
  });

  it('enforces every-5-rounds cadence (locked rounds 2-5, open round 6) and permits latecomer joining', async () => {
    const service = makeService();
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ transfersUsed: number }>;
    };
    const priorSquad = { id: 'sq1', roundId: 'r1', picks: [{ assetId: 'a', name: 'A', price: 20 }, { assetId: 'b', name: 'B', price: 20 }],
      captainAssetId: 'a', viceCaptainAssetId: 'b', lockedAt: new Date(), createdAt: new Date(), transfersUsed: 0, transferPenaltyPoints: 0, revision: 1 };
    const roundsLocked = [round('r1', 1, 'FINALIZED', -2, ['a', 'b', 'c']), round('r2', 2, 'OPEN', 5, ['a', 'b', 'c'])];
    const contest = (rounds: typeof roundsLocked) => ({
      id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 2, transferPenalty: 4,
      rules: { ...FANTASY_RULES, transferCadence: 'EVERY_5_ROUNDS', transferIntervalRounds: 5, allowLateJoin: true },
      tournament, assets: ['a', 'b', 'c'].map(makeAsset), rounds,
      entries: [{ id: 'entry-1', managerUserId: 'manager', name: 'My XI', squads: [priorSquad], transfers: [] }],
    });
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    await expect(internal.prepareSquad(tx, contest(roundsLocked), 'manager',
      { roundId: 'r2', name: 'My XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date())).rejects.toThrow(/Round 6/);
    // Latecomer with no entry can still join Round 2 cleanly
    const latecomer = await internal.prepareSquad(tx, contest(roundsLocked), 'newcomer',
      { roundId: 'r2', name: 'Late XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date());
    expect(latecomer.transfersUsed).toBe(0);
    // Round 6 unlocks transfers for existing manager
    const r5Prior = { ...priorSquad, id: 'sq5', roundId: 'r5' };
    const sixRounds = [round('r1', 1, 'FINALIZED', -10, ['a', 'b', 'c']), round('r5', 5, 'FINALIZED', -2, ['a', 'b', 'c']), round('r6', 6, 'OPEN', 3, ['a', 'b', 'c'])];
    const r6Contest = contest(sixRounds); r6Contest.entries[0].squads.push(r5Prior);
    const unlocked = await internal.prepareSquad(tx, r6Contest, 'manager',
      { roundId: 'r6', name: 'My XI', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0 }, new Date());
    expect(unlocked.transfersUsed).toBe(1);
  });

  it('allows organisers and tournament admins to participate by default when allowAdminParticipation is enabled', async () => {
    const authorization = { hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(true) };
    const prisma = { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) } };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ budgetUsed: number }>;
    };
    const r1 = round('r1', 1, 'OPEN', 5, ['a', 'b', 'c']);
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    const result = await internal.prepareSquad(tx, {
      id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 2, transferPenalty: 4,
      rules: { ...FANTASY_RULES, allowAdminParticipation: true }, tournament, assets: ['a', 'b', 'c'].map(makeAsset), rounds: [r1], entries: [],
    }, 'league-owner-admin', { roundId: 'r1', name: 'Owner XI', assetIds: ['a', 'b'], captainAssetId: 'a', viceCaptainAssetId: 'b', expectedRevision: 0 }, new Date());
    expect(result.budgetUsed).toBe(40);
  });

  it('allows pre-fixture rounds to open and accept squads while REGISTRATION_OPEN when allowPreFixtureRounds is enabled', async () => {
    const authorization = { hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const prisma = { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) } };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ budgetUsed: number }>;
      initializeAssets(): Promise<void>; load(): Promise<unknown>; history(): Promise<Map<string, unknown[]>>;
    };
    const now = new Date();
    const assets = ['a', 'b', 'c'].map(id => ({ id: `asset-${id}`, registrationId: id, name: id.toUpperCase(), initialMemberIds: [id],
      registration: { status: 'APPROVED', members: [{ userId: id }] } }));
    const draftRound = { id: 'r1', number: 1, status: 'DRAFT', deadlineAt: new Date(now.getTime() + 86_400_000), squadSize: 2, fixtures: [], valuations: [] };
    const contest = { id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 2, transferPenalty: 4,
      rules: { ...FANTASY_RULES, allowPreFixtureRounds: true, allowAdminParticipation: true },
      tournament: { status: 'REGISTRATION_OPEN', mode: 'SOLO', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 1 },
      assets, rounds: [draftRound], entries: [] };
    const tx = {
      fantasyValuation: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
    };
    vi.spyOn(internal, 'initializeAssets').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets });
    vi.spyOn(internal, 'history').mockResolvedValue(new Map());
    await internal.openRound(tx, contest, draftRound, now, 'admin');
    expect(tx.fantasyValuation.create).toHaveBeenCalledTimes(3);
    expect(tx.fantasyRound.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status: 'OPEN' }) }));
    draftRound.status = 'OPEN';
    draftRound.valuations = assets.map(a => ({ assetId: a.id, price: 18, available: true, memberIds: a.initialMemberIds })) as never[];
    const saved = await internal.prepareSquad(tx, contest, 'manager',
      { roundId: 'r1', name: 'Pre-draw XI', assetIds: ['asset-a', 'asset-b'], captainAssetId: 'asset-a', viceCaptainAssetId: 'asset-b', expectedRevision: 0 }, now);
    expect(saved.budgetUsed).toBe(36);
  });

  it('supports PLAYERS selection mode across clubs, individual duoGames scoring, VC fallback, and live OPEN leaderboard', async () => {
    const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const now = new Date();
    const contestState: Record<string, unknown> = {};
    const prisma: Record<string, unknown> = {
      tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }) },
      fantasyContest: {
        findFirst: vi.fn().mockResolvedValue({ tournamentId: 'tournament' }),
        findUnique: vi.fn().mockImplementation(async () => contestState.value),
        findUniqueOrThrow: vi.fn().mockImplementation(async () => contestState.value),
        update: vi.fn().mockResolvedValue({}),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ budgetUsed: number; picks: Array<{ assetId: string; name: string; price: number }> }>;
      recalculate(tx: unknown, contest: unknown, round: unknown, now: Date): Promise<void>;
      initializeAssets(): Promise<void>; load(): Promise<unknown>; history(): Promise<Map<string, unknown[]>>;
    };
    const clubMembers = (ids: string[]) => ids.map(uid => ({ userId: uid, user: { id: uid, fullName: uid.toUpperCase(), player: null } }));
    const assets = [
      { id: 'club-a', registrationId: 'reg-a', name: 'Club A', logoUrl: null, initialMemberIds: ['p1', 'p2'], registration: { id: 'reg-a', status: 'APPROVED', teamName: 'Club A', logoUrl: null, members: clubMembers(['p1', 'p2']) } },
      { id: 'club-b', registrationId: 'reg-b', name: 'Club B', logoUrl: null, initialMemberIds: ['p3', 'p4'], registration: { id: 'reg-b', status: 'APPROVED', teamName: 'Club B', logoUrl: null, members: clubMembers(['p3', 'p4']) } },
      { id: 'club-c', registrationId: 'reg-c', name: 'Club C', logoUrl: null, initialMemberIds: ['p5', 'p6'], registration: { id: 'reg-c', status: 'APPROVED', teamName: 'Club C', logoUrl: null, members: clubMembers(['p5', 'p6']) } },
    ];
    const draftRound = { id: 'r1', number: 1, status: 'DRAFT', deadlineAt: new Date(now.getTime() + 86_400_000), squadSize: 3, revision: 0, lastScoredAt: null, sourceHash: null, fixtures: [], valuations: [] as Array<Record<string, unknown>> };
    const contest = {
      id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 2, transferPenalty: 4,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS' as const, allowPreFixtureRounds: true },
      tournament: { status: 'REGISTRATION_OPEN', mode: 'TEAM', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 2 },
      assets, rounds: [draftRound], entries: [] as Array<Record<string, unknown>>,
    };
    const tx = {
      fantasyValuation: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
    };
    vi.spyOn(internal, 'initializeAssets').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets });
    vi.spyOn(internal, 'history').mockResolvedValue(new Map());
    await internal.openRound(tx, contest, draftRound, now, 'admin');
    expect(tx.fantasyValuation.create).toHaveBeenCalledTimes(3);
    const createdVals = await Promise.all(tx.fantasyValuation.create.mock.results.map(r => r.value as Promise<Record<string, unknown>>));
    draftRound.status = 'OPEN';
    draftRound.valuations = createdVals;

    const saved = await internal.prepareSquad(tx, contest, 'manager',
      { roundId: 'r1', name: 'Dream Players', assetIds: ['p1', 'p2', 'p5'], captainAssetId: 'p5', viceCaptainAssetId: 'p2', expectedRevision: 0 }, now);
    expect(saved.picks.map(p => p.assetId)).toEqual(['p1', 'p2', 'p5']);
    expect(saved.picks.map(p => p.name)).toEqual(['P1', 'P2', 'P5']);

    // Live OPEN leaderboard shows saved squad at 0 pts right away, but excludes unlocked squads once LOCKED
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const openSquad = { id: 'sq-open', roundId: 'r1', picks: saved.picks, captainAssetId: 'p5', viceCaptainAssetId: 'p2', points: 0, transferPenaltyPoints: 0, lockedAt: null, revision: 1 };
    contest.entries = [{ id: 'entry-1', managerUserId: 'manager', name: 'Dream Players', manager: { id: 'manager', fullName: 'Manager', player: null }, squads: [openSquad], transfers: [] }];
    contestState.value = contest;
    const liveOpenBoard = await service.leaderboard('manager', 'contest');
    expect(liveOpenBoard.data.rows).toHaveLength(1);
    expect(liveOpenBoard.data.rows[0]).toMatchObject({ entryId: 'entry-1', squadName: 'Dream Players', points: 0 });

    // Lock round and verify individual duoGames scoring with Captain DNP (club-c unplayed) -> VC (p2) receives 2x multiplier
    draftRound.status = 'LOCKED';
    openSquad.lockedAt = now;
    draftRound.fixtures = [
      {
        fixtureId: 'fix-1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
        fixture: {
          id: 'fix-1', status: 'COMPLETED', sequence: 1, homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
          match: {
            id: 'match-1', status: 'COMPLETED', confirmedResultSubmissionId: 'res-1', disputes: [],
            confirmedResult: {
              id: 'res-1', status: 'CONFIRMED', homeScore: 4, awayScore: 2,
              duoGames: [
                { homePlayerId: 'p1', awayPlayerId: 'p3', homeGoals: 0, awayGoals: 2 },
                { homePlayerId: 'p2', awayPlayerId: 'p4', homeGoals: 4, awayGoals: 0 },
              ],
              statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'reg-a', userIds: ['p1', 'p2'] }, away: { registrationId: 'reg-b', userIds: ['p3', 'p4'] } } }],
            },
          },
        },
      },
      {
        fixtureId: 'fix-2', homeRegistrationId: 'reg-c', awayRegistrationId: 'reg-b',
        fixture: { id: 'fix-2', status: 'SCHEDULED', sequence: 2, homeRegistrationId: 'reg-c', awayRegistrationId: 'reg-b', match: null },
      },
    ] as never[];
    await internal.recalculate(tx, contest, draftRound, now);
    const updateCall = tx.fantasySquad.update.mock.calls[0]?.[0] as { data: { points: number; breakdown: Array<{ assetId: string; multiplier: number; basePoints: number; points: number }> } };
    expect(updateCall).toBeDefined();
    // p5 (Captain) had no verified result -> 0 pts, 1x; p2 (VC) scored 4-0 win with clean sheet -> 2x multiplier; p2 outscores p1 (0-2 loss)
    const p1Row = updateCall.data.breakdown.find(b => b.assetId === 'p1');
    const p2Row = updateCall.data.breakdown.find(b => b.assetId === 'p2');
    const p5Row = updateCall.data.breakdown.find(b => b.assetId === 'p5');
    expect(p5Row?.points).toBe(0);
    expect(p2Row?.multiplier).toBe(2);
    expect(p2Row!.basePoints).toBeGreaterThan(p1Row!.basePoints);
    expect(p2Row!.points).toBe(p2Row!.basePoints * 2);

    // Unlocked squad in a LOCKED round is excluded from leaderboard
    openSquad.lockedAt = null;
    const lockedExcludedBoard = await service.leaderboard('manager', 'contest');
    expect(lockedExcludedBoard.data.rows).toHaveLength(0);
  });

  it('prices cross-mode SOLO/DUO career stats into tiered PLAYERS market and blocks invalid formation', async () => {
    const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const now = new Date();
    const clubMembers = (ids: string[]) => ids.map(uid => ({ userId: uid, user: { id: uid, fullName: uid.toUpperCase(), player: null } }));
    const assets = [
      { id: 'club-a', registrationId: 'reg-a', name: 'Club A', initialMemberIds: ['p1', 'p2', 'p3', 'p4'],
        registration: { id: 'reg-a', status: 'APPROVED', teamName: 'Club A', members: clubMembers(['p1', 'p2', 'p3', 'p4']) } },
      { id: 'club-b', registrationId: 'reg-b', name: 'Club B', initialMemberIds: ['p5', 'p6', 'p7', 'p8'],
        registration: { id: 'reg-b', status: 'APPROVED', teamName: 'Club B', members: clubMembers(['p5', 'p6', 'p7', 'p8']) } },
    ];
    const draftRound = { id: 'r1', number: 1, status: 'DRAFT', deadlineAt: new Date(now.getTime() + 86_400_000), squadSize: 7, revision: 0, lastScoredAt: null, sourceHash: null, fixtures: [], valuations: [] as Array<Record<string, unknown>> };
    const contest = {
      id: 'contest', tournamentId: 'tournament', status: 'OPEN', budget: 140, freeTransfers: 2, transferPenalty: 4,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS' as const, enforcePositions: true, allowPreFixtureRounds: true, allowAdminParticipation: true },
      tournament: { status: 'REGISTRATION_OPEN', mode: 'TEAM', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 4 },
      assets, rounds: [draftRound], entries: [],
    };
    const prisma: Record<string, unknown> = {
      tournament: {
        findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }),
        findMany: vi.fn().mockResolvedValue([{ id: 'solo-t', mode: 'SOLO', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' }]),
      },
      fixture: {
        findMany: vi.fn().mockResolvedValue(
          Array.from({ length: 12 }, (_, idx) => ({
            id: `f-${idx}`, tournamentId: 'solo-t', sequence: idx + 1, status: 'COMPLETED', updatedAt: new Date(now.getTime() - (20 - idx) * 86_400_000),
            homeRegistrationId: 'h-reg', awayRegistrationId: 'a-reg',
            match: { id: `m-${idx}`, status: 'COMPLETED', confirmedResultSubmissionId: `r-${idx}`, disputes: [],
              confirmedResult: { id: `r-${idx}`, status: 'CONFIRMED', reviewedAt: new Date(now.getTime() - (20 - idx) * 86_400_000), homeScore: 4, awayScore: 0, duoGames: null,
                statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'h-reg', userIds: ['p1'] }, away: { registrationId: 'a-reg', userIds: ['p8'] } } }] } },
          })),
        ),
      },
      fantasyValuation: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      initializeAssets(): Promise<void>; load(): Promise<unknown>;
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<unknown>;
    };
    vi.spyOn(internal, 'initializeAssets').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets });
    await internal.openRound(prisma, contest, draftRound, now, 'admin');
    // Fixture query omits tournament.mode for cross-mode PLAYERS pricing while keeping league/PUBLIC privacy scope
    const findManyArg = (prisma.fixture as { findMany: ReturnType<typeof vi.fn> }).findMany.mock.calls[0]?.[0] as { where: Record<string, unknown> };
    expect(findManyArg.where.tournament).toEqual({
      OR: [{ leagueId: 'league' }, { visibility: 'PUBLIC' }],
    });
    const createdVals = await Promise.all((prisma.fantasyValuation as { create: ReturnType<typeof vi.fn> }).create.mock.results.map(r => r.value as Promise<Record<string, unknown>>));
    const p1Snap = ((createdVals[0].stats as { players: Array<{ userId: string; price: number; position: string }> }).players).find(p => p.userId === 'p1')!;
    const p8Snap = ((createdVals[1].stats as { players: Array<{ userId: string; price: number; position: string }> }).players).find(p => p.userId === 'p8')!;
    expect(p1Snap.price).toBeGreaterThan(p8Snap.price + 5);
    expect(p1Snap.position).toBe('FWD');
    // Reject a 7-player pick missing a GK (even with 3 clubs / 12 players where 7 non-GKs exist)
    const threeAssets = [
      ...assets,
      { id: 'club-c', registrationId: 'reg-c', name: 'Club C', initialMemberIds: ['p9', 'p10', 'p11', 'p12'],
        registration: { id: 'reg-c', status: 'APPROVED', teamName: 'Club C', members: clubMembers(['p9', 'p10', 'p11', 'p12']) } },
    ];
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets: threeAssets });
    contest.assets = threeAssets;
    draftRound.status = 'DRAFT';
    draftRound.valuations = [];
    await internal.openRound(prisma, contest, draftRound, now, 'admin');
    const createdVals3 = await Promise.all((prisma.fantasyValuation as { create: ReturnType<typeof vi.fn> }).create.mock.results.slice(-3).map(r => r.value as Promise<Record<string, unknown>>));
    draftRound.status = 'OPEN';
    draftRound.valuations = createdVals3;
    const allSnaps3 = createdVals3.flatMap(v => (v.stats as { players: Array<{ userId: string; position: string }> }).players);
    const sevenNonGk = allSnaps3.filter(p => p.position !== 'GK').slice(0, 7).map(p => p.userId);
    await expect(internal.prepareSquad(prisma, contest, 'manager',
      { roundId: 'r1', name: 'No GK VII', assetIds: sevenNonGk, captainAssetId: sevenNonGk[0], viceCaptainAssetId: sevenNonGk[1], expectedRevision: 0 }, now))
      .rejects.toThrow(/Select at least 1 GK/);
  });

  it('force-deletes any contest unconditionally regardless of joined entries, locked rounds, or confirmation strings', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date();
    const contest = {
      id: 'contest-del', tournamentId: 'tournament', name: 'Locked Contest With Entries', status: 'OPEN',
      rounds: [{ id: 'r1', status: 'FINALIZED' }],
      entries: [{ id: 'e1', managerUserId: 'mgr' }],
    };
    const prisma: Record<string, unknown> = {
      fantasyContest: {
        findFirst: vi.fn().mockResolvedValue({ tournamentId: 'tournament' }),
        findUnique: vi.fn().mockResolvedValue(contest),
        findUniqueOrThrow: vi.fn().mockResolvedValue(contest),
        delete: vi.fn().mockResolvedValue(contest),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined) };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    await expect(service.forceDeleteContest('owner', 'contest-del', { confirmationName: 'Delete Me' })).rejects.toThrow(/super admin/i);
    authorization.isSuperAdmin.mockResolvedValue(true);
    await expect(service.forceDeleteContest('owner', 'contest-del', { confirmationName: 'Wrong Name' })).rejects.toThrow(/exact contest name/i);
    const res = await service.forceDeleteContest('owner', 'contest-del', { confirmationName: contest.name });
    expect((prisma.fantasyContest as { delete: ReturnType<typeof vi.fn> }).delete).toHaveBeenCalledWith({ where: { id: 'contest-del' } });
    expect(res.data).toEqual({ contestId: 'contest-del', tournamentId: 'tournament', deleted: true });
  });

  it('keeps other managers squads private before round lock and exposes locked squads after lock', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date();
    const contest = {
      id: 'contest-view', tournamentId: 'tournament', status: 'OPEN',
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', enforcePositions: true, playerPositions: { p1: 'FWD', p2: 'GK' } },
      tournament: { mode: 'TEAM', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', league: { name: 'League' } },
      assets: [{
        id: 'asset-1', registrationId: 'reg-1', name: 'Barcelona', stats: {},
        registration: {
          id: 'reg-1', entryLogoUrl: null,
          members: [
            { userId: 'p1', user: { id: 'p1', fullName: 'Messi', player: { profileImageUrl: null, identity: { inGameName: 'Leo' } } } },
            { userId: 'p2', user: { id: 'p2', fullName: 'Ter Stegen', player: { profileImageUrl: null, identity: { inGameName: 'MATS' } } } },
          ],
        },
      }],
      rounds: [
        { id: 'r-locked', number: 1, name: 'Round 1', status: 'LOCKED', squadSize: 2, deadlineAt: new Date(now.getTime() - 3600_000), lockedAt: now, lastScoredAt: now, fixtures: [], valuations: [] },
        { id: 'r-open', number: 2, name: 'Round 2', status: 'OPEN', squadSize: 2, deadlineAt: new Date(now.getTime() + 3600_000), lockedAt: null, lastScoredAt: null, fixtures: [], valuations: [] },
      ],
      entries: [{
        id: 'entry-opp', managerUserId: 'opponent', name: 'Opp XI',
        manager: { id: 'opponent', fullName: 'Opponent', player: { profileImageUrl: null, identity: { inGameName: 'OppIGN' } } },
        squads: [
          { id: 'sq-1', roundId: 'r-locked', picks: [{ assetId: 'p1', name: 'Leo', price: 25 }, { assetId: 'p2', name: 'MATS', price: 15 }], captainAssetId: 'p1', viceCaptainAssetId: 'p2', budgetUsed: 40, transferPenaltyPoints: 0, points: 2400, lockedAt: now, breakdown: [{ assetId: 'p1', name: 'Leo', basePoints: 10, multiplier: 2, points: 20, appearances: 1, fixtures: [] }, { assetId: 'p2', name: 'MATS', basePoints: 4, multiplier: 1, points: 4, appearances: 1, fixtures: [] }] },
          { id: 'sq-2', roundId: 'r-open', picks: [{ assetId: 'p1', name: 'Leo', price: 25 }], captainAssetId: 'p1', viceCaptainAssetId: 'p2', budgetUsed: 25, transferPenaltyPoints: 0, points: 0, lockedAt: null, breakdown: [] },
        ],
        transfers: [],
      }],
    };
    const prisma: Record<string, unknown> = {
      fantasyContest: {
        findFirst: vi.fn().mockResolvedValue({ tournamentId: 'tournament' }),
        findUnique: vi.fn().mockResolvedValue(contest),
      },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    vi.spyOn(service as unknown as { reconcile(id: string): Promise<void> }, 'reconcile').mockResolvedValue(undefined);

    const openRes = await service.entrySquad('viewer', 'contest-view', 'entry-opp', 'r-open');
    expect(openRes.data.hiddenUntilLock).toBe(true);
    expect(openRes.data.squad).toBeNull();

    const lockedRes = await service.entrySquad('viewer', 'contest-view', 'entry-opp', 'r-locked');
    expect(lockedRes.data.hiddenUntilLock).toBe(false);
    expect(lockedRes.data.managerName).toBe('OppIGN');
    expect(lockedRes.data.squad?.points).toBe(24);
    expect(lockedRes.data.squad?.picks).toEqual([
      expect.objectContaining({ assetId: 'p1', name: 'Leo', position: 'FWD', clubName: 'Barcelona', points: 20 }),
      expect.objectContaining({ assetId: 'p2', name: 'MATS', position: 'GK', clubName: 'Barcelona', points: 4 }),
    ]);
  });

  it('upgrades an already-created OPEN contest to Player Picks and updates live rules safely', async () => {
    process.env.FANTASY_ENABLED = 'true';
    const now = new Date('2026-09-10T12:00:00Z');
    const contest = {
      id: 'contest-existing',
      tournamentId: 'tournament',
      name: 'Existing League Fantasy',
      status: 'OPEN',
      budget: 100,
      squadSize: 7,
      freeTransfers: 1,
      transferPenalty: 4,
      updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'REGISTRATIONS', allowAdminParticipation: false, allowLateJoin: false, allowPreFixtureRounds: false },
      tournament: { mode: 'TEAM', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', league: { name: 'League' } },
      assets: [{
        id: 'asset-1', registrationId: 'reg-1', name: 'Barcelona', stats: {},
        registration: {
          id: 'reg-1', status: 'APPROVED', entryLogoUrl: null,
          members: [{ userId: 'p1', user: { id: 'p1', fullName: 'Messi', player: { profileImageUrl: null, identity: { inGameName: 'Leo' } } } }],
        },
      }],
      rounds: [
        { id: 'r-open', number: 1, name: 'Round 1', status: 'OPEN', squadSize: 7, deadlineAt: new Date(now.getTime() + 3600_000), lockedAt: null, lastScoredAt: null, fixtures: [], valuations: [{ id: 'val-1', assetId: 'asset-1', available: true, stats: {} }] },
      ],
      entries: [{ id: 'entry-1', managerUserId: 'm1', name: 'Old Club Squad', squads: [], transfers: [] }],
    };
    const prisma: Record<string, any> = {
      fantasyContest: {
        findFirst: vi.fn().mockResolvedValue({ tournamentId: 'tournament' }),
        findUnique: vi.fn().mockResolvedValue(contest),
        update: vi.fn().mockImplementation(async ({ data }: { data: { rules?: unknown } }) => {
          if (data.rules !== undefined) contest.rules = data.rules as typeof contest.rules;
          return contest;
        }),
      },
      fantasyEntry: { deleteMany: vi.fn().mockResolvedValue({ count: 1 }) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}), upsert: vi.fn().mockResolvedValue({}) },
      fantasyValuation: { update: vi.fn().mockResolvedValue({}) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([contest.assets[0].registration]) },
      fixture: { findMany: vi.fn().mockResolvedValue([]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);

    const switched = await service.enablePlayersMode('admin-1', 'contest-existing');
    expect(switched.data).toMatchObject({ contestId: 'contest-existing', selectionMode: 'PLAYERS', playerCount: 1, resetEntries: 1 });
    expect(prisma.fantasyEntry.deleteMany).toHaveBeenCalledWith({ where: { contestId: 'contest-existing' } });
    // Calling enablePlayersMode a second time must never wipe entries.
    await expect(service.enablePlayersMode('admin-1', 'contest-existing')).rejects.toThrow(/already using Individual Player Picks/i);
    expect(prisma.fantasyEntry.deleteMany).toHaveBeenCalledTimes(1);

    const liveUpdated = await service.updateLiveRules('admin-1', 'contest-existing', {
      allowAdminParticipation: false,
      allowLateJoin: true,
      allowPreFixtureRounds: true,
      maxPlayersPerClub: 3,
      enforcePositions: false,
      transferCadence: 'EVERY_ROUND',
    });
    expect(liveUpdated.data.rules).toMatchObject({
      allowAdminParticipation: false,
      allowLateJoin: true,
      allowPreFixtureRounds: true,
      maxPlayersPerClub: 3,
      enforcePositions: false,
      transferCadence: 'EVERY_ROUND',
    });

    contest.rounds[0].status = 'LOCKED';
    await expect(service.enablePlayersMode('admin-1', 'contest-existing')).rejects.toThrow(/locked/i);
    await expect(service.updateLiveRules('admin-1', 'contest-existing', { transferCadence: 'WEEKLY' })).rejects.toThrow(/Transfer cadence stays frozen/i);
    await expect(service.updateLiveRules('admin-1', 'contest-existing', { maxPlayersPerClub: 2 })).rejects.toThrow(/Club selection limit stays frozen/i);
    const partialLive = await service.updateLiveRules('admin-1', 'contest-existing', { allowLateJoin: false, enforcePositions: false });
    expect(partialLive.data.rules.allowLateJoin).toBe(false);
    expect(partialLive.data.rules.enforcePositions).toBe(false);

    // Re-enabling formations on a contest with locked history is allowed (no permanent one-way lock).
    contest.rounds.push({
      id: 'round-open', number: 2, status: 'OPEN', deadlineAt: new Date(now.getTime() + 86_400_000), squadSize: 7, revision: 0, lastScoredAt: null, sourceHash: null, fixtures: [],
      valuations: [{ id: 'v2', assetId: 'asset-1', price: 12, rating: 60, available: true, memberIds: ['u1'], stats: { players: [{ userId: 'u1', position: 'FWD', price: 12, rating: 60 }] } }],
    } as never);
    (contest.entries as unknown as Array<Record<string, unknown>>).push({
      id: 'entry-open', userId: 'mgr-1',
      squads: [{ roundId: 'round-open', picks: [{ assetId: 'u1', price: 12 }] }],
    });
    const reenabled = await service.updateLiveRules('admin-1', 'contest-existing', { enforcePositions: true });
    expect(reenabled.data.rules.enforcePositions).toBe(true);
    expect(reenabled.data.nonFormationSquadCount).toBe(1);
    expect(reenabled.data.warning).toMatch(/1 saved squad\(s\)/i);
  });

  it('defaults PLAYERS mode to Normal Players (no GK/DEF/MID/FWD split) and enforces maxPlayersPerClub across clubs', async () => {
    const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const now = new Date();
    const clubMembers = (ids: string[]) => ids.map(uid => ({ userId: uid, user: { id: uid, fullName: uid.toUpperCase(), player: null } }));
    const assets = [
      { id: 'c1', registrationId: 'r1', name: 'Club One', initialMemberIds: ['u1', 'u2', 'u3'], registration: { id: 'r1', status: 'APPROVED', teamName: 'Club One', members: clubMembers(['u1', 'u2', 'u3']) } },
      { id: 'c2', registrationId: 'r2', name: 'Club Two', initialMemberIds: ['u4', 'u5', 'u6'], registration: { id: 'r2', status: 'APPROVED', teamName: 'Club Two', members: clubMembers(['u4', 'u5', 'u6']) } },
      { id: 'c3', registrationId: 'r3', name: 'Club Three', initialMemberIds: ['u7', 'u8', 'u9'], registration: { id: 'r3', status: 'APPROVED', teamName: 'Club Three', members: clubMembers(['u7', 'u8', 'u9']) } },
    ];
    const draftRound = { id: 'r1', number: 1, status: 'DRAFT', deadlineAt: new Date(now.getTime() + 86_400_000), squadSize: 5, revision: 0, lastScoredAt: null, sourceHash: null, fixtures: [], valuations: [] as Array<Record<string, unknown>> };
    const contest = {
      id: 'contest-normal', tournamentId: 'tournament', status: 'OPEN', budget: 100, freeTransfers: 2, transferPenalty: 4,
      rules: { selectionMode: 'PLAYERS', allowPreFixtureRounds: true, allowAdminParticipation: true },
      tournament: { status: 'REGISTRATION_OPEN', mode: 'TEAM', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 3 },
      assets, rounds: [draftRound], entries: [],
    };
    const prisma: Record<string, unknown> = {
      tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'league' }), findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue([]) },
      fantasyValuation: { create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      initializeAssets(): Promise<void>; load(): Promise<unknown>;
      openRound(tx: unknown, contest: unknown, round: unknown, now: Date, actor: string): Promise<void>;
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ picks: Array<{ assetId: string }> }>;
    };
    vi.spyOn(internal, 'initializeAssets').mockResolvedValue();
    vi.spyOn(internal, 'load').mockResolvedValueOnce({ assets });
    await internal.openRound(prisma, contest, draftRound, now, 'admin');
    const createdVals = await Promise.all((prisma.fantasyValuation as { create: ReturnType<typeof vi.fn> }).create.mock.results.map(r => r.value as Promise<Record<string, unknown>>));
    draftRound.status = 'OPEN';
    draftRound.valuations = createdVals;
    // Picking 3 from Club One is blocked when maxPlayersPerClub=2 is feasible
    await expect(internal.prepareSquad(prisma, contest, 'manager',
      { roundId: 'r1', name: 'Stacked XI', assetIds: ['u1', 'u2', 'u3', 'u4', 'u7'], captainAssetId: 'u1', viceCaptainAssetId: 'u4', expectedRevision: 0 }, now))
      .rejects.toThrow(/Select at most 2 players from Club One/);
    // Picking <= 2 per club succeeds without positional restrictions
    const saved = await internal.prepareSquad(prisma, contest, 'manager',
      { roundId: 'r1', name: 'Normal XI', assetIds: ['u1', 'u2', 'u4', 'u5', 'u7'], captainAssetId: 'u1', viceCaptainAssetId: 'u4', expectedRevision: 0 }, now);
    expect(saved.picks.map(p => p.assetId)).toEqual(['u1', 'u2', 'u4', 'u5', 'u7']);
  });

  it('reopens a LOCKED round and extends its deadline safely before any fixture starts, and blocks once started or finalized', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-15T12:00:00Z');
    const future = new Date('2026-12-16T18:00:00Z');
    const contest = {
      id: 'contest-ext',
      tournamentId: 'tournament',
      name: 'Extendable League',
      status: 'OPEN',
      budget: 100,
      squadSize: 5,
      freeTransfers: 2,
      transferPenalty: 4,
      updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', enforcePositions: false, maxPlayersPerClub: 2 },
      tournament: { mode: 'TEAM', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', league: { name: 'League' } },
      assets: [],
      rounds: [
        {
          id: 'r1', number: 1, name: 'Matchweek 1', status: 'LOCKED', squadSize: 5,
          deadlineAt: new Date(now.getTime() - 3600_000), lockedAt: now, finalizedAt: null, lastScoredAt: null, revision: 1,
          fixtures: [{ fixtureId: 'fx1', fixture: { id: 'fx1', status: 'SCHEDULED', match: null } }],
          valuations: [],
        },
      ],
      entries: [],
    };
    const prisma: Record<string, any> = {
      fantasyContest: {
        findFirst: vi.fn().mockResolvedValue({ tournamentId: 'tournament' }),
        findUnique: vi.fn().mockResolvedValue(contest),
      },
      fantasyRound: {
        update: vi.fn().mockImplementation(async ({ data }: { data: { status: string; deadlineAt: Date; lockedAt: Date | null } }) => {
          contest.rounds[0].status = data.status;
          contest.rounds[0].deadlineAt = data.deadlineAt;
          contest.rounds[0].lockedAt = data.lockedAt as unknown as Date;
          return contest.rounds[0];
        }),
      },
      fantasySquad: { updateMany: vi.fn().mockResolvedValue({ count: 2 }) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);

    // Reject past deadline
    await expect(service.extendRoundDeadline('admin-1', 'contest-ext', 'r1', { deadlineAt: new Date(now.getTime() - 60_000).toISOString() }))
      .rejects.toThrow(/future/i);

    // Reopen LOCKED round -> OPEN, clear lockedAt on round and squads
    const res = await service.extendRoundDeadline('admin-1', 'contest-ext', 'r1', { deadlineAt: future.toISOString() });
    expect(res.data).toEqual({ roundId: 'r1', status: 'OPEN', deadlineAt: future.toISOString(), reopened: true });
    expect(prisma.fantasySquad.updateMany).toHaveBeenCalledWith({ where: { roundId: 'r1' }, data: { lockedAt: null } });
    expect(prisma.fantasyRound.update).toHaveBeenCalledWith({
      where: { id: 'r1' },
      data: { status: 'OPEN', deadlineAt: future, lockedAt: null, sourceHash: null },
    });

    // Still allows organizer to reopen/extend a LOCKED round if a fixture has started (so current round can be extended)
    contest.rounds[0].status = 'LOCKED';
    contest.rounds[0].fixtures[0].fixture.status = 'LIVE';
    const liveReopen = await service.extendRoundDeadline('admin-1', 'contest-ext', 'r1', { deadlineAt: new Date(future.getTime() + 3600_000).toISOString() });
    expect(liveReopen.data).toMatchObject({ roundId: 'r1', status: 'OPEN', reopened: true });

    // Reject FINALIZED rounds
    contest.rounds[0].fixtures[0].fixture.status = 'SCHEDULED';
    contest.rounds[0].status = 'FINALIZED';
    await expect(service.extendRoundDeadline('admin-1', 'contest-ext', 'r1', { deadlineAt: future.toISOString() }))
      .rejects.toThrow(/Finalized rounds cannot be reopened/i);
  });

  it('auto-attaches the earliest active matchday fixtures and scores live points for pre-fixture LOCKED rounds', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-15T15:00:00Z');
    const round = {
      id: 'r1', number: 1, name: 'Matchweek 1', status: 'LOCKED', squadSize: 2,
      deadlineAt: new Date(now.getTime() - 3600_000), lockedAt: now, finalizedAt: null, lastScoredAt: null,
      sourceHash: null, revision: 1,
      fixtures: [] as Array<Record<string, unknown>>,
      valuations: [{ assetId: 'asset-a', memberIds: ['a1'] }, { assetId: 'asset-b', memberIds: ['b1'] }],
    };
    const squad = {
      id: 'sq1', roundId: 'r1', picks: [{ assetId: 'a1', name: 'A1', price: 12 }, { assetId: 'b1', name: 'B1', price: 12 }],
      captainAssetId: 'a1', viceCaptainAssetId: 'b1', lockedAt: now, transferPenaltyPoints: 0, points: 0, breakdown: [],
    };
    const contest = {
      id: 'contest-pre', tournamentId: 'tournament', name: 'Pre-fixture Fantasy', status: 'OPEN',
      budget: 100, squadSize: 2, freeTransfers: 2, transferPenalty: 4, updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', allowPreFixtureRounds: true, autoCreateRounds: 'PER_MATCHDAY', maxPlayersPerClub: 2 },
      tournament: { mode: 'SOLO', competitionFormat: 'LEAGUE_ROUND_ROBIN', legType: 'SINGLE_LEG', league: { name: 'League' } },
      assets: [
        { id: 'asset-a', registrationId: 'reg-a', name: 'Club A', registration: { members: [{ userId: 'a1', user: { fullName: 'A1', player: null } }] } },
        { id: 'asset-b', registrationId: 'reg-b', name: 'Club B', registration: { members: [{ userId: 'b1', user: { fullName: 'B1', player: null } }] } },
      ],
      rounds: [round],
      entries: [{ id: 'e1', managerUserId: 'mgr1', name: 'Dream XI', squads: [squad] }],
    };
    const md1Completed = {
      id: 'fx-md1', roundNumber: 1, roundName: 'Matchday 1', sequence: 1, publishedAt: now, status: 'COMPLETED',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm1', status: 'COMPLETED', confirmedResultSubmissionId: 'res1', disputes: [], duoGameProgress: null,
        confirmedResult: {
          id: 'res1', status: 'CONFIRMED', homeScore: 3, awayScore: 0, duoGames: null,
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'reg-a', userIds: ['a1'] }, away: { registrationId: 'reg-b', userIds: ['b1'] } } }],
        },
      },
    };
    const md2Future = {
      id: 'fx-md2', roundNumber: 2, roundName: 'Matchday 2', sequence: 2, publishedAt: now, status: 'UNSCHEDULED',
      homeRegistrationId: 'reg-b', awayRegistrationId: 'reg-a', match: null,
    };
    const prisma: Record<string, any> = {
      fantasyContest: { findUnique: vi.fn().mockResolvedValue(contest), findFirst: vi.fn().mockResolvedValue(contest) },
      fixture: { findMany: vi.fn().mockResolvedValue([md1Completed, md2Future]) },
      fantasyRoundFixture: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const service = new FantasyService(prisma as unknown as PrismaService, {} as AuthorizationService);
    await service.resultsChanged('tournament');

    expect(prisma.fantasyRoundFixture.createMany).toHaveBeenCalledWith({
      data: [{ contestId: 'contest-pre', roundId: 'r1', fixtureId: 'fx-md1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b' }],
      skipDuplicates: true,
    });
    expect(round.fixtures).toHaveLength(1);
    expect(prisma.fantasySquad.update).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: 'sq1' },
      data: expect.objectContaining({ points: expect.any(Number) }),
    }));
    const updatedPoints = prisma.fantasySquad.update.mock.calls[0][0].data.points as number;
    expect(updatedPoints).toBeGreaterThan(0);
  });

  it('allows saving squads on an organizer-extended OPEN round even with live or completed fixtures, while blocking unextended started rounds', async () => {
    const now = new Date('2026-12-15T18:00:00Z');
    const extendedDeadline = new Date('2026-12-16T12:00:00Z');
    const clubMembers = (ids: string[]) => ids.map(uid => ({ userId: uid, user: { id: uid, fullName: uid.toUpperCase(), player: null } }));
    const assets = [
      { id: 'c1', registrationId: 'r1', name: 'Club One', initialMemberIds: ['u1', 'u2'], registration: { id: 'r1', status: 'APPROVED', teamName: 'Club One', members: clubMembers(['u1', 'u2']) } },
      { id: 'c2', registrationId: 'r2', name: 'Club Two', initialMemberIds: ['u3', 'u4'], registration: { id: 'r2', status: 'APPROVED', teamName: 'Club Two', members: clubMembers(['u3', 'u4']) } },
    ];
    const openRound = {
      id: 'r1',
      number: 1,
      status: 'OPEN',
      deadlineAt: extendedDeadline,
      squadSize: 2,
      revision: 1,
      lastScoredAt: null,
      sourceHash: null,
      fixtures: [{ fixtureId: 'fx1', fixture: { id: 'fx1', status: 'LIVE', scheduledAt: new Date(now.getTime() - 3600_000), match: { status: 'LIVE', confirmedResultSubmissionId: null, duoGameProgress: null } } }],
      valuations: [
        { assetId: 'c1', price: 10, available: true, memberIds: ['u1', 'u2'], stats: { players: [{ userId: 'u1', price: 10, available: true }, { userId: 'u2', price: 10, available: true }] } },
        { assetId: 'c2', price: 10, available: true, memberIds: ['u3', 'u4'], stats: { players: [{ userId: 'u3', price: 10, available: true }, { userId: 'u4', price: 10, available: true }] } },
      ],
    };
    const contest = {
      id: 'contest-started-ext',
      tournamentId: 'tournament',
      status: 'OPEN',
      budget: 100,
      freeTransfers: 2,
      transferPenalty: 4,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', enforcePositions: false, maxPlayersPerClub: 2, allowAdminParticipation: true },
      tournament: { status: 'ACTIVE', mode: 'TEAM', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 2 },
      assets,
      rounds: [openRound],
      entries: [],
    };
    const findManyAudit = vi.fn().mockResolvedValue([]);
    const prisma: Record<string, unknown> = {
      resultSubmission: { count: vi.fn().mockResolvedValue(1) },
      auditLog: { findMany: findManyAudit },
    };
    const authorization = { isSuperAdmin: vi.fn().mockResolvedValue(false), hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(false) };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ picks: Array<{ assetId: string }> }>;
    };
    const dto = { roundId: 'r1', name: 'Chikkomfc', assetIds: ['u1', 'u3'], captainAssetId: 'u1', viceCaptainAssetId: 'u3', expectedRevision: 0 };

    // Without an active ROUND_DEADLINE_EXTENDED audit log matching the deadline, saving stays blocked
    await expect(internal.prepareSquad(prisma, contest, 'manager', dto, now))
      .rejects.toThrow(/A round fixture has started or received a result; selections cannot change/i);

    // Mismatched deadline or round in audit history also remains blocked
    findManyAudit.mockResolvedValueOnce([{ metadata: { roundId: 'r1', deadlineAt: new Date(extendedDeadline.getTime() - 60_000).toISOString() } }]);
    await expect(internal.prepareSquad(prisma, contest, 'manager', dto, now))
      .rejects.toThrow(/A round fixture has started or received a result; selections cannot change/i);

    // Matching active deadline extension unlocks squad selection until the extended deadline
    findManyAudit.mockResolvedValueOnce([{ metadata: { roundId: 'r1', deadlineAt: extendedDeadline.toISOString() } }]);
    const allowed = await internal.prepareSquad(prisma, contest, 'manager', dto, now);
    expect(allowed.picks.map(p => p.assetId)).toEqual(['u1', 'u3']);
  });

  it('auto-progresses pre-fixture contests across started matchdays, retains appreciated squads, and scores live duoGameProgress', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-18T17:00:00Z');
    const applyEvent = {
      type: 'APPLY',
      payload: { home: { registrationId: 'reg-a', userIds: ['a1', 'a2'] }, away: { registrationId: 'reg-b', userIds: ['b1', 'b2'] } },
    };
    const md1Completed = {
      id: 'fx-md1', roundNumber: 1, roundName: 'Matchday 1', sequence: 1, publishedAt: now, scheduledAt: null, status: 'COMPLETED',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm1', status: 'COMPLETED', confirmedResultSubmissionId: 'res1', disputes: [], resultSubmissions: [], duoGameProgress: null,
        confirmedResult: { id: 'res1', status: 'CONFIRMED', homeScore: 2, awayScore: 0, duoGames: [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 2, awayGoals: 0 }, { homePlayerId: 'a2', awayPlayerId: 'b2', homeGoals: 0, awayGoals: 0 }], statEvents: [applyEvent] },
      },
    };
    const md2Live = {
      id: 'fx-md2', roundNumber: 2, roundName: 'Matchday 2', sequence: 2, publishedAt: now, scheduledAt: null, status: 'LIVE',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm2', status: 'LIVE', confirmedResultSubmissionId: null, disputes: [], resultSubmissions: [],
        duoGameProgress: { revision: 1, games: [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 3, awayGoals: 0, version: 1 }] },
        confirmedResult: null,
      },
    };
    const md3Future = {
      id: 'fx-md3', roundNumber: 3, roundName: 'Matchday 3', sequence: 3, publishedAt: now, scheduledAt: null, status: 'UNSCHEDULED',
      homeRegistrationId: 'reg-b', awayRegistrationId: 'reg-a', match: null,
    };
    const r1 = {
      id: 'r1', number: 1, name: 'Matchweek 1', status: 'LOCKED', squadSize: 2,
      deadlineAt: new Date(now.getTime() - 86_400_000), lockedAt: new Date(now.getTime() - 86_400_000), finalizedAt: null, lastScoredAt: null,
      sourceHash: null, revision: 1,
      fixtures: [{ contestId: 'contest-prog', roundId: 'r1', fixtureId: 'fx-md1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: md1Completed }],
      valuations: [{ assetId: 'asset-a', memberIds: ['a1', 'a2'] }, { assetId: 'asset-b', memberIds: ['b1', 'b2'] }],
    };
    const r1Squad = {
      id: 'sq1', entryId: 'e1', roundId: 'r1',
      picks: [{ assetId: 'a1', name: 'A1', price: 25 }, { assetId: 'b2', name: 'B2', price: 25 }],
      captainAssetId: 'a1', viceCaptainAssetId: 'b2', budgetUsed: 50,
      lockedAt: r1.lockedAt, transferPenaltyPoints: 0, points: 0, breakdown: [],
    };
    const contest = {
      id: 'contest-prog', tournamentId: 'tournament', name: 'Live Auto Fantasy', status: 'OPEN',
      budget: 30, squadSize: 2, freeTransfers: 2, transferPenalty: 4, updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', allowPreFixtureRounds: true, autoCreateRounds: 'PER_MATCHDAY', allowAdminParticipation: true, maxPlayersPerClub: 2 },
      tournament: { status: 'ACTIVE', mode: 'DUO', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 2, createdByUserId: 'admin-1' },
      assets: [
        { id: 'asset-a', registrationId: 'reg-a', name: 'Club A', initialMemberIds: ['a1', 'a2'], registration: { id: 'reg-a', status: 'APPROVED', entryName: 'Club A', members: [{ userId: 'a1', user: { fullName: 'A1', player: null } }, { userId: 'a2', user: { fullName: 'A2', player: null } }] } },
        { id: 'asset-b', registrationId: 'reg-b', name: 'Club B', initialMemberIds: ['b1', 'b2'], registration: { id: 'reg-b', status: 'APPROVED', entryName: 'Club B', members: [{ userId: 'b1', user: { fullName: 'B1', player: null } }, { userId: 'b2', user: { fullName: 'B2', player: null } }] } },
      ],
      rounds: [r1] as Array<Record<string, unknown>>,
      entries: [{ id: 'e1', managerUserId: 'mgr1', name: 'Live XI', squads: [r1Squad] as Array<Record<string, unknown>>, transfers: [] }],
    };
    let roundSeq = 1;
    let squadSeq = 1;
    const updatedSquads: Array<{ id: string; points: number }> = [];
    const createdRounds: Array<{ id: string; number: number; name: string; status: string }> = [];
    const prisma: Record<string, any> = {
      fantasyContest: { findUnique: vi.fn().mockResolvedValue(contest), findFirst: vi.fn().mockResolvedValue(contest) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue([md1Completed, md2Live, md3Future]) },
      fantasyRound: {
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          const rec = { id: `r${++roundSeq}`, revision: 0, lastScoredAt: null, finalizedAt: null, sourceHash: null, ...data };
          createdRounds.push({ id: rec.id, number: rec.number as number, name: rec.name as string, status: rec.status as string });
          return rec;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data })),
      },
      fantasyValuation: { create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data) },
      fantasyRoundFixture: { createMany: vi.fn().mockResolvedValue({ count: 1 }) },
      fantasySquad: {
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: `sq${++squadSeq}`, transferPenaltyPoints: 0, points: 0, ...data })),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: { points: number } }) => {
          updatedSquads.push({ id: where.id, points: data.points });
          return { id: where.id, ...data };
        }),
      },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(true), hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) } as unknown as AuthorizationService);
    await service.resultsChanged('tournament');

    // Round 1 finalized cleanly; Matchday 2 (LOCKED, with live duoGameProgress) + Matchday 3 (OPEN upcoming) auto-created
    expect(r1.status).toBe('FINALIZED');
    expect(createdRounds.map(r => ({ number: r.number, name: r.name, status: r.status }))).toEqual([
      { number: 2, name: 'Matchday 2', status: 'LOCKED' },
      { number: 3, name: 'Matchday 3', status: 'OPEN' },
    ]);
    // Both Round 1 completed AND Round 2 live duoGameProgress squads carried over and scored
    expect(updatedSquads.some(s => s.id === 'sq1' && s.points > 0)).toBe(true);
    expect(updatedSquads.some(s => s.id === 'sq2' && s.points > 0)).toBe(true);
  });

  it('does NOT auto-create or auto-finalize Matchday rounds by default (manual Week 1 -> Week 2 flow)', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-22T09:00:00Z');
    const applyEvent = {
      type: 'APPLY',
      payload: { home: { registrationId: 'reg-a', userIds: ['a1', 'a2'] }, away: { registrationId: 'reg-b', userIds: ['b1', 'b2'] } },
    };
    const md1Completed = {
      id: 'fx-md1', roundNumber: 1, roundName: 'Matchday 1', sequence: 1, publishedAt: now, scheduledAt: null, status: 'COMPLETED',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm1', status: 'COMPLETED', confirmedResultSubmissionId: 'res1', disputes: [], resultSubmissions: [], duoGameProgress: null,
        confirmedResult: { id: 'res1', status: 'CONFIRMED', homeScore: 2, awayScore: 0, duoGames: [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 2, awayGoals: 0 }, { homePlayerId: 'a2', awayPlayerId: 'b2', homeGoals: 0, awayGoals: 0 }], statEvents: [applyEvent] },
      },
    };
    const md2Completed = { ...md1Completed, id: 'fx-md2', roundNumber: 2, roundName: 'Matchday 2', sequence: 2 };
    const r1 = {
      id: 'r1', number: 1, name: 'Week 1', status: 'LOCKED', squadSize: 2,
      deadlineAt: new Date(now.getTime() - 86_400_000), lockedAt: new Date(now.getTime() - 86_400_000), finalizedAt: null, lastScoredAt: null,
      sourceHash: null, revision: 1,
      fixtures: [{ contestId: 'contest-manual', roundId: 'r1', fixtureId: 'fx-md1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: md1Completed }],
      valuations: [{ assetId: 'asset-a', memberIds: ['a1', 'a2'] }, { assetId: 'asset-b', memberIds: ['b1', 'b2'] }],
    };
    const contest = {
      id: 'contest-manual', tournamentId: 'tournament', name: 'Manual Weekly Fantasy', status: 'OPEN',
      budget: 30, squadSize: 2, freeTransfers: 2, transferPenalty: 4, updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', allowPreFixtureRounds: true, allowAdminParticipation: true, maxPlayersPerClub: 2 },
      tournament: { status: 'ACTIVE', mode: 'DUO', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 2, createdByUserId: 'admin-1' },
      assets: [
        { id: 'asset-a', registrationId: 'reg-a', name: 'Club A', initialMemberIds: ['a1', 'a2'], registration: { id: 'reg-a', status: 'APPROVED', entryName: 'Club A', members: [{ userId: 'a1', user: { fullName: 'A1', player: null } }, { userId: 'a2', user: { fullName: 'A2', player: null } }] } },
        { id: 'asset-b', registrationId: 'reg-b', name: 'Club B', initialMemberIds: ['b1', 'b2'], registration: { id: 'reg-b', status: 'APPROVED', entryName: 'Club B', members: [{ userId: 'b1', user: { fullName: 'B1', player: null } }, { userId: 'b2', user: { fullName: 'B2', player: null } }] } },
      ],
      rounds: [r1],
      entries: [],
    };
    const roundCreate = vi.fn();
    const prisma: Record<string, any> = {
      fantasyContest: { findUnique: vi.fn().mockResolvedValue(contest), findFirst: vi.fn().mockResolvedValue(contest) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue([md1Completed, md2Completed]) },
      fantasyRound: { create: roundCreate, update: vi.fn().mockResolvedValue(r1) },
      fantasyValuation: { create: vi.fn() },
      fantasyRoundFixture: { createMany: vi.fn() },
      fantasySquad: { create: vi.fn(), update: vi.fn() },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(true), hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) } as unknown as AuthorizationService);
    await service.resultsChanged('tournament');

    expect(roundCreate).not.toHaveBeenCalled();
    expect(r1.status).toBe('LOCKED');
  });

  it('backfills missing prior-round managers into existing rounds despite position/club shifts, preserves prior roles, and returns cumulative pick totalPoints in entrySquad', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-18T17:00:00Z');
    const applyEvent = {
      type: 'APPLY',
      payload: { home: { registrationId: 'reg-a', userIds: ['a1', 'a2'] }, away: { registrationId: 'reg-b', userIds: ['b1', 'b2'] } },
    };
    const md1Completed = {
      id: 'fx-md1', roundNumber: 1, roundName: 'Matchday 1', sequence: 1, publishedAt: now, scheduledAt: null, status: 'COMPLETED',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm1', status: 'COMPLETED', confirmedResultSubmissionId: 'res1', disputes: [], resultSubmissions: [], duoGameProgress: null,
        confirmedResult: { id: 'res1', status: 'CONFIRMED', homeScore: 2, awayScore: 0, duoGames: [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 2, awayGoals: 0 }, { homePlayerId: 'a2', awayPlayerId: 'b2', homeGoals: 1, awayGoals: 0 }], statEvents: [applyEvent] },
      },
    };
    const md2Live = {
      id: 'fx-md2', roundNumber: 2, roundName: 'Matchday 2', sequence: 2, publishedAt: now, scheduledAt: null, status: 'LIVE',
      homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm2', status: 'LIVE', confirmedResultSubmissionId: null, disputes: [], resultSubmissions: [],
        duoGameProgress: { revision: 1, games: [{ homePlayerId: 'a1', awayPlayerId: 'b1', homeGoals: 3, awayGoals: 0, version: 1 }] },
        confirmedResult: null,
      },
    };
    const r1 = {
      id: 'r1', number: 1, name: 'Matchweek 1', status: 'FINALIZED', squadSize: 2,
      deadlineAt: new Date(now.getTime() - 2 * 86_400_000), lockedAt: new Date(now.getTime() - 2 * 86_400_000), finalizedAt: new Date(now.getTime() - 86_400_000), lastScoredAt: now,
      sourceHash: null, revision: 1,
      fixtures: [{ contestId: 'c1', roundId: 'r1', fixtureId: 'fx-md1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: md1Completed }],
      valuations: [
        { assetId: 'asset-a', price: 18, available: true, memberIds: ['a1', 'a2'], playerSnapshots: [{ id: 'a1', userId: 'a1', name: 'A1', registrationId: 'reg-a', clubName: 'Club A', position: 'GK', price: 18, available: true }, { id: 'a2', userId: 'a2', name: 'A2', registrationId: 'reg-a', clubName: 'Club A', position: 'FWD', price: 18, available: true }] },
        { assetId: 'asset-b', price: 18, available: true, memberIds: ['b1', 'b2'], playerSnapshots: [{ id: 'b1', userId: 'b1', name: 'B1', registrationId: 'reg-b', clubName: 'Club B', position: 'DEF', price: 18, available: true }, { id: 'b2', userId: 'b2', name: 'B2', registrationId: 'reg-b', clubName: 'Club B', position: 'MID', price: 18, available: true }] },
      ],
    };
    const r2 = {
      id: 'r2', number: 2, name: 'Matchday 2', status: 'LOCKED', squadSize: 2,
      deadlineAt: new Date(now.getTime() - 3_600_000), lockedAt: new Date(now.getTime() - 3_600_000), finalizedAt: null, lastScoredAt: now,
      sourceHash: null, revision: 1,
      fixtures: [{ contestId: 'c1', roundId: 'r2', fixtureId: 'fx-md2', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: md2Live }],
      valuations: [
        { assetId: 'asset-a', price: 18, available: true, memberIds: ['a1', 'a2'], playerSnapshots: [{ id: 'a1', userId: 'a1', name: 'A1', registrationId: 'reg-a', clubName: 'Club A', position: 'FWD', price: 18, available: true }, { id: 'a2', userId: 'a2', name: 'A2', registrationId: 'reg-a', clubName: 'Club A', position: 'GK', price: 18, available: true }] },
        { assetId: 'asset-b', price: 18, available: true, memberIds: ['b1', 'b2'], playerSnapshots: [{ id: 'b1', userId: 'b1', name: 'B1', registrationId: 'reg-b', clubName: 'Club B', position: 'MID', price: 18, available: true }, { id: 'b2', userId: 'b2', name: 'B2', registrationId: 'reg-b', clubName: 'Club B', position: 'DEF', price: 18, available: true }] },
      ],
    };
    // Dropped manager picked 2 from same club (a1 + a2), exceeding maxPlayersPerClub=1, AND shifted positions
    const droppedR1Squad = {
      id: 'sq-r1', entryId: 'e-dropped', roundId: 'r1',
      picks: [{ assetId: 'a1', name: 'A1', price: 20 }, { assetId: 'a2', name: 'A2', price: 20 }],
      captainAssetId: 'a1', viceCaptainAssetId: 'a2', budgetUsed: 40,
      lockedAt: r1.lockedAt, transferPenaltyPoints: 0, points: 4200,
      breakdown: [{ assetId: 'a1', name: 'A1', basePoints: 16, multiplier: 2, points: 32, appearances: 1, fixtures: [] }, { assetId: 'a2', name: 'A2', basePoints: 10, multiplier: 1, points: 10, appearances: 1, fixtures: [] }],
    };
    const contest = {
      id: 'c1', tournamentId: 'tournament', name: 'Carryover Test', status: 'OPEN',
      budget: 30, squadSize: 2, freeTransfers: 1, transferPenalty: 4, updatedAt: now,
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', enforcePositions: true, allowPreFixtureRounds: true, allowAdminParticipation: true, maxPlayersPerClub: 1 },
      tournament: { status: 'ACTIVE', mode: 'DUO', leagueId: 'league', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 2, createdByUserId: 'admin-1' },
      assets: [
        { id: 'asset-a', registrationId: 'reg-a', name: 'Club A', initialMemberIds: ['a1', 'a2'], registration: { id: 'reg-a', status: 'APPROVED', entryName: 'Club A', members: [{ userId: 'a1', user: { fullName: 'A1', player: null } }, { userId: 'a2', user: { fullName: 'A2', player: null } }] } },
        { id: 'asset-b', registrationId: 'reg-b', name: 'Club B', initialMemberIds: ['b1', 'b2'], registration: { id: 'reg-b', status: 'APPROVED', entryName: 'Club B', members: [{ userId: 'b1', user: { fullName: 'B1', player: null } }, { userId: 'b2', user: { fullName: 'B2', player: null } }] } },
      ],
      rounds: [r1, r2],
      entries: [{ id: 'e-dropped', managerUserId: 'mgr-dropped', name: 'PEP TEAM', manager: { fullName: 'Lucifer KP', player: null }, squads: [droppedR1Squad] as Array<Record<string, unknown>>, transfers: [] }],
    };
    const createdSquads: Array<Record<string, unknown>> = [];
    const prisma: Record<string, any> = {
      fantasyContest: { findUnique: vi.fn().mockResolvedValue(contest), findFirst: vi.fn().mockResolvedValue(contest) },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue([md1Completed, md2Live]) },
      fantasyRound: { update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data })) },
      fantasySquad: {
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          const sq = { id: 'sq-r2', transferPenaltyPoints: 0, points: 0, ...data };
          createdSquads.push(sq);
          return sq;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const target = contest.entries[0].squads.find(s => s.id === where.id);
          if (target) Object.assign(target, data);
          return { id: where.id, ...data };
        }),
      },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([]) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(false), hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) } as unknown as AuthorizationService);
    const internal = service as unknown as {
      autoAdvancePreFixtureRounds(tx: unknown, contestArg: unknown, nowArg: Date): Promise<void>;
      buildPlayerSnapshots(
        memberIds: string[],
        histories: unknown,
        previous?: Array<{ userId: string; price: number; position?: string }>,
        overrides?: Record<string, string>,
        available?: boolean,
      ): Array<{ userId: string; position?: string }>;
      reconcile(contestId: string, actor: string): Promise<unknown>;
    };
    vi.spyOn(internal, 'reconcile').mockImplementation(async () => contest);

    // 1. Backfill must restore the missing Round 2 squad even when Round 2 already exists and maxPlayersPerClub/positions changed
    await internal.autoAdvancePreFixtureRounds(prisma, contest, now);
    expect(createdSquads.length).toBe(1);
    expect(createdSquads[0].roundId).toBe('r2');
    expect((contest.entries[0].squads[1] as { points: number }).points).toBeGreaterThan(0);

    // 2. Snapshot role stability: previous round role is preserved unless manually overridden
    const snapshots = internal.buildPlayerSnapshots(
      ['a1', 'a2'],
      new Map(),
      [{ userId: 'a1', price: 18, position: 'GK' }, { userId: 'a2', price: 18, position: 'DEF' }],
      undefined,
      true,
    );
    expect(snapshots.find(s => s.userId === 'a1')?.position).toBe('GK');
    expect(snapshots.find(s => s.userId === 'a2')?.position).toBe('DEF');

    // 3. entrySquad computes cumulative totalPoints across R1 + R2 per pick
    const inspected = await service.entrySquad('other-viewer', 'c1', 'e-dropped', 'r2');
    const a1Pick = inspected.data.squad?.picks.find(p => p.assetId === 'a1');
    expect(a1Pick?.points).toBeGreaterThan(0);
    expect(a1Pick?.totalPoints).toBe(32 + (a1Pick?.points ?? 0));
  });

  it('locks canonical Round 1 positions over scrambled later snapshots and preserves owned purchase prices on carryover/edits', async () => {
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as {
      canonicalPlayerPositions(contest: unknown): Record<string, string>;
      ownedPurchasePrices(entry: unknown, rounds: unknown, roundNumber: number): Map<string, number>;
      roundSelectionPool(contest: unknown, round: unknown, rules: unknown): Array<{ id: string; position?: string; price: number }>;
    };
    const r1 = {
      id: 'r1', number: 1, name: 'MW1', status: 'FINALIZED', squadSize: 2, fixtures: [],
      valuations: [{ assetId: 'club-a', price: 12, available: true, memberIds: ['p1', 'p2'], stats: { players: [
        { userId: 'p1', price: 12, rating: 70, provisional: false, available: true, position: 'GK', stats: {} },
        { userId: 'p2', price: 12, rating: 70, provisional: false, available: true, position: 'MID', stats: {} },
      ] } }],
    };
    const r2 = {
      id: 'r2', number: 2, name: 'MD2', status: 'OPEN', squadSize: 2, fixtures: [],
      valuations: [{ assetId: 'club-a', price: 17, available: true, memberIds: ['p1', 'p2'], stats: { players: [
        { userId: 'p1', price: 17, rating: 80, provisional: false, available: true, position: 'FWD', stats: {} },
        { userId: 'p2', price: 10, rating: 65, provisional: false, available: true, position: 'GK', stats: {} },
      ] } }],
    };
    const contest = {
      rules: { ...FANTASY_RULES, selectionMode: 'PLAYERS', enforcePositions: true },
      rounds: [r1, r2],
      assets: [{ id: 'club-a', registrationId: 'reg-a', name: 'Club A', registration: { status: 'APPROVED', members: [{ userId: 'p1' }, { userId: 'p2' }] } }],
    };
    const canonical = internal.canonicalPlayerPositions(contest);
    expect(canonical).toEqual({ p1: 'GK', p2: 'MID' });

    const pool = internal.roundSelectionPool(contest, r2, contest.rules);
    expect(pool.find(p => p.id === 'p1')?.position).toBe('GK');
    expect(pool.find(p => p.id === 'p2')?.position).toBe('MID');

    const entry = {
      squads: [
        { roundId: 'r1', picks: [{ assetId: 'p1', name: 'P1', price: 12 }, { assetId: 'p2', name: 'P2', price: 12 }] },
        { roundId: 'r2', picks: [{ assetId: 'p1', name: 'P1', price: 17 }, { assetId: 'p2', name: 'P2', price: 10 }] },
      ],
    };
    const owned = internal.ownedPurchasePrices(entry, [r1, r2], 2);
    expect(owned.get('p1')).toBe(12);
    expect(owned.get('p2')).toBe(12);
  });
});

describe('Fantasy smart notifications (rank jump, Top 3, deadline & transfer unlock)', () => {
  it('emits Top-3 and rank-jump alerts inside recalculate when moving up the leaderboard', async () => {
    const now = new Date();
    const fixture = { id: 'f1', sequence: 1, status: 'COMPLETED', homeRegistrationId: 'a', awayRegistrationId: 'b',
      match: { id: 'm1', status: 'COMPLETED', confirmedResultSubmissionId: 'res1', disputes: [],
        confirmedResult: { id: 'res1', status: 'CONFIRMED', homeScore: 2, awayScore: 0, duoGames: null,
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'a', userIds: ['a'] }, away: { registrationId: 'b', userIds: ['b'] } } }] } } };
    const round = { id: 'r1', status: 'LOCKED', sourceHash: null, revision: 1, name: 'Week 1',
      fixtures: [{ fixtureId: 'f1', homeRegistrationId: 'a', awayRegistrationId: 'b', fixture }],
      valuations: [{ assetId: 'asset-a', memberIds: ['a'] }, { assetId: 'asset-b', memberIds: ['b'] }] };
    const mkEntry = (id: string, assetId: string, prevPts: number) => ({
      id,
      managerUserId: `u-${id}`,
      squads: [{
        id: `sq-${id}`, roundId: 'r1', lockedAt: now, points: prevPts, transferPenaltyPoints: 0,
        captainAssetId: assetId, viceCaptainAssetId: null,
        picks: [{ assetId, name: assetId, price: 20 }], breakdown: [],
      }],
    });
    const contest = {
      id: 'c1', tournamentId: 't1', status: 'OPEN',
      tournament: { id: 't1', mode: 'SOLO', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' },
      rules: FANTASY_RULES,
      assets: [{ id: 'asset-a', registrationId: 'a', name: 'A' }, { id: 'asset-b', registrationId: 'b', name: 'B' }],
      entries: [
        mkEntry('e1', 'asset-b', 4000),
        mkEntry('e2', 'asset-b', 3000),
        mkEntry('e3', 'asset-b', 2000),
        mkEntry('e4', 'asset-a', 1000),
      ],
    };
    const upserts: Array<{ where: { dedupeKey: string }; create: { type: string; userId: string } }> = [];
    const tx = {
      user: { findMany: vi.fn() },
      fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockImplementation(async (args) => { upserts.push(args); return {}; }) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
    };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as unknown as { recalculate(tx: unknown, contest: unknown, round: unknown, now: Date): Promise<void> };
    await internal.recalculate(tx, contest, round, now);
    expect(tx.user.findMany).not.toHaveBeenCalled();
    expect(upserts.some(u => u.where.dedupeKey === 'fantasy:top3:e4:r1:r1' && u.create.type === 'ACHIEVEMENT_RECEIVED')).toBe(true);
    expect(upserts.some(u => u.where.dedupeKey === 'fantasy:rank-jump:e4:r1:2' && u.create.type === 'STATISTICS_UPDATED')).toBe(true);
  });

  it('queues deduplicated deadline reminders (2h window) and weekly transfer unlock alerts', async () => {
    const now = new Date('2026-12-23T11:00:00.000Z');
    const deadlineAt = new Date('2026-12-23T12:30:00.000Z');
    const r1Locked = new Date('2026-12-16T10:00:00.000Z'); // unlocked 1h before now
    const createMany = vi.fn().mockResolvedValue({ count: 2 });
    const prisma = {
      fantasyContest: {
        findMany: vi.fn().mockResolvedValue([{
          id: 'c1',
          name: 'Master Mind Fantasy',
          rules: { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7 },
          rounds: [
            { id: 'r1', number: 1, name: 'Week 1', status: 'FINALIZED', deadlineAt: r1Locked },
            { id: 'r2', number: 2, name: 'Week 2', status: 'OPEN', deadlineAt },
          ],
          entries: [
            {
              id: 'e-active',
              managerUserId: 'u1',
              manager: { notificationPreferences: { matchReminders: true, tournamentActivity: true } },
              squads: [{ roundId: 'r1', lockedAt: r1Locked, createdAt: r1Locked }],
              transfers: [],
            },
            {
              id: 'e-muted',
              managerUserId: 'u2',
              manager: { notificationPreferences: { matchReminders: false, tournamentActivity: false } },
              squads: [{ roundId: 'r1', lockedAt: r1Locked, createdAt: r1Locked }],
              transfers: [],
            },
          ],
        }]),
      },
      notification: { createMany },
    } as unknown as PrismaService;

    const notifier = new FantasyNotificationsService(prisma);
    const result = await notifier.tick(now);
    expect(result).toEqual({ deadlineAlerts: 1, transferAlerts: 1 });
    expect(createMany).toHaveBeenCalledTimes(1);
    const batch = createMany.mock.calls[0][0];
    expect(batch.skipDuplicates).toBe(true);
    expect(batch.data.map((n: { dedupeKey: string }) => n.dedupeKey)).toEqual([
      `fantasy:deadline:e-active:r2:${deadlineAt.getTime()}`,
      `fantasy:transfers-open:e-active:r2:${r1Locked.getTime() + 7 * 86_400_000}`,
    ]);
  });

  it('queues deduplicated round-open alerts within 24h even when per-user unlock passed days ago', async () => {
    const now = new Date('2027-01-02T05:45:00.000Z');
    const openedAt = new Date('2027-01-02T05:07:30.000Z');
    const deadlineAt = new Date('2027-01-02T18:30:00.000Z');
    const oldTransferAt = new Date('2026-12-23T07:00:00.000Z');
    const createMany = vi.fn().mockResolvedValue({ count: 1 });
    const prisma = {
      fantasyContest: {
        findMany: vi.fn().mockResolvedValue([{
          id: 'c-mm',
          name: 'MASTER MIND',
          rules: { ...FANTASY_RULES, autoCreateRounds: 'CONTINUOUS_WEEKLY', weeklyWindowMode: 'FIXED_24H', transferCadence: 'WEEKLY' },
          rounds: [
            { id: 'r8', number: 8, name: 'Week 2', status: 'LOCKED', openedAt: oldTransferAt, deadlineAt: oldTransferAt },
            { id: 'r9', number: 9, name: 'Week 9', status: 'OPEN', openedAt, deadlineAt },
          ],
          entries: [{
            id: 'e1',
            managerUserId: 'u1',
            manager: { notificationPreferences: { matchReminders: true, tournamentActivity: true } },
            squads: [{ roundId: 'r8', lockedAt: oldTransferAt, createdAt: oldTransferAt, transfersUsed: 1 }],
            transfers: [{ roundId: 'r8', outgoingAssetIds: ['a'], incomingAssetIds: ['b'], createdAt: oldTransferAt }],
          }],
        }]),
      },
      notification: { createMany },
    } as unknown as PrismaService;

    const notifier = new FantasyNotificationsService(prisma);
    const result = await notifier.tick(now);
    expect(result).toEqual({ deadlineAlerts: 0, transferAlerts: 1 });
    expect(createMany.mock.calls[0][0].data[0]).toMatchObject({
      userId: 'u1',
      title: 'Week 9 is now open',
      dedupeKey: 'fantasy:round-open:e1:r9',
    });
  });
});

describe('Fantasy squad save bugfixes (net transfers, skipped round, started fixture visibility)', () => {
  const tournament = {
    status: 'ACTIVE', id: 't1', createdByUserId: 'org', leagueId: 'l1', mode: 'SOLO',
    competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG',
  };
  const mkAsset = (id: string) => ({
    id, registrationId: id, name: id.toUpperCase(), initialMemberIds: [],
    registration: { status: 'APPROVED', members: [{ userId: `u-${id}`, user: { fullName: id.toUpperCase(), player: null } }] },
  });
  const mkRound = (id: string, number: number, status: string, offsetDays: number, availableIds: string[]) => ({
    id, number, name: `Round ${number}`, status, squadSize: 2,
    deadlineAt: new Date(Date.now() + offsetDays * 86_400_000),
    fixtures: [{ fixtureId: `fx-${number}`, fixture: { status: 'SCHEDULED', match: null, scheduledAt: null } }],
    valuations: ['a', 'b', 'c'].map(assetId => ({ assetId, price: 20, available: availableIds.includes(assetId), memberIds: [`u-${assetId}`], stats: {} })),
  });
  const makeService = () => new FantasyService(
    { tournament: { findUniqueOrThrow: vi.fn().mockResolvedValue({ leagueId: 'l1' }) } } as unknown as PrismaService,
    { hasTournamentPermission: vi.fn().mockResolvedValue(false), hasScopedRole: vi.fn().mockResolvedValue(false) } as unknown as AuthorizationService,
  );

  it('counts net transfers against the latest prior round and does not double-charge undo swaps', async () => {
    const service = makeService();
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ transfersUsed: number; penalty: number }>;
    };
    const now = new Date();
    const r1Locked = new Date(now.getTime() - 10 * 86_400_000);
    const r1Squad = {
      id: 'sq1', roundId: 'r1',
      picks: [{ assetId: 'a', name: 'A', price: 20 }, { assetId: 'b', name: 'B', price: 20 }],
      captainAssetId: 'a', viceCaptainAssetId: 'b', lockedAt: r1Locked, createdAt: r1Locked,
      transfersUsed: 0, transferPenaltyPoints: 0, revision: 1,
    };
    const r3DraftSquad = {
      id: 'sq3', roundId: 'r3',
      picks: [{ assetId: 'a', name: 'A', price: 20 }, { assetId: 'c', name: 'C', price: 20 }],
      captainAssetId: 'a', viceCaptainAssetId: 'c', lockedAt: null, createdAt: now,
      transfersUsed: 1, transferPenaltyPoints: 0, revision: 1,
    };
    const contest = {
      id: 'c1', tournamentId: 't1', status: 'OPEN', budget: 100, freeTransfers: 1, transferPenalty: 4,
      rules: { ...FANTASY_RULES, transferCadence: 'EVERY_ROUND' },
      tournament,
      assets: ['a', 'b', 'c'].map(mkAsset),
      // Manager skipped r2: latest prior squad is r1
      rounds: [mkRound('r1', 1, 'FINALIZED', -10, ['a', 'b', 'c']), mkRound('r2', 2, 'FINALIZED', -3, ['a', 'b', 'c']), mkRound('r3', 3, 'OPEN', 3, ['a', 'b', 'c'])],
      entries: [{ id: 'e1', managerUserId: 'mgr', name: 'Net XI', squads: [r1Squad, r3DraftSquad], transfers: [] }],
    };
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    // Undoing c -> b back to the R1 squad in R3 yields 0 transfers used and 0 penalty
    const undone = await internal.prepareSquad(tx, contest, 'mgr', {
      roundId: 'r3', name: 'Net XI', assetIds: ['a', 'b'], captainAssetId: 'a', viceCaptainAssetId: 'b', expectedRevision: 1,
    }, now);
    expect(undone.transfersUsed).toBe(0);
    expect(undone.penalty).toBe(0);
  });

  it('re-checks started fixtures cleanly via hasStartedFixtureInRound', async () => {
    const service = makeService();
    const internal = service as unknown as {
      hasStartedFixtureInRound(tx: unknown, round: unknown, now: Date): Promise<boolean>;
    };
    const futureRound = mkRound('r1', 1, 'OPEN', 2, ['a', 'b', 'c']);
    const txNoSub = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    expect(await internal.hasStartedFixtureInRound(txNoSub, futureRound, new Date())).toBe(false);

    const txWithSub = { resultSubmission: { count: vi.fn().mockResolvedValue(1) } };
    expect(await internal.hasStartedFixtureInRound(txWithSub, futureRound, new Date())).toBe(true);
  });

  it('allows free emergency replacement inside weekly lock when a prior pick left the tournament market', async () => {
    const service = makeService();
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ transfersUsed: number; penalty: number }>;
    };
    const now = new Date();
    const r1Locked = new Date(now.getTime() - 2 * 86_400_000); // still inside 7-day weekly lock
    const priorSquad = {
      id: 'sq1', roundId: 'r1',
      picks: [{ assetId: 'a', name: 'A', price: 20 }, { assetId: 'departed', name: 'SANDY_1012', price: 9 }],
      captainAssetId: 'a', viceCaptainAssetId: 'departed', lockedAt: r1Locked, createdAt: r1Locked,
      transfersUsed: 0, transferPenaltyPoints: 0, revision: 1,
    };
    const contest = {
      id: 'c1', tournamentId: 't1', status: 'OPEN', budget: 100, freeTransfers: 1, transferPenalty: 4,
      rules: { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7 },
      tournament,
      assets: ['a', 'b', 'c'].map(mkAsset),
      rounds: [mkRound('r1', 1, 'FINALIZED', -2, ['a', 'b', 'c']), mkRound('r2', 2, 'OPEN', 5, ['a', 'b', 'c'])],
      entries: [{ id: 'e1', managerUserId: 'mgr', name: 'Fire', squads: [priorSquad], transfers: [] }],
    };
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    const result = await internal.prepareSquad(tx, contest, 'mgr', {
      roundId: 'r2', name: 'Fire', assetIds: ['a', 'c'], captainAssetId: 'a', viceCaptainAssetId: 'c', expectedRevision: 0,
    }, now);
    expect(result.transfersUsed).toBe(0);
    expect(result.penalty).toBe(0);
  });

  it('extends an OPEN round deadline even when a prior FINALIZED round carries a stale future deadlineAt', async () => {
    const now = new Date('2026-12-22T19:20:00.000Z');
    const r7LockedAt = new Date('2026-12-21T08:08:50.000Z');
    const r7StaleDeadline = new Date('2026-12-26T14:15:44.000Z');
    const r8NewDeadline = new Date('2026-12-23T12:30:00.000Z');
    const contest = {
      id: 'c-order', tournamentId: 't1', status: 'OPEN', updatedAt: now,
      tournament: { status: 'ACTIVE', mode: 'SOLO', leagueId: 'l1', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' },
      rules: FANTASY_RULES, assets: [], entries: [],
      rounds: [
        { id: 'r7', number: 7, name: 'Week 1 · MD 7', status: 'FINALIZED', deadlineAt: r7StaleDeadline, lockedAt: r7LockedAt, fixtures: [] },
        { id: 'r8', number: 8, name: 'Week 2 (MD 8–14)', status: 'OPEN', deadlineAt: r8NewDeadline, lockedAt: null, fixtures: [] },
      ],
    };
    const roundUpdate = vi.fn().mockResolvedValue({});
    const auditCreate = vi.fn().mockResolvedValue({});
    const prisma = {
      fantasyRound: { update: roundUpdate },
      fantasySquad: { updateMany: vi.fn().mockResolvedValue({}) },
      auditLog: { create: auditCreate },
    } as unknown as PrismaService;
    const auth = { hasTournamentPermission: vi.fn().mockResolvedValue(true), hasScopedRole: vi.fn().mockResolvedValue(false) } as unknown as AuthorizationService;
    const service = new FantasyService(prisma, auth);
    const internal = service as unknown as {
      access(): Promise<{ tournamentId: string }>;
      locked(id: string, fn: (tx: unknown, c: unknown, n: Date) => Promise<unknown>): Promise<unknown>;
    };
    vi.spyOn(internal, 'access').mockResolvedValue({ tournamentId: 't1' });
    vi.spyOn(internal, 'locked').mockImplementation(async (_id, fn) => fn(prisma, contest, now));

    const res = await service.extendRoundDeadline('admin-1', 'c-order', 'r8', { deadlineAt: r8NewDeadline.toISOString() });
    expect(res.data).toEqual({ roundId: 'r8', status: 'OPEN', deadlineAt: r8NewDeadline.toISOString(), reopened: false });
    expect(roundUpdate).toHaveBeenCalledWith({
      where: { id: 'r8' },
      data: { status: 'OPEN', deadlineAt: r8NewDeadline, lockedAt: null, sourceHash: null },
    });
    expect(auditCreate).toHaveBeenCalledTimes(1);
  });

  it('allows removing a healthy pick to free budget when a departed pick cannot be replaced inside remaining budget', async () => {
    const service = makeService();
    const internal = service as unknown as {
      prepareSquad(tx: unknown, contest: unknown, userId: string, dto: unknown, now: Date): Promise<{ transfersUsed: number; penalty: number }>;
    };
    const now = new Date();
    const r1Locked = new Date(now.getTime() - 2 * 86_400_000);
    const priorSquad = {
      id: 'sq1', roundId: 'r1',
      picks: [
        { assetId: 'a', name: 'A', price: 20 },
        { assetId: 'departed', name: 'SANDY_1012', price: 9 },
      ],
      captainAssetId: 'a', viceCaptainAssetId: 'departed', lockedAt: r1Locked, createdAt: r1Locked,
      transfersUsed: 0, transferPenaltyPoints: 0, revision: 1,
    };
    const r2 = {
      id: 'r2', number: 2, name: 'Round 2', status: 'OPEN', squadSize: 2,
      deadlineAt: new Date(now.getTime() + 5 * 86_400_000),
      fixtures: [{ fixtureId: 'fx-2', fixture: { status: 'SCHEDULED', match: null, scheduledAt: null } }],
      valuations: [
        { assetId: 'a', price: 20, available: true, memberIds: ['u-a'], stats: {} },
        { assetId: 'b', price: 11, available: true, memberIds: ['u-b'], stats: {} },
        { assetId: 'c', price: 12, available: true, memberIds: ['u-c'], stats: {} },
      ],
    };
    const contest = {
      id: 'c-relief', tournamentId: 't1', status: 'OPEN', budget: 29, freeTransfers: 1, transferPenalty: 4,
      rules: { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7 },
      tournament,
      assets: ['a', 'b', 'c'].map(mkAsset),
      rounds: [mkRound('r1', 1, 'FINALIZED', -2, ['a', 'b', 'c']), r2],
      entries: [{ id: 'e1', managerUserId: 'mgr', name: 'Relief XI', squads: [priorSquad], transfers: [] }],
    };
    const tx = { resultSubmission: { count: vi.fn().mockResolvedValue(0) } };
    // Remaining after removing departed (9M) = 9M, but cheapest healthy pick is 11M.
    // Swapping healthy 'a' (20M) + departed (9M) -> 'b' (11M) + 'c' (12M) = 23M <= 29M must succeed.
    const saved = await internal.prepareSquad(tx, contest, 'mgr', {
      roundId: 'r2', name: 'Relief XI', assetIds: ['b', 'c'], captainAssetId: 'b', viceCaptainAssetId: 'c', expectedRevision: 0,
    }, now);
    expect(saved.penalty).toBe(0);
  });

  it('excludes forced/emergency replacements (transfersUsed === 0) from resetting WEEKLY / EVERY_5_ROUNDS locks', () => {
    const now = new Date('2026-12-20T00:00:00.000Z');
    const r1Locked = new Date('2026-12-10T00:00:00.000Z'); // 10 days ago
    const r2Emergency = new Date('2026-12-18T00:00:00.000Z'); // 2 days ago (would lock if counted!)
    const rounds = [
      { id: 'r1', number: 1, deadlineAt: r1Locked },
      { id: 'r2', number: 2, deadlineAt: r2Emergency },
      { id: 'r3', number: 3, deadlineAt: new Date('2026-12-25T00:00:00.000Z') },
    ];
    const entry = {
      squads: [
        { roundId: 'r1', lockedAt: r1Locked, createdAt: r1Locked, transfersUsed: 0 },
        { roundId: 'r2', lockedAt: r2Emergency, createdAt: r2Emergency, transfersUsed: 0 },
      ],
      transfers: [
        { roundId: 'r2', outgoingAssetIds: ['gone'], incomingAssetIds: ['sub'], createdAt: r2Emergency },
      ],
    };
    const weekly = computeFantasyTransferWindow(
      { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7 },
      rounds,
      rounds[2],
      entry,
      0,
      now,
    );
    expect(weekly.allowed).toBe(true);
    expect(weekly.lastChangedRoundNumber).toBe(1);

    const fiveRounds = computeFantasyTransferWindow(
      { ...FANTASY_RULES, transferCadence: 'EVERY_5_ROUNDS', transferIntervalRounds: 5 },
      rounds,
      { id: 'r6', number: 6, deadlineAt: new Date('2027-01-01T00:00:00.000Z') },
      entry,
      0,
      now,
    );
    expect(fiveRounds.allowed).toBe(true);
    expect(fiveRounds.lastChangedRoundNumber).toBe(1);
  });

  it('awards podium coins idempotently when roundAction(FINALIZE) completes a round', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2026-12-20T00:00:00.000Z');
    const fixture = {
      id: 'fx-1', status: 'COMPLETED', sequence: 1, homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
      match: {
        id: 'm-1', status: 'COMPLETED', confirmedResultSubmissionId: 'res-1', disputes: [],
        confirmedResult: {
          id: 'res-1', status: 'CONFIRMED', homeScore: 2, awayScore: 0, duoGames: null,
          statEvents: [{ type: 'APPLY', payload: { home: { registrationId: 'reg-a', userIds: ['u-a'] }, away: { registrationId: 'reg-b', userIds: ['u-b'] } } }],
        },
      },
    };
    const round = {
      id: 'r-fin', number: 1, name: 'Round 1', status: 'LOCKED', squadSize: 1,
      deadlineAt: new Date(now.getTime() - 3600_000), lockedAt: now, finalizedAt: null, sourceHash: null, revision: 0,
      fixtures: [{ fixtureId: 'fx-1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture }],
      valuations: [{ assetId: 'asset-a', memberIds: ['u-a'] }, { assetId: 'asset-b', memberIds: ['u-b'] }],
    };
    const contest = {
      id: 'c-fin', tournamentId: 't-1', status: 'OPEN', updatedAt: now, name: 'Fin',
      budget: 100, squadSize: 1, freeTransfers: 1, transferPenalty: 4,
      rules: FANTASY_RULES,
      tournament: { status: 'ACTIVE', mode: 'SOLO', leagueId: 'l-1', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG' },
      assets: [{ id: 'asset-a', registrationId: 'reg-a', name: 'A' }, { id: 'asset-b', registrationId: 'reg-b', name: 'B' }],
      rounds: [round],
      entries: [
        { id: 'e-1', managerUserId: 'mgr-1', name: 'Winner', squads: [{ id: 'sq-1', roundId: 'r-fin', lockedAt: now, points: 3000, transferPenaltyPoints: 0, captainAssetId: 'asset-a', viceCaptainAssetId: 'asset-a', picks: [{ assetId: 'asset-a', name: 'A', price: 10 }], breakdown: [] }], transfers: [] },
      ],
    };
    const tx: any = {
      fantasyRound: { update: vi.fn().mockResolvedValue({}) },
      fantasySquad: { update: vi.fn().mockResolvedValue({}) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}) },
      $executeRaw: vi.fn().mockResolvedValue(1),
      arenaCoinEntry: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      playerRewardWallet: { update: vi.fn().mockResolvedValue({ balance: 150 }) },
    };
    const service = new FantasyService({} as PrismaService, {} as AuthorizationService);
    const internal = service as any;
    vi.spyOn(internal, 'access').mockResolvedValue({ tournamentId: 't-1' });
    vi.spyOn(internal, 'locked').mockImplementation(async (...args: unknown[]) => {
      const fn = args[1] as (txArg: unknown, cArg: unknown, nArg: Date) => Promise<unknown>;
      return fn(tx, contest, now);
    });

    await service.roundAction('admin-1', 'c-fin', 'r-fin', { action: 'FINALIZE' });
    expect(tx.arenaCoinEntry.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: 'mgr-1',
        kind: 'FANTASY_PODIUM',
        reference: 'fantasy:r-fin:rank:1',
        delta: 150,
      }),
    });
  });
});

describe('Fantasy continuous weekly auto-scoring until tournament completes', () => {
  const applyEvent = {
    type: 'APPLY',
    payload: { home: { registrationId: 'reg-a', userIds: ['a1'] }, away: { registrationId: 'reg-b', userIds: ['b1'] } },
  };
  const mkFx = (id: string, status: string, roundNumber: number, scheduledAt: Date | null, homeScore = 2, awayScore = 0) => ({
    id, roundNumber, roundName: `Matchday ${roundNumber}`, sequence: roundNumber, publishedAt: new Date('2027-01-01T00:00:00Z'),
    scheduledAt, status, homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b',
    match: status === 'COMPLETED'
      ? {
          id: `m-${id}`, status: 'COMPLETED', confirmedResultSubmissionId: `res-${id}`, disputes: [], resultSubmissions: [], duoGameProgress: null,
          confirmedResult: { id: `res-${id}`, status: 'CONFIRMED', homeScore, awayScore, duoGames: null, statEvents: [applyEvent] },
        }
      : { id: `m-${id}`, status: 'UNSCHEDULED', confirmedResultSubmissionId: null, disputes: [], resultSubmissions: [], duoGameProgress: null, confirmedResult: null },
  });
  const mkContest = (now: Date, openedAt: Date, tournamentStatus: string, r1Fixtures: Array<Record<string, unknown>>, r1Status = 'LOCKED') => {
    const r1 = {
      id: 'r1', number: 1, name: 'Week 1', status: r1Status, squadSize: 2,
      deadlineAt: openedAt, openedAt, lockedAt: r1Status === 'LOCKED' ? openedAt : null, finalizedAt: null, lastScoredAt: null,
      sourceHash: null, revision: 1, fixtures: r1Fixtures,
      valuations: [{ assetId: 'asset-a', price: 18, available: true, memberIds: ['a1'] }, { assetId: 'asset-b', price: 18, available: true, memberIds: ['b1'] }],
    };
    return {
      id: 'c-cw', tournamentId: 't-cw', name: 'Continuous Weekly Fantasy', status: 'OPEN',
      budget: 100, squadSize: 2, freeTransfers: 1, transferPenalty: 4, updatedAt: now,
      rules: { ...FANTASY_RULES, transferCadence: 'WEEKLY', transferIntervalDays: 7, autoCreateRounds: 'CONTINUOUS_WEEKLY', allowAdminParticipation: true, allowLateJoin: true },
      tournament: { status: tournamentStatus, mode: 'SOLO', leagueId: 'l-1', competitionFormat: 'CUSTOM_MANUAL', legType: 'SINGLE_LEG', teamSize: 1, createdByUserId: 'admin-1' },
      assets: [
        { id: 'asset-a', registrationId: 'reg-a', name: 'Club A', initialMemberIds: ['a1'], registration: { id: 'reg-a', status: 'APPROVED', entryName: 'Club A', members: [{ userId: 'a1', user: { fullName: 'A1', player: null } }] } },
        { id: 'asset-b', registrationId: 'reg-b', name: 'Club B', initialMemberIds: ['b1'], registration: { id: 'reg-b', status: 'APPROVED', entryName: 'Club B', members: [{ userId: 'b1', user: { fullName: 'B1', player: null } }] } },
      ],
      rounds: [r1] as Array<Record<string, unknown>>,
      entries: [{
        id: 'e1', managerUserId: 'mgr1', name: 'Weekly XI',
        squads: [{
          id: 'sq1', entryId: 'e1', roundId: 'r1',
          picks: [{ assetId: 'asset-a', name: 'Club A', price: 18 }, { assetId: 'asset-b', name: 'Club B', price: 18 }],
          captainAssetId: 'asset-a', viceCaptainAssetId: 'asset-b', budgetUsed: 36,
          lockedAt: r1Status === 'LOCKED' ? openedAt : null, transferPenaltyPoints: 0, points: 0, breakdown: [],
        }] as Array<Record<string, unknown>>,
        transfers: [],
      }],
    };
  };
  const mkPrisma = (contest: ReturnType<typeof mkContest>, now: Date, allFixtures: Array<Record<string, unknown>>) => {
    let roundSeq = 1;
    let squadSeq = 1;
    const createdRounds: Array<{ id: string; number: number; name: string; status: string }> = [];
    const moved: Array<Record<string, unknown>> = [];
    const prisma: Record<string, any> = {
      fantasyContest: {
        findUnique: vi.fn().mockResolvedValue(contest),
        findFirst: vi.fn().mockResolvedValue({ tournamentId: contest.tournamentId }),
        update: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => Object.assign(contest, data)),
      },
      tournamentRegistration: { findMany: vi.fn().mockResolvedValue([]) },
      tournament: { findMany: vi.fn().mockResolvedValue([]) },
      user: { findMany: vi.fn().mockResolvedValue([]) },
      fixture: { findMany: vi.fn().mockResolvedValue(allFixtures) },
      fantasyRound: {
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => {
          const rec = { id: `r${++roundSeq}`, revision: 0, lastScoredAt: null, finalizedAt: null, sourceHash: null, ...data };
          createdRounds.push({ id: rec.id, number: rec.number as number, name: rec.name as string, status: rec.status as string });
          return rec;
        }),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({ id: where.id, ...data })),
      },
      fantasyValuation: { create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => data), update: vi.fn().mockResolvedValue({}) },
      fantasyRoundFixture: {
        createMany: vi.fn().mockResolvedValue({ count: 1 }),
        updateMany: vi.fn().mockImplementation(async (args: Record<string, unknown>) => { moved.push(args); return { count: 1 }; }),
      },
      fantasySquad: {
        create: vi.fn().mockImplementation(async ({ data }: { data: Record<string, unknown> }) => ({ id: `sq${++squadSeq}`, transferPenaltyPoints: 0, points: 0, ...data })),
        update: vi.fn().mockImplementation(async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const sq = contest.entries[0].squads.find(s => s.id === where.id);
          if (sq) Object.assign(sq, data);
          return { id: where.id, ...data };
        }),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
      fantasyAsset: { update: vi.fn().mockResolvedValue({}) },
      resultSubmission: { count: vi.fn().mockResolvedValue(0) },
      notification: { upsert: vi.fn().mockResolvedValue({}) },
      auditLog: { create: vi.fn().mockResolvedValue({}), findMany: vi.fn().mockResolvedValue([]) },
      $executeRaw: vi.fn().mockResolvedValue(1),
      arenaCoinEntry: { findUnique: vi.fn().mockResolvedValue(null), create: vi.fn().mockResolvedValue({}) },
      playerRewardWallet: { update: vi.fn().mockResolvedValue({ balance: 150 }) },
      $queryRaw: vi.fn().mockResolvedValue([{ now }]),
    };
    prisma.$transactionWithRetry = vi.fn().mockImplementation(async (fn: (client: unknown) => Promise<unknown>) => fn(prisma));
    return { prisma, createdRounds, moved };
  };

  it('auto-attaches new fixtures and keeps updating points inside the current 7-day cycle', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const openedAt = new Date('2027-01-01T10:00:00Z');
    const now = new Date('2027-01-03T10:00:00Z');
    const fx1 = mkFx('fx-1', 'COMPLETED', 1, new Date('2027-01-01T12:00:00Z'));
    const fx2 = mkFx('fx-2', 'COMPLETED', 2, new Date('2027-01-02T12:00:00Z'));
    const contest = mkContest(now, openedAt, 'ACTIVE', [{ contestId: 'c-cw', roundId: 'r1', fixtureId: 'fx-1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: fx1 }]);
    const { prisma, createdRounds } = mkPrisma(contest, now, [fx1, fx2]);
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(true) } as unknown as AuthorizationService);

    await service.resultsChanged('t-cw');
    expect(createdRounds).toHaveLength(0);
    expect(prisma.fantasyRoundFixture.createMany).toHaveBeenCalledWith({
      data: [{ contestId: 'c-cw', roundId: 'r1', fixtureId: 'fx-2', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b' }],
      skipDuplicates: true,
    });
    expect((contest.entries[0].squads[0] as { points: number }).points).toBeGreaterThan(0);
  });

  it('rolls unstarted fixtures into Week 2 (OPEN), carries squads over, and finalizes resolved Week 1 after 7 days', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const openedAt = new Date('2027-01-01T10:00:00Z');
    const now = new Date('2027-01-09T10:00:00Z');
    const fx1 = mkFx('fx-1', 'COMPLETED', 1, new Date('2027-01-02T12:00:00Z'));
    const fx2 = mkFx('fx-2', 'SCHEDULED', 2, new Date('2027-01-10T12:00:00Z'));
    const fx3 = mkFx('fx-3', 'SCHEDULED', 3, new Date('2027-01-11T12:00:00Z'));
    const contest = mkContest(now, openedAt, 'ACTIVE', [
      { contestId: 'c-cw', roundId: 'r1', fixtureId: 'fx-1', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: fx1 },
      { contestId: 'c-cw', roundId: 'r1', fixtureId: 'fx-2', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b', fixture: fx2 },
    ]);
    const { prisma, createdRounds, moved } = mkPrisma(contest, now, [fx1, fx2, fx3]);
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(true) } as unknown as AuthorizationService);

    await service.resultsChanged('t-cw');
    expect(createdRounds).toEqual([{ id: 'r2', number: 2, name: 'Week 2', status: 'OPEN' }]);
    expect(moved).toEqual([{ where: { contestId: 'c-cw', roundId: 'r1', fixtureId: { in: ['fx-2'] } }, data: { roundId: 'r2' } }]);
    expect(prisma.fantasySquad.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ entryId: 'e1', roundId: 'r2' }) }));
    expect(contest.rounds[0].status).toBe('FINALIZED');
  });

  it('attaches final completed fixtures and finalizes open rounds when tournament completes', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const openedAt = new Date('2027-01-01T10:00:00Z');
    const now = new Date('2027-01-15T10:00:00Z');
    const fxFinal = mkFx('fx-final', 'COMPLETED', 5, new Date('2027-01-14T18:00:00Z'), 3, 1);
    const contest = mkContest(now, openedAt, 'COMPLETED', [], 'OPEN');
    const { prisma } = mkPrisma(contest, now, [fxFinal]);
    const service = new FantasyService(prisma as unknown as PrismaService, { isSuperAdmin: vi.fn().mockResolvedValue(true) } as unknown as AuthorizationService);

    await service.resultsChanged('t-cw');
    expect(contest.rounds[0].status).toBe('FINALIZED');
    expect(prisma.fantasyRoundFixture.createMany).toHaveBeenCalledWith({
      data: [{ contestId: 'c-cw', roundId: 'r1', fixtureId: 'fx-final', homeRegistrationId: 'reg-a', awayRegistrationId: 'reg-b' }],
      skipDuplicates: true,
    });
    expect((contest.entries[0].squads[0] as { points: number }).points).toBeGreaterThan(0);
  });

  it('allows enabling CONTINUOUS_WEEKLY via updateLiveRules even when a round is already LOCKED', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2027-01-03T10:00:00Z');
    const contest = mkContest(now, new Date('2027-01-01T10:00:00Z'), 'ACTIVE', []);
    contest.rules.autoCreateRounds = 'MANUAL';
    const { prisma } = mkPrisma(contest, now, []);
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);

    const updated = await service.updateLiveRules('admin-1', 'c-cw', { autoCreateRounds: 'CONTINUOUS_WEEKLY' });
    expect(updated.data.rules.autoCreateRounds).toBe('CONTINUOUS_WEEKLY');
    expect(prisma.fixture.findMany).toHaveBeenCalled();
  });

  it('opens a synchronized 24h window in FIXED_24H mode and excludes fixtures starting before close', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const openedWeek1 = new Date('2027-01-01T10:00:00Z');
    const now = new Date('2027-01-08T10:05:00Z');
    const fxMidWindow = mkFx('fx-mid', 'SCHEDULED', 2, new Date('2027-01-08T22:00:00Z'));
    const fxAfter24h = mkFx('fx-after', 'SCHEDULED', 3, new Date('2027-01-09T18:30:00Z'));
    const contest = mkContest(now, openedWeek1, 'ACTIVE', [
      { fixtureId: 'fx-old', fixture: mkFx('fx-old', 'COMPLETED', 1, openedWeek1) },
    ]);
    contest.rules.weeklyWindowMode = 'FIXED_24H';
    const { prisma, createdRounds } = mkPrisma(contest, now, [fxMidWindow, fxAfter24h]);
    const service = new FantasyService(prisma as unknown as PrismaService, {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      hasTournamentPermission: vi.fn().mockResolvedValue(true),
    } as unknown as AuthorizationService);

    await service.resultsChanged('t-cw');
    expect(createdRounds).toEqual([{ id: 'r2', number: 2, name: 'Week 2', status: 'OPEN' }]);
    const createCall = prisma.fantasyRound.create.mock.calls[0][0].data;
    expect(createCall.deadlineAt.getTime()).toBe(now.getTime() + 24 * 3_600_000);
    const attachedIds = prisma.fantasyRoundFixture.createMany.mock.calls.flatMap(
      (call: [{ data: Array<{ fixtureId: string }> }]) => call[0].data.map(row => row.fixtureId),
    );
    expect(attachedIds).toContain('fx-after');
    expect(attachedIds).not.toContain('fx-mid');
    const recentTransfer = new Date(now.getTime() - 3_600_000);
    const fixedWin = computeFantasyTransferWindow(
      contest.rules,
      [{ id: 'r1', number: 1, deadlineAt: openedWeek1 }, { id: 'r2', number: 2, deadlineAt: createCall.deadlineAt }],
      { id: 'r2', number: 2, deadlineAt: createCall.deadlineAt },
      {
        squads: [{ roundId: 'r1', lockedAt: openedWeek1, createdAt: openedWeek1, transfersUsed: 1 }],
        transfers: [{ roundId: 'r1', outgoingAssetIds: ['a'], incomingAssetIds: ['b'], createdAt: recentTransfer }],
      },
      0,
      now,
    );
    expect(fixedWin.allowed).toBe(true);
    const rollingWin = computeFantasyTransferWindow(
      { ...contest.rules, weeklyWindowMode: 'ROLLING' },
      [{ id: 'r1', number: 1, deadlineAt: openedWeek1 }, { id: 'r2', number: 2, deadlineAt: createCall.deadlineAt }],
      { id: 'r2', number: 2, deadlineAt: createCall.deadlineAt },
      {
        squads: [{ roundId: 'r1', lockedAt: openedWeek1, createdAt: openedWeek1, transfersUsed: 1 }],
        transfers: [{ roundId: 'r1', outgoingAssetIds: ['a'], incomingAssetIds: ['b'], createdAt: recentTransfer }],
      },
      0,
      now,
    );
    expect(rollingWin.allowed).toBe(false);
  });

  it('blocks enforcePositions=true in SOLO mode across updateLiveRules and updatePlayerPositions', async () => {
    vi.stubEnv('FANTASY_ENABLED', 'true');
    const now = new Date('2027-01-08T10:05:00Z');
    const contest = mkContest(now, new Date('2027-01-01T10:00:00Z'), 'ACTIVE', []);
    contest.tournament.mode = 'SOLO';
    contest.rules.selectionMode = 'PLAYERS';
    const { prisma } = mkPrisma(contest, now, []);
    const authorization = {
      isSuperAdmin: vi.fn().mockResolvedValue(true),
      assertCanManageTournamentPermission: vi.fn().mockResolvedValue(undefined),
    };
    const service = new FantasyService(prisma as unknown as PrismaService, authorization as unknown as AuthorizationService);
    await expect(service.updateLiveRules('admin-1', 'c-cw', { enforcePositions: true })).rejects.toThrow(/Duo and Team/i);
    contest.rounds[0].status = 'OPEN';
    await expect(service.updatePlayerPositions('admin-1', 'c-cw', { assignments: [] })).rejects.toThrow(/Duo and Team/i);
  });
});
