import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaModule } from '../src/database/prisma.module.js';
import { PrismaService } from '../src/database/prisma.service.js';
import { AuthorizationService } from '../src/security/authorization.service.js';
import { configureHttpSecurity } from '../src/security/http-security.js';
import { FantasyController } from '../src/fantasy/fantasy.controller.js';
import { FantasyService } from '../src/fantasy/fantasy.service.js';
import type { FantasyContestDetail } from '../src/fantasy/fantasy.contract.js';

describe('Fantasy management with real PostgreSQL, permissions and row locks', () => {
  let app: INestApplication, db: PrismaService, service: FantasyService;
  let owner: string, manager: string, fixtureAdmin: string, outsider: string, leagueId: string;
  const users: string[] = [], run = randomUUID().slice(0, 8);
  let sequence = 0;
  const token = (id: string) => new JwtService().sign({ sub: id, type: 'access' }, { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 300 });
  const http = (method: 'get' | 'post' | 'patch' | 'delete', path: string, userId = owner, body?: object) => {
    const req = request(app.getHttpServer())[method]('/api/fantasy' + path).set('Authorization', 'Bearer ' + token(userId));
    return body ? req.send(body) : req;
  };
  const detail = async (id: string) => (await service.detail(owner, id)).data;
  const removal = (data: FantasyContestDetail, name = data.contest.name) => ({ expectedVersion: data.management!.version, confirmationName: name, reason: 'Remove unused test setup' });
  beforeAll(async () => {
    const url = new URL(process.env.DATABASE_URL ?? '');
    if (process.env.NODE_ENV !== 'test' || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) || !url.pathname.endsWith('_test')) throw new Error('Requires an explicitly selected disposable loopback *_test database.');
    process.env.FANTASY_ENABLED = 'true';
    process.env.JWT_ACCESS_SECRET = 'fantasy-management-test-' + run;
    app = (await Test.createTestingModule({ imports: [PrismaModule], controllers: [FantasyController], providers: [FantasyService, AuthorizationService, JwtService] }).compile()).createNestApplication();
    configureHttpSecurity(app); await app.init(); db = app.get(PrismaService); service = app.get(FantasyService);
    for (const label of ['owner', 'manager', 'fixture-admin', 'outsider', 'player-a', 'player-b', 'player-c', 'player-d']) users.push((await db.user.create({ data: { fullName: label, email: `fm-${run}-${label}@example.invalid`, passwordHash: 'synthetic-not-a-login', status: 'ACTIVE' } })).id);
    [owner, manager, fixtureAdmin, outsider] = users;
    leagueId = (await db.league.create({ data: { name: 'Fantasy management test', code: `FM${run}`, creatorUserId: owner } })).id;
    await db.leagueAdmin.create({ data: { leagueId, userId: owner, role: 'OWNER' } });
    await db.leagueMember.createMany({ data: users.filter(id => id !== outsider).map(userId => ({ leagueId, userId, type: 'PRIMARY' })) });
  }, 30_000);
  afterAll(async () => {
    if (leagueId) await db.fantasyContest.deleteMany({ where: { tournament: { leagueId } } });
    if (leagueId) await db.league.delete({ where: { id: leagueId } });
    if (users.length) await db.user.deleteMany({ where: { id: { in: users } } });
    await app?.close();
  });
  async function setup(roundCount = 1) {
    const n = ++sequence;
    const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: owner, code: `FM${run}${n}`, name: `Management Cup ${n}`, mode: 'SOLO', format: 'ROUND_ROBIN', competitionFormat: 'CUSTOM_MANUAL', maxEntries: 4, teamSize: 1, status: 'ACTIVE' } });
    await db.tournamentAdmin.create({ data: { tournamentId: tournament.id, userId: fixtureAdmin, role: 'ADMIN', permissions: ['MANAGE_FIXTURES'] } });
    const entries = [];
    for (const userId of users.slice(4)) entries.push(await db.tournamentRegistration.create({ data: { tournamentId: tournament.id, registeredByUserId: userId, entryName: `Entry ${entries.length}`, status: 'APPROVED', members: { create: { tournamentId: tournament.id, userId } } } }));
    const fixtures = [];
    for (let i = 0; i < roundCount; i++) fixtures.push(await db.fixture.create({ data: { tournamentId: tournament.id, fixtureCode: `FM-${run}-${n}-${i}`, sequence: i + 1, roundNumber: i + 1, bracketPosition: 1, roundName: `Official Round ${i + 1}`, homeRegistrationId: entries[0].id, awayRegistrationId: entries[1].id, publishedAt: new Date(), status: 'SCHEDULED', scheduledAt: new Date(Date.now() + (i + 3) * 86400_000) } }));
    const id = (await service.createContest(owner, tournament.id, { name: `Fantasy ${n}`, squadSize: 2 })).data.contestId;
    for (let i = 0; i < roundCount; i++) await service.createRound(owner, id, { name: `Round ${i + 1}`, fixtureIds: [fixtures[i].id], deadlineAt: new Date(Date.now() + (i + 1) * 86400_000).toISOString() });
    return { id, tournament, fixtures, entries };
  }
  it('requires authentication, exact settings permission and strict confirmation DTOs', async () => {
    const { id } = await setup(); const data = await detail(id), body = removal(data);
    await request(app.getHttpServer()).delete(`/api/fantasy/contests/${id}`).send(body).expect(401);
    await http('delete', `/contests/${id}`, manager, body).expect(403);
    await http('delete', `/contests/${id}`, fixtureAdmin, body).expect(403);
    await http('delete', `/contests/${id}`, outsider, body).expect(404);
    await http('delete', `/contests/${id}`, owner, { ...body, expectedVersion: undefined }).expect(400);
    await http('delete', `/contests/${id}`, owner, { ...body, confirmationName: 'wrong name' }).expect(400);
    await http('delete', `/contests/${id}`, owner, { ...body, reason: '        ' }).expect(400);
    await http('delete', `/contests/${id}`, owner, { ...body, deleteEverything: true }).expect(400);
    expect(await db.fantasyContest.count({ where: { id } })).toBe(1);
    expect((await service.detail(manager, id).catch(() => null))).toBeNull();
  });
  it('deletes only Fantasy children, retains official fixtures and audit, and permits recreation', async () => {
    const { id, tournament, fixtures, entries } = await setup(2);
    const officialBefore = await db.tournament.findUnique({ where: { id: tournament.id }, include: { fixtures: true, registrations: true } });
    await http('delete', `/contests/${id}`, owner, removal(await detail(id))).expect(200);
    expect(await db.fantasyContest.count({ where: { id } })).toBe(0);
    expect(await db.fantasyRound.count({ where: { contestId: id } })).toBe(0);
    expect(await db.fantasyAsset.count({ where: { contestId: id } })).toBe(0);
    expect(await db.fantasyRoundFixture.count({ where: { contestId: id } })).toBe(0);
    expect(await db.auditLog.count({ where: { targetId: id, action: 'FANTASY_CONTEST_DELETED' } })).toBe(1);
    expect(await db.tournament.findUnique({ where: { id: tournament.id }, include: { fixtures: true, registrations: true } })).toEqual(officialBefore);
    expect(fixtures).toHaveLength(2); expect(entries).toHaveLength(4);
    const fresh = await service.createContest(owner, tournament.id, { squadSize: 2 }); expect(fresh.data.contestId).not.toBe(id);
    const config = (await service.config(owner)).data;
    expect('manageableContests' in config && config.manageableContests.some(item => item.id === fresh.data.contestId)).toBe(true);
    expect('manageableContests' in config && config.manageableContests.some(item => item.id === id)).toBe(false);
  });
  it('deletes a middle draft, frees its fixture and closes the number gap without altering published rounds', async () => {
    const { id, fixtures } = await setup(3);
    await service.contestAction(owner, id, { action: 'OPEN' });
    const data = await detail(id), middle = data.rounds[1], first = data.rounds[0];
    await http('delete', `/contests/${id}/rounds/${middle.id}`, owner, removal(data, middle.name)).expect(200);
    const updated = await detail(id);
    expect(updated.rounds.map(round => round.number)).toEqual([1, 2]);
    expect(updated.rounds[0]).toEqual(first);
    expect(updated.fixtures.find(fixture => fixture.id === fixtures[1].id)?.assigned).toBe(false);
    await http('delete', `/contests/${id}/rounds/${first.id}`, owner, removal(updated, first.name)).expect(409);
    expect(await db.fixture.count({ where: { id: { in: fixtures.map(fixture => fixture.id) } } })).toBe(3);
  });
  it('protects joined managers and preserves their saved selections when cancelled', async () => {
    const { id } = await setup(); await service.contestAction(owner, id, { action: 'OPEN' });
    const initial = await detail(id), round = initial.rounds[0], assets = initial.market.filter(asset => asset.available).slice(0, 2).map(asset => asset.id);
    await service.saveSquad(manager, id, { roundId: round.id, name: 'History survives', assetIds: assets, captainAssetId: assets[0], viceCaptainAssetId: assets[1], expectedRevision: 0 });
    const current = await detail(id), before = await db.fantasySquad.findMany({ where: { roundId: round.id } });
    expect(current.management?.canDelete).toBe(false);
    await http('delete', `/contests/${id}`, owner, removal(current)).expect(409);
    await service.contestAction(owner, id, { action: 'CANCEL', reason: 'Tournament rescheduled', expectedVersion: current.management!.version });
    await http('delete', `/contests/${id}`, owner, removal(await detail(id))).expect(409);
    expect(await db.fantasySquad.findMany({ where: { roundId: round.id } })).toEqual(before);
    const player = await service.detail(manager, id); expect(player.data.contest.status).toBe('CANCELLED'); expect(player.data.management).toBeUndefined(); expect(player.data.myEntry?.squads).toHaveLength(1);
  });
  it('protects a joined entry even before any squad exists', async () => {
    const { id } = await setup();
    await db.fantasyEntry.create({ data: { contestId: id, managerUserId: manager, name: 'Joined manager' } });
    await http('delete', `/contests/${id}`, owner, removal(await detail(id))).expect(409);
    expect(await db.fantasyEntry.count({ where: { contestId: id } })).toBe(1);
  });
  it('blocks removal after an official fixture starts early and retains published snapshots', async () => {
    const { id, fixtures } = await setup(); await service.contestAction(owner, id, { action: 'OPEN' });
    const data = await detail(id);
    await db.fixture.update({ where: { id: fixtures[0].id }, data: { status: 'LIVE' } });
    await http('delete', `/contests/${id}`, owner, removal(data)).expect(409);
    expect(await db.fantasyValuation.count({ where: { roundId: data.rounds[0].id } })).toBeGreaterThan(0);
  });
  it('rejects a draft with scoring snapshots and a deletion that would renumber published history', async () => {
    const { id } = await setup(2); const data = await detail(id), [first, later] = data.rounds;
    await db.fantasyValuation.create({ data: { roundId: first.id, assetId: data.market[0].id, price: 20, rating: 50, memberIds: [], stats: {} } });
    await http('delete', `/contests/${id}/rounds/${first.id}`, owner, removal(await detail(id), first.name)).expect(409);
    await db.fantasyRound.update({ where: { id: later.id }, data: { status: 'FINALIZED', finalizedAt: new Date() } });
    await http('delete', `/contests/${id}/rounds/${first.id}`, owner, removal(await detail(id), first.name)).expect(409);
    expect(await db.fantasyRound.count({ where: { contestId: id } })).toBe(2);
  });
  it.each(['LOCKED', 'FINALIZED', 'EXPIRED_OPEN', 'COMPLETED'] as const)('retains empty %s history', async state => {
    const { id } = await setup();
    const round = (await detail(id)).rounds[0];
    if (state === 'COMPLETED') await db.fantasyContest.update({ where: { id }, data: { status: 'COMPLETED' } });
    else await db.fantasyRound.update({ where: { id: round.id }, data: { status: state === 'EXPIRED_OPEN' ? 'OPEN' : state, deadlineAt: new Date(Date.now() - 1000) } });
    const data = await detail(id); expect(data.management?.canDelete).toBe(false);
    await http('delete', `/contests/${id}`, owner, removal(data)).expect(409);
  });
  it('permits settings only in a pristine draft and rejects stale edits, publish and removal', async () => {
    const { id } = await setup(); const initial = await detail(id), expectedVersion = initial.management!.version;
    await http('patch', `/contests/${id}`, owner, { expectedVersion, reason: 'Correct setup before publishing', name: 'Updated Fantasy', budget: 110, squadSize: 3, freeTransfers: 1, transferPenalty: 6 }).expect(200);
    const updated = await detail(id); expect(updated.contest.name).toBe('Updated Fantasy'); expect(updated.contest.budget).toBe(110); expect(updated.rounds[0].squadSize).toBe(2);
    await http('patch', `/contests/${id}`, owner, { expectedVersion, reason: 'Attempt outdated change', budget: 120 }).expect(409);
    await service.contestAction(owner, id, { action: 'OPEN', expectedVersion }).then(() => { throw new Error('stale open succeeded'); }, error => expect(error.status).toBe(409));
    await http('delete', `/contests/${id}`, owner, removal(initial)).expect(409);
    await service.contestAction(owner, id, { action: 'OPEN', expectedVersion: updated.management!.version });
    await http('patch', `/contests/${id}`, owner, { expectedVersion: (await detail(id)).management!.version, reason: 'Attempt published change', budget: 130 }).expect(409);
  });
  it('serializes deletion against the first squad save without losing an acknowledged entry', async () => {
    for (let i = 0; i < 3; i++) {
      const { id } = await setup(); await service.contestAction(owner, id, { action: 'OPEN' });
      const data = await detail(id), assets = data.market.filter(asset => asset.available).slice(0, 2).map(asset => asset.id);
      const remove = () => service.deleteContest(owner, id, removal(data));
      const save = () => service.saveSquad(manager, id, { roundId: data.rounds[0].id, name: 'Concurrent squad', assetIds: assets, captainAssetId: assets[0], viceCaptainAssetId: assets[1], expectedRevision: 0 });
      const concurrent = i % 2 ? [save(), remove()] : [remove(), save()];
      const settled = await Promise.allSettled(concurrent), results = i % 2 ? settled.reverse() : settled;
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      const saved = results[1].status === 'fulfilled';
      expect(await db.fantasyEntry.count({ where: { contestId: id } })).toBe(saved ? 1 : 0);
      expect(await db.fantasyContest.count({ where: { id } })).toBe(saved ? 1 : 0);
      const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
      expect([404, 409]).toContain(rejected.reason.status);
    }
  });
  it('serializes delete against publish and settings without applying two conflicting intents', async () => {
    for (const action of ['publish', 'settings']) {
      const { id } = await setup(); const data = await detail(id);
      const results = await Promise.allSettled([
        action === 'publish' ? service.contestAction(owner, id, { action: 'OPEN', expectedVersion: data.management!.version }) : service.updateContest(owner, id, { budget: 120, expectedVersion: data.management!.version, reason: 'Correct the virtual budget' }),
        service.deleteContest(owner, id, removal(data)),
      ]);
      expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
      const rejected = results.find(result => result.status === 'rejected') as PromiseRejectedResult;
      expect([404, 409]).toContain(rejected.reason.status);
    }
  });
  it('checks the feature flag before all new operations', async () => {
    const { id } = await setup(); const data = await detail(id);
    try {
      process.env.FANTASY_ENABLED = 'false';
      await http('delete', `/contests/${id}`, owner, removal(data)).expect(404);
      await http('delete', `/contests/${id}/rounds/${data.rounds[0].id}`, owner, removal(data, data.rounds[0].name)).expect(404);
      await http('patch', `/contests/${id}`, owner, { expectedVersion: data.management!.version, reason: 'Flag off no mutation', budget: 150 }).expect(404);
      expect(await db.fantasyContest.count({ where: { id } })).toBe(1);
    } finally { process.env.FANTASY_ENABLED = 'true'; }
  });
});
