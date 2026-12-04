// Run after build:api and migrate deploy, against an explicitly disposable PG17 DB.
// This script seeds its own records and removes only those records. No live API is used.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

function assertDisposableEnvironment() {
  let url;
  try { url = new URL(process.env.DATABASE_URL ?? ''); } catch { /* fail below */ }
  if (process.env.NODE_ENV !== 'test' || process.env.FANTASY_ACCEPTANCE_ALLOW_WRITE !== '1' ||
    !url || !['postgres:', 'postgresql:'].includes(url.protocol) ||
    !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(url.pathname) ||
    (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')) {
    throw new Error('Requires NODE_ENV=test, FANTASY_ACCEPTANCE_ALLOW_WRITE=1 and an explicit loopback *_test PostgreSQL URL (public schema only).');
  }
  if (process.env.FANTASY_ENABLED !== 'true') throw new Error('Set FANTASY_ENABLED=true for fantasy acceptance.');
}
assertDisposableEnvironment();

const [{ PrismaService }, { AuthorizationService }, { FantasyService }, { ResultsService },
  { ResultCorrectionService }, { DisputesService }, { MatchRealtimeService }] = await Promise.all([
  import('../dist/database/prisma.service.js'), import('../dist/security/authorization.service.js'),
  import('../dist/fantasy/fantasy.service.js'), import('../dist/results/results.service.js'),
  import('../dist/results/result-correction.service.js'), import('../dist/disputes/disputes.service.js'),
  import('../dist/matches/match-realtime.service.js'),
]);
const db = new PrismaService();
const authorization = new AuthorizationService(db);
const fantasy = new FantasyService(db, authorization);
const realtime = new MatchRealtimeService();
const results = new ResultsService(db, authorization, realtime);
const corrections = new ResultCorrectionService(db, authorization, realtime);
const disputes = new DisputesService(db, realtime);
const run = randomUUID().replaceAll('-', '').slice(0, 10);
const owned = { users: [], leagues: [], tournaments: [] };
let passed = 0;

async function check(name, work) {
  await work();
  passed++;
  console.log(`PASS ${name}`);
}
async function rejectsStatus(work, statuses) {
  await assert.rejects(work, error => statuses.includes(error?.getStatus?.()),
    `Expected HTTP ${statuses.join('/')} from the service.`);
}
const data = response => {
  assert.equal(response.success, true);
  return response.data;
};
const future = () => new Date(Date.now() + 3_600_000).toISOString();
const past = () => new Date(Date.now() - 60_000);

async function user(label, member = true) {
  const row = await db.user.create({ data: { fullName: `${label} ${run}`,
    email: `fantasy-${run}-${owned.users.length}@example.invalid`,
    passwordHash: 'fantasy-acceptance-never-a-login-hash', status: 'ACTIVE', emailVerifiedAt: new Date(),
    phoneNumber: `FA-${run}-${owned.users.length}`,
  } });
  owned.users.push(row.id);
  if (member && owned.leagues[0]) await db.leagueMember.create({ data: {
    userId: row.id, leagueId: owned.leagues[0], type: 'PRIMARY',
  } });
  return row;
}
async function fixture(tournamentId, entries, sequence, home, away, roundNumber = 1) {
  return db.fixture.create({ data: { tournamentId, fixtureCode: `FA-${run}-${sequence}-${owned.tournaments.length}`,
    sequence, phase: 'STAGE', roundNumber, roundName: `Fantasy acceptance ${roundNumber}`,
    bracketPosition: sequence, matchday: roundNumber, publishedAt: new Date(),
    homeRegistrationId: entries[home].id, awayRegistrationId: entries[away].id,
    match: { create: { tournamentId } },
  }, include: { match: true } });
}
async function pendingResult(f, homeScore, awayScore, submitter, duoGames) {
  return db.resultSubmission.create({ data: { matchId: f.match.id,
    submittedByUserId: submitter, homeScore, awayScore, ...(duoGames ? { duoGames } : {}),
  } });
}
async function total(manager, contestId) {
  const board = data(await fantasy.leaderboard(manager, contestId));
  return board.rows.find(row => row.isMe)?.points ?? 0;
}
async function reconcile(tournamentId) { await fantasy.resultsChanged(tournamentId); }

async function formatAcceptance(admin, manager, leagueId, mode, gameCount = 2) {
  const size = mode === 'DUO' ? 2 : 3;
  const formatPlayers = [];
  for (let i = 0; i < size * 4; i++) formatPlayers.push(await user(`${mode} ${gameCount} player ${i}`));
  const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
    name: `${mode} ${gameCount} Fantasy ${run}`, code: `F${mode[0]}${gameCount}${run}`,
    mode, format: 'ROUND_ROBIN', competitionFormat: 'CUSTOM_MANUAL', status: 'ACTIVE',
    maxEntries: 4, teamSize: size, fixturesPublishedAt: new Date(),
    duoAggregateEnabled: mode === 'DUO', duoGamesPerFixture: gameCount,
  } });
  owned.tournaments.push(tournament.id);
  const entries = [];
  for (let i = 0; i < 4; i++) entries.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: formatPlayers[i * size].id, entryName: `${mode} ${i}`,
    status: 'APPROVED', members: { create: formatPlayers.slice(i * size, (i + 1) * size).map(player => ({
      tournamentId: tournament.id, userId: player.id,
    })) },
  } }));
  const first = await fixture(tournament.id, entries, 1, 0, 1);
  const second = await fixture(tournament.id, entries, 2, 2, 3);
  const contestId = data(await fantasy.createContest(admin.id, tournament.id, { squadSize: 2 })).contestId;
  const roundId = data(await fantasy.createRound(admin.id, contestId, { name: `${mode} round`,
    deadlineAt: future(), fixtureIds: [first.id, second.id], squadSize: 2 })).roundId;
  const progress = mode === 'DUO' ? { revision: 1, games: [{ homePlayerId: formatPlayers[0].id,
    awayPlayerId: formatPlayers[size].id, homeGoals: 1, awayGoals: 0, version: 1 }] } : null;
  if (progress) {
    await db.match.update({ where: { id: first.match.id }, data: { duoGameProgress: progress } });
    await rejectsStatus(() => fantasy.contestAction(admin.id, contestId, { action: 'OPEN' }), [400, 409]);
    assert.equal((await db.fantasyContest.findUniqueOrThrow({ where: { id: contestId } })).status, 'DRAFT');
    assert.equal(await db.fantasyValuation.count({ where: { roundId } }), 0);
    await db.$executeRawUnsafe('UPDATE matches SET "duoGameProgress" = NULL WHERE id = $1::uuid', first.match.id);
  }
  await fantasy.contestAction(admin.id, contestId, { action: 'OPEN' });
  const detail = data(await fantasy.detail(manager.id, contestId));
  const selected = [entries[0], entries[2]].map(entry => detail.market.find(asset => asset.registrationId === entry.id));
  await rejectsStatus(() => fantasy.saveSquad(formatPlayers[0].id, contestId, { roundId, name: 'Own partnership',
    assetIds: selected.map(asset => asset.id), captainAssetId: selected[0].id,
    viceCaptainAssetId: selected[1].id, expectedRevision: 0 }), [400, 403]);
  const saved = data(await fantasy.saveSquad(manager.id, contestId, { roundId, name: `${mode} acceptance`,
    assetIds: selected.map(asset => asset.id), captainAssetId: selected[0].id,
    viceCaptainAssetId: selected[1].id, expectedRevision: 0 })).squad;
  if (progress) {
    await db.match.update({ where: { id: first.match.id }, data: { duoGameProgress: progress } });
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId, { roundId, name: 'Insider change',
      assetIds: selected.map(asset => asset.id), captainAssetId: selected[0].id,
      viceCaptainAssetId: selected[1].id, expectedRevision: saved.revision }), [400, 409]);
    await db.$executeRawUnsafe('UPDATE matches SET "duoGameProgress" = NULL WHERE id = $1::uuid', first.match.id);
  }
  // Advancing the clock in this script means changing only our synthetic deadline.
  await db.fantasyRound.update({ where: { id: roundId }, data: { deadlineAt: past() } });
  await fantasy.roundAction(admin.id, contestId, roundId, { action: 'LOCK' });
  const games = (start, scoring) => {
    const pairings = gameCount === 4 ? [[0, 0], [0, 1], [1, 0], [1, 1]] : [[0, 0], [1, 1]];
    return pairings.map(([h, a]) => ({ homePlayerId: formatPlayers[start + h].id,
      awayPlayerId: formatPlayers[start + size + a].id,
      homeGoals: scoring ? h ? 2 : 3 : 0, awayGoals: scoring ? h ? 2 : 1 : 0,
    }));
  };
  const breakdown = mode === 'DUO' ? games(0, true) : undefined;
  const firstPending = await pendingResult(first,
    breakdown ? breakdown.reduce((sum, item) => sum + item.homeGoals, 0) : 2,
    breakdown ? breakdown.reduce((sum, item) => sum + item.awayGoals, 0) : 0,
    formatPlayers[0].id, breakdown);
  const secondPending = await pendingResult(second, mode === 'DUO' ? 0 : 1, mode === 'DUO' ? 0 : 1,
    formatPlayers[2 * size].id, mode === 'DUO' ? games(2 * size, false) : undefined);
  await results.confirmResult(admin.id, firstPending.id);
  await results.confirmResult(admin.id, secondPending.id);
  await reconcile(tournament.id);
  // Duo average contributions (14 + 8)/2 + aggregate win 5 = 16. Captain 32 + C draw 8 = 40.
  // Team aggregate 2-0 = 17. Captain 34 + C 1-1 = 7 => 41; roster does not multiply scores.
  assert.equal(await total(manager.id, contestId), mode === 'DUO' ? 40 : 41);
  if (mode === 'DUO' && gameCount === 2) {
    await fantasy.roundAction(admin.id, contestId, roundId, { action: 'FINALIZE' });
    await fantasy.contestAction(admin.id, contestId, { action: 'COMPLETE' });
    const raised = data(await disputes.createDispute(formatPlayers[0].id, first.match.id,
      { reason: 'Acceptance dispute after finalization' })).dispute;
    await reconcile(tournament.id);
    assert.equal((await db.fantasyRound.findUniqueOrThrow({ where: { id: roundId } })).status, 'LOCKED');
    assert.equal((await db.fantasyContest.findUniqueOrThrow({ where: { id: contestId } })).status, 'PAUSED');
    assert.equal(await total(manager.id, contestId), 16);
    await disputes.resolveDispute(admin.id, raised.id, { status: 'REJECTED', resolutionNote: 'Finalization acceptance review complete' });
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 40);
    await rejectsStatus(() => fantasy.contestAction(admin.id, contestId, { action: 'COMPLETE' }), [409]);
    await fantasy.roundAction(admin.id, contestId, roundId, { action: 'FINALIZE' });
    await fantasy.contestAction(admin.id, contestId, { action: 'COMPLETE' });
    assert.equal((await db.fantasyContest.findUniqueOrThrow({ where: { id: contestId } })).status, 'COMPLETED');
  }
}

async function httpAcceptance(manager, outsider, contestId, roundId, assets) {
  const [{ Test }, { JwtService }, { default: request }, { JwtAuthGuard }, { FantasyController },
    { configureHttpSecurity }] = await Promise.all([
    import('@nestjs/testing'), import('@nestjs/jwt'), import('supertest'),
    import('../dist/auth/guards/jwt-auth.guard.js'), import('../dist/fantasy/fantasy.controller.js'),
    import('../dist/security/http-security.js'),
  ]);
  process.env.JWT_ACCESS_SECRET = `fantasy-acceptance-access-${run}-not-a-production-secret`;
  const jwt = new JwtService();
  const guard = new JwtAuthGuard(jwt, db);
  const app = (await Test.createTestingModule({ controllers: [FantasyController], providers: [
    { provide: FantasyService, useValue: fantasy }, { provide: JwtAuthGuard, useValue: guard },
    { provide: JwtService, useValue: jwt }, { provide: PrismaService, useValue: db },
  ] }).compile()).createNestApplication();
  configureHttpSecurity(app);
  const token = id => jwt.sign({ sub: id, type: 'access', email: 'fantasy@example.invalid', role: 'USER' },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 300 });
  try {
    await app.init();
    const get = (path, id) => { const call = request(app.getHttpServer()).get(path);
      return id ? call.set('Authorization', `Bearer ${token(id)}`) : call; };
    assert.equal((await get('/api/fantasy/config')).status, 401);
    const config = await get('/api/fantasy/config', manager.id);
    assert.equal(config.status, 200);
    assert.equal(config.headers['cache-control'], 'no-store');
    assert.equal(config.body.data.enabled, true);
    assert.equal((await get(`/api/fantasy/contests/${contestId}`, outsider.id)).status, 404);
    assert.equal((await get('/api/fantasy/contests/not-a-uuid', manager.id)).status, 400);
    const invalid = await request(app.getHttpServer()).put(`/api/fantasy/contests/${contestId}/squad`)
      .set('Authorization', `Bearer ${token(manager.id)}`).send({ roundId, name: 'Invalid HTTP save',
        assetIds: [assets[0].id, assets[2].id], captainAssetId: assets[0].id,
        viceCaptainAssetId: assets[2].id, expectedRevision: 'invalid', managerUserId: outsider.id });
    assert.equal(invalid.status, 400);
    assert.equal(invalid.body.success, false);
    const suspended = await user('Suspended HTTP user');
    await db.user.update({ where: { id: suspended.id }, data: { status: 'SUSPENDED' } });
    assert.equal((await get('/api/fantasy/config', suspended.id)).status, 401);
  } finally { await app.close(); }
}

async function knockoutAndRosterAcceptance(admin, manager, leagueId) {
  const players = [await user('Finalist A'), await user('Finalist B')];
  const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
    name: `Fantasy final ${run}`, code: `FK${run}`, mode: 'SOLO', format: 'KNOCKOUT',
    competitionFormat: 'SINGLE_ELIMINATION', status: 'ACTIVE', maxEntries: 2,
    teamSize: 1, fixturesPublishedAt: new Date(),
  } });
  owned.tournaments.push(tournament.id);
  const entries = [];
  for (const player of players) entries.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: player.id, status: 'APPROVED', entryName: player.fullName,
    members: { create: { tournamentId: tournament.id, userId: player.id } },
  } }));
  const final = await fixture(tournament.id, entries, 1, 0, 1);
  await db.fixture.update({ where: { id: final.id }, data: { phase: 'PLAYOFF', awayRegistrationId: null } });
  const contestId = data(await fantasy.createContest(admin.id, tournament.id, {})).contestId;
  const roundId = data(await fantasy.createRound(admin.id, contestId, { name: 'Final fantasy round',
    deadlineAt: future(), fixtureIds: [final.id] })).roundId;
  await rejectsStatus(() => fantasy.contestAction(admin.id, contestId, { action: 'OPEN' }), [400]);
  await db.fixture.update({ where: { id: final.id }, data: { awayRegistrationId: entries[1].id } });
  await rejectsStatus(() => fantasy.contestAction(admin.id, contestId, { action: 'OPEN' }), [400]);
  assert.equal(await db.fantasyValuation.count({ where: { roundId } }), 0);
  await fantasy.updateRound(admin.id, contestId, roundId, { squadSize: 2 });
  await fantasy.contestAction(admin.id, contestId, { action: 'OPEN' });
  const detail = data(await fantasy.detail(manager.id, contestId));
  assert.equal(detail.rounds[0].squadSize, 2);
  const selected = entries.map(entry => detail.market.find(asset => asset.registrationId === entry.id));
  await fantasy.saveSquad(manager.id, contestId, { roundId, name: 'Finalist squad',
    assetIds: selected.map(asset => asset.id), captainAssetId: selected[0].id,
    viceCaptainAssetId: selected[1].id, expectedRevision: 0 });
  await db.fantasyRound.update({ where: { id: roundId }, data: { deadlineAt: past() } });
  await fantasy.roundAction(admin.id, contestId, roundId, { action: 'LOCK' });
  const pending = await pendingResult(final, 1, 0, players[0].id);
  await results.confirmResult(admin.id, pending.id);
  await reconcile(tournament.id);
  assert.equal(await total(manager.id, contestId), 30);
  const incoming = await user('Replacement finalist');
  const code = `FR${run}`.toUpperCase();
  await db.player.create({ data: { userId: incoming.id, playerCode: code } });
  const { TournamentPlayerReplacementService } = await import('../dist/tournaments/tournament-player-replacement.service.js');
  await new TournamentPlayerReplacementService(db, authorization).replace(admin.id, tournament.id, entries[0].id,
    { outgoingUserId: players[0].id, replacementPlayerCode: code, reason: 'Acceptance roster replacement' });
  await reconcile(tournament.id);
  assert.equal(await total(manager.id, contestId), 30);
  const apply = await db.matchResultStatEvent.findUniqueOrThrow({ where: {
    resultSubmissionId_type: { resultSubmissionId: pending.id, type: 'APPLY' },
  } });
  assert.deepEqual(apply.payload.home.userIds, [players[0].id]);
  const value = await db.fantasyValuation.findUniqueOrThrow({ where: { roundId_assetId: { roundId, assetId: selected[0].id } } });
  assert.deepEqual(value.memberIds, [players[0].id]);
  await corrections.correctResult(admin.id, final.match.id, { homeScore: 2, awayScore: 0, reason: 'Acceptance historical roster correction' });
  await reconcile(tournament.id);
  // Corrected home: 17 * 2, away: 2 = 36. Incoming player never inherits the old APPLY roster.
  assert.equal(await total(manager.id, contestId), 36);
}

async function seedBrowserFixture({ admin, manager, players, leagueId }) {
  const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
    name: `Browser Fantasy Cup ${run}`, code: `FB${run}${owned.tournaments.length}`, mode: 'SOLO', format: 'ROUND_ROBIN',
    competitionFormat: 'CUSTOM_MANUAL', status: 'ACTIVE', maxEntries: 6,
    teamSize: 1, fixturesPublishedAt: new Date(),
  } });
  owned.tournaments.push(tournament.id);
  const entries = [];
  for (let i = 0; i < players.length; i++) entries.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: players[i].id, entryName: `Browser player ${i + 1}`,
    status: 'APPROVED', members: { create: { tournamentId: tournament.id, userId: players[i].id } },
  } }));
  const fixtures = [];
  for (let i = 0; i < 6; i += 2) fixtures.push(await fixture(tournament.id, entries, i + 1, i, i + 1));
  const contestId = data(await fantasy.createContest(admin.id, tournament.id, { squadSize: 2 })).contestId;
  const roundId = data(await fantasy.createRound(admin.id, contestId, { name: 'Browser opening round',
    deadlineAt: future(), fixtureIds: fixtures.map(item => item.id), squadSize: 2 })).roundId;
  await fantasy.contestAction(admin.id, contestId, { action: 'OPEN' });
  return { db, fantasy, admin, manager, contestId, roundId };
}

async function legacyDependencyAcceptance(admin, manager, leagueId) {
  const [{ TournamentFixtureResetService }, { TournamentEntriesService }] = await Promise.all([
    import('../dist/tournaments/tournament-fixture-reset.service.js'),
    import('../dist/tournaments/tournament-entries.service.js'),
  ]);
  const reset = new TournamentFixtureResetService(db, authorization);
  const editor = new TournamentEntriesService(db, authorization);
  const players = [];
  for (let i = 0; i < 5; i++) players.push(await user(`Dependency player ${i}`));
  const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
    name: `Fantasy dependencies ${run}`, code: `FD${run}`, mode: 'SOLO', format: 'ROUND_ROBIN',
    competitionFormat: 'CUSTOM_MANUAL', status: 'REGISTRATION_CLOSED', maxEntries: 5, teamSize: 1,
  } });
  owned.tournaments.push(tournament.id);
  const entries = [];
  for (const player of players) entries.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: player.id, status: 'APPROVED', entryName: player.fullName,
    members: { create: { tournamentId: tournament.id, userId: player.id } },
  } }));
  const contestId = data(await fantasy.createContest(admin.id, tournament.id, { squadSize: 2 })).contestId;
  await check('legacy entry deletion removes unused draft Fantasy assets atomically', async () => {
    await editor.deleteEntry(admin.id, tournament.id, entries[4].id);
    assert.equal(await db.tournamentRegistration.count({ where: { id: entries[4].id } }), 0);
    assert.equal(await db.fantasyAsset.count({ where: { registrationId: entries[4].id } }), 0);
    assert.equal(await db.auditLog.count({ where: { targetId: contestId, action: 'FANTASY_DRAFT_ASSETS_REMOVED' } }), 1);
  });
  await check('cancelled unopened Fantasy assets do not block eligible legacy entry deletion', async () => {
    const cancelled = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
      name: `Cancelled draft dependencies ${run}`, code: `FC${run}`, mode: 'SOLO', format: 'ROUND_ROBIN',
      competitionFormat: 'CUSTOM_MANUAL', status: 'REGISTRATION_CLOSED', maxEntries: 2, teamSize: 1,
    } });
    owned.tournaments.push(cancelled.id);
    const entry = await db.tournamentRegistration.create({ data: { tournamentId: cancelled.id,
      registeredByUserId: players[4].id, status: 'APPROVED', entryName: 'Cancelled draft entry',
      members: { create: { tournamentId: cancelled.id, userId: players[4].id } },
    } });
    const id = data(await fantasy.createContest(admin.id, cancelled.id, { squadSize: 2 })).contestId;
    await fantasy.contestAction(admin.id, id, { action: 'CANCEL', reason: 'Acceptance cancellation before opening' });
    await editor.deleteEntry(admin.id, cancelled.id, entry.id);
    assert.equal(await db.tournamentRegistration.count({ where: { id: entry.id } }), 0);
    assert.equal(await db.fantasyAsset.count({ where: { contestId: id } }), 0);
    assert.equal(await db.fantasyContest.count({ where: { id } }), 1);
  });
  let first = await fixture(tournament.id, entries, 1, 0, 1);
  const roundId = data(await fantasy.createRound(admin.id, contestId, { name: 'Dependency draft round',
    deadlineAt: future(), fixtureIds: [first.id], squadSize: 2 })).roundId;
  await check('legacy full draw reset removes draft associations and keeps Fantasy rounds', async () => {
    assert.equal(data(await reset.previewFullDraw(admin.id, tournament.id)).allowed, true);
    await reset.resetFullDraw(admin.id, tournament.id, tournament.name);
    assert.equal(await db.fixture.count({ where: { tournamentId: tournament.id } }), 0);
    assert.equal(await db.fantasyRoundFixture.count({ where: { roundId } }), 0);
    assert.equal(await db.fantasyRound.count({ where: { id: roundId } }), 1);
    assert.equal(await db.fantasyAsset.count({ where: { contestId } }), 4);
  });
  first = await fixture(tournament.id, entries, 1, 0, 1);
  await fantasy.updateRound(admin.id, contestId, roundId, { fixtureIds: [first.id] });
  await db.tournament.update({ where: { id: tournament.id }, data: { status: 'ACTIVE' } });
  await fantasy.contestAction(admin.id, contestId, { action: 'OPEN' });
  const selected = data(await fantasy.detail(manager.id, contestId)).market.filter(asset => asset.available);
  await fantasy.saveSquad(manager.id, contestId, { roundId, name: 'Preserved dependency squad',
    assetIds: selected.map(asset => asset.id), captainAssetId: selected[0].id,
    viceCaptainAssetId: selected[1].id, expectedRevision: 0 });
  await db.tournament.update({ where: { id: tournament.id }, data: { status: 'REGISTRATION_CLOSED' } });
  await check('active Fantasy blocks legacy reset with an actionable preview even after flag-off', async () => {
    process.env.FANTASY_ENABLED = 'false';
    try {
      const preview = data(await reset.preview(admin.id, tournament.id));
      assert.equal(preview.allowed, false);
      assert.match(preview.blocker, /cancel.*fantasy/i);
      await rejectsStatus(() => reset.reset(admin.id, tournament.id, tournament.name), [409]);
      await rejectsStatus(() => reset.resetFullDraw(admin.id, tournament.id, tournament.name), [409]);
    } finally { process.env.FANTASY_ENABLED = 'true'; }
    assert.equal(await db.fixture.count({ where: { id: first.id } }), 1);
  });
  await fantasy.contestAction(admin.id, contestId, { action: 'CANCEL', reason: 'Acceptance cancellation before a fresh official draw' });
  const history = async () => ({
    valuations: await db.fantasyValuation.findMany({ where: { roundId }, orderBy: { id: 'asc' } }),
    squads: await db.fantasySquad.findMany({ where: { roundId }, orderBy: { id: 'asc' } }),
    entries: await db.fantasyEntry.findMany({ where: { contestId }, orderBy: { id: 'asc' } }),
    transfers: await db.fantasyTransfer.findMany({ where: { roundId }, orderBy: { id: 'asc' } }),
  });
  await check('cancelled Fantasy permits fixture reset while preserving valuations, squads and history', async () => {
    const before = await history();
    assert.equal(data(await reset.preview(admin.id, tournament.id)).allowed, true);
    await reset.reset(admin.id, tournament.id, tournament.name);
    assert.equal(await db.fixture.count({ where: { tournamentId: tournament.id } }), 0);
    assert.equal(await db.fantasyRoundFixture.count({ where: { roundId } }), 0);
    assert.deepEqual(await history(), before);
    assert.equal(await db.auditLog.count({ where: { targetId: contestId, action: 'FANTASY_FIXTURE_ASSOCIATIONS_REMOVED' } }), 2);
  });
  await check('archived Fantasy assets block hard entry deletion with a withdrawal instruction', async () => {
    await assert.rejects(() => editor.deleteEntry(admin.id, tournament.id, entries[0].id),
      error => error?.getStatus?.() === 409 && /withdraw this entry to preserve fantasy history/i.test(error.message));
    assert.equal(await db.tournamentRegistration.count({ where: { id: entries[0].id } }), 1);
    assert.equal(await db.fantasyAsset.count({ where: { registrationId: entries[0].id } }), 1);
  });
}

async function lifecycleDependencyAcceptance(context) {
  const { admin, manager, leagueId } = context;
  const [{ TournamentGroupEditorService }, { TournamentFixturePreviewService }, { TournamentsService }] = await Promise.all([
    import('../dist/tournaments/tournament-group-editor.service.js'),
    import('../dist/tournaments/tournament-fixture-preview.service.js'),
    import('../dist/tournaments/tournaments.service.js'),
  ]);
  const groups = new TournamentGroupEditorService(db, authorization);
  const previews = new TournamentFixturePreviewService(db, authorization);
  const tournaments = new TournamentsService(db, authorization);
  const seeded = await seedBrowserFixture(context);
  const contest = await db.fantasyContest.findUniqueOrThrow({ where: { id: seeded.contestId } });
  const tournamentId = contest.tournamentId;
  const registrations = await db.tournamentRegistration.findMany({ where: { tournamentId }, orderBy: { createdAt: 'asc' } });
  await db.tournament.update({ where: { id: tournamentId }, data: { competitionFormat: 'GROUP_STAGE_KNOCKOUT',
    groupMode: 'MULTIPLE_GROUPS', qualifiersPerGroup: 1, playoffQualifiersTotal: 2 } });
  const groupA = await db.tournamentGroup.create({ data: { tournamentId, name: 'Group A', position: 1 } });
  const groupB = await db.tournamentGroup.create({ data: { tournamentId, name: 'Group B', position: 2 } });
  for (let i = 0; i < registrations.length; i++) await db.tournamentRegistration.update({
    where: { id: registrations[i].id }, data: { groupId: i < 3 ? groupA.id : groupB.id },
  });
  const fixtures = await db.fixture.findMany({ where: { tournamentId }, orderBy: { sequence: 'asc' } });
  for (const f of fixtures) await db.fixture.update({ where: { id: f.id }, data: {
    groupId: registrations.slice(0, 3).some(entry => entry.id === f.homeRegistrationId) ? groupA.id : groupB.id,
  } });
  const inputFrom = state => ({ revision: state.revision, groups: state.groups.map(group => ({
    id: group.id, name: group.name, registrationIds: group.entries.map(entry => entry.id),
  })) });
  await check('group rename preserves active Fantasy fixture references', async () => {
    const state = data(await groups.getEditor(admin.id, tournamentId)).editor;
    const input = inputFrom(state);
    input.groups[0].name = 'Renamed group';
    const preview = data(await groups.preview(admin.id, tournamentId, input)).preview;
    await groups.apply(admin.id, tournamentId, { ...input, planHash: preview.planHash });
    assert.equal(await db.fantasyRoundFixture.count({ where: { roundId: seeded.roundId } }), fixtures.length);
    assert.equal(await db.fixture.count({ where: { tournamentId } }), fixtures.length);
  });
  const regroup = async () => {
    const input = inputFrom(data(await groups.getEditor(admin.id, tournamentId)).editor);
    [input.groups[0].registrationIds[0], input.groups[1].registrationIds[0]] =
      [input.groups[1].registrationIds[0], input.groups[0].registrationIds[0]];
    return input;
  };
  await check('group changes cannot remove active Fantasy fixtures even when its flag is off', async () => {
    const input = await regroup();
    process.env.FANTASY_ENABLED = 'false';
    try { await rejectsStatus(() => groups.preview(admin.id, tournamentId, input), [409]); }
    finally { process.env.FANTASY_ENABLED = 'true'; }
    assert.equal(await db.fantasyRoundFixture.count({ where: { roundId: seeded.roundId } }), fixtures.length);
  });
  await check('cancelled Fantasy allows reviewed regrouping and retains valuation history', async () => {
    await fantasy.contestAction(admin.id, seeded.contestId, { action: 'CANCEL', reason: 'Acceptance reviewed regrouping' });
    const before = await db.fantasyValuation.findMany({ where: { roundId: seeded.roundId }, orderBy: { id: 'asc' } });
    const input = await regroup();
    const preview = data(await groups.preview(admin.id, tournamentId, input)).preview;
    assert.ok(preview.impact.fixturesRemoved > 0);
    await groups.apply(admin.id, tournamentId, { ...input, planHash: preview.planHash });
    assert.deepEqual(await db.fantasyValuation.findMany({ where: { roundId: seeded.roundId }, orderBy: { id: 'asc' } }), before);
    assert.equal(await db.fantasyContest.count({ where: { id: seeded.contestId } }), 1);
  });
  await check('confirmed whole-tournament deletion removes its Fantasy subtree atomically', async () => {
    const tournament = await db.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
    await rejectsStatus(() => tournaments.deleteTournament(admin.id, tournamentId, { confirmName: 'wrong name' }), [400]);
    assert.equal(await db.fantasyContest.count({ where: { id: seeded.contestId } }), 1);
    await tournaments.deleteTournament(admin.id, tournamentId, { confirmName: tournament.name });
    assert.equal(await db.tournament.count({ where: { id: tournamentId } }), 0);
    assert.equal(await db.fantasyContest.count({ where: { id: seeded.contestId } }), 0);
    assert.equal(await db.auditLog.count({ where: { targetId: tournamentId, action: 'FANTASY_REMOVED_WITH_TOURNAMENT' } }), 1);
  });
  await check('single draft fixture deletion detaches a draft Fantasy round without deleting it', async () => {
    const tournament = await db.tournament.create({ data: { leagueId, createdByUserId: admin.id,
      name: `Preview dependencies ${run}`, code: `FP${run}`, mode: 'SOLO', format: 'ROUND_ROBIN',
      competitionFormat: 'CUSTOM_MANUAL', status: 'REGISTRATION_CLOSED', maxEntries: 2, teamSize: 1 } });
    owned.tournaments.push(tournament.id);
    const entries = [];
    for (const player of context.players.slice(0, 2)) entries.push(await db.tournamentRegistration.create({ data: {
      tournamentId: tournament.id, registeredByUserId: player.id, status: 'APPROVED', entryName: player.fullName,
      members: { create: { tournamentId: tournament.id, userId: player.id } } } }));
    const f = await fixture(tournament.id, entries, 1, 0, 1);
    await db.fixture.update({ where: { id: f.id }, data: { publishedAt: null } });
    const id = data(await fantasy.createContest(admin.id, tournament.id, { squadSize: 2 })).contestId;
    const roundId = data(await fantasy.createRound(admin.id, id, { name: 'Preview round', deadlineAt: future(),
      fixtureIds: [f.id], squadSize: 2 })).roundId;
    await previews.deleteFixture(admin.id, tournament.id, f.id);
    assert.equal(await db.fixture.count({ where: { id: f.id } }), 0);
    assert.equal(await db.fantasyRoundFixture.count({ where: { roundId } }), 0);
    assert.equal(await db.fantasyRound.count({ where: { id: roundId } }), 1);
  });
  await check('a manager promoted before lock is excluded without deleting their saved picks', async () => {
    const promoted = await seedBrowserFixture(context);
    const detail = data(await fantasy.detail(manager.id, promoted.contestId));
    const picks = detail.market.filter(asset => asset.selectable).slice(0, 2);
    const saved = data(await fantasy.saveSquad(manager.id, promoted.contestId, { roundId: promoted.roundId,
      name: 'Promoted manager', assetIds: picks.map(asset => asset.id), captainAssetId: picks[0].id,
      viceCaptainAssetId: picks[1].id, expectedRevision: 0 })).squad;
    const contest = await db.fantasyContest.findUniqueOrThrow({ where: { id: promoted.contestId } });
    await db.tournamentAdmin.create({ data: { tournamentId: contest.tournamentId, userId: manager.id, permissions: ['VERIFY_SCORES'] } });
    await db.fantasyRound.update({ where: { id: promoted.roundId }, data: { deadlineAt: past() } });
    await fantasy.roundAction(admin.id, promoted.contestId, promoted.roundId, { action: 'LOCK' });
    const stored = await db.fantasySquad.findUniqueOrThrow({ where: { id: saved.id } });
    assert.equal(stored.lockedAt, null);
    assert.equal(stored.points, 0);
    assert.equal(stored.picks.length, 2);
    assert.equal(data(await fantasy.leaderboard(manager.id, promoted.contestId)).rows.length, 0);
    assert.equal(await db.auditLog.count({ where: { targetId: promoted.contestId, action: 'FANTASY_MANAGERS_EXCLUDED' } }), 1);
  });
}

async function main() {
  await db.$connect();
  const version = await db.$queryRawUnsafe('SHOW server_version_num');
  const versionNumber = Number(version[0]?.server_version_num);
  assert.ok(versionNumber >= 170000 && versionNumber < 180000, 'Acceptance requires PostgreSQL 17.');
  const admin = await user('Fantasy owner', false);
  const league = await db.league.create({ data: { creatorUserId: admin.id,
    name: `Fantasy acceptance ${run}`, code: `FA${run}`, maxMembers: 100,
  } });
  owned.leagues.push(league.id);
  await db.leagueMember.create({ data: { userId: admin.id, leagueId: league.id, type: 'PRIMARY' } });
  await db.leagueAdmin.create({ data: { userId: admin.id, leagueId: league.id, role: 'OWNER' } });
  const manager = await user('Fantasy manager');
  const competitor = await user('Fantasy competitor');
  const outsider = await user('Fantasy outsider', false);
  const limited = await user('Fixture only administrator');
  const players = [competitor];
  for (let i = 1; i < 6; i++) players.push(await user(`Competitor ${i}`));
  const tournament = await db.tournament.create({ data: { leagueId: league.id, createdByUserId: admin.id,
    name: `Fantasy Cup ${run}`, code: `FT${run}`, mode: 'SOLO', format: 'ROUND_ROBIN',
    competitionFormat: 'CUSTOM_MANUAL', status: 'REGISTRATION_CLOSED', maxEntries: 6, teamSize: 1,
    fixturesPublishedAt: new Date(),
  } });
  owned.tournaments.push(tournament.id);
  await db.tournamentAdmin.create({ data: { userId: limited.id, tournamentId: tournament.id,
    permissions: ['MANAGE_FIXTURES'],
  } });
  const entries = [];
  for (let i = 0; i < players.length; i++) entries.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: players[i].id, entryName: `Entry ${i}`,
    status: 'APPROVED', members: { create: { tournamentId: tournament.id, userId: players[i].id } },
  } }));
  const fixtures = [];
  for (const [h, a] of [[0, 1], [2, 3], [4, 5], [0, 2]]) fixtures.push(await fixture(tournament.id, entries, fixtures.length + 1, h, a));
  let contestId, roundId, assets, squad;
  await check('settings permission rejects fixture-only and cross-league users', async () => {
    await rejectsStatus(() => fantasy.createContest(limited.id, tournament.id, {}), [403]);
    await rejectsStatus(() => fantasy.createContest(outsider.id, tournament.id, {}), [403]);
    assert.equal(await db.fantasyContest.count({ where: { tournamentId: tournament.id } }), 0);
  });
  await check('contest and round open with a feasible frozen market', async () => {
    contestId = data(await fantasy.createContest(admin.id, tournament.id, { squadSize: 2 })).contestId;
    roundId = data(await fantasy.createRound(admin.id, contestId, { name: 'Opening round', deadlineAt: future(),
      fixtureIds: fixtures.map(item => item.id), squadSize: 2,
    })).roundId;
    await rejectsStatus(() => fantasy.contestAction(admin.id, contestId, { action: 'OPEN' }), [409]);
    assert.equal((await db.fantasyContest.findUniqueOrThrow({ where: { id: contestId } })).status, 'DRAFT');
    await db.tournament.update({ where: { id: tournament.id }, data: { status: 'ACTIVE' } });
    await fantasy.contestAction(admin.id, contestId, { action: 'OPEN' });
    const detail = data(await fantasy.detail(manager.id, contestId));
    assets = entries.map(entry => detail.market.find(asset => asset.registrationId === entry.id));
    assert.ok(assets.every(Boolean));
    assert.ok(assets.every(asset => asset.provisional));
    assert.ok(assets[0].price + assets[2].price <= 100);
  });
  const selection = (revision = 0, name = 'Acceptance squad') => ({ roundId, name,
    assetIds: [assets[0].id, assets[2].id], captainAssetId: assets[0].id,
    viceCaptainAssetId: assets[2].id, expectedRevision: revision,
  });
  await check('member privacy, outsider access and competitor self-selection', async () => {
    await rejectsStatus(() => fantasy.detail(outsider.id, contestId), [403, 404]);
    await rejectsStatus(() => fantasy.saveSquad(competitor.id, contestId, selection()), [400, 403]);
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId,
      { ...selection(), viceCaptainAssetId: assets[0].id }), [400]);
    const detail = JSON.stringify(data(await fantasy.detail(manager.id, contestId)));
    assert.ok(!detail.includes('@example.invalid'));
    assert.ok(!detail.includes('never-a-login-hash'));
    assert.ok(!detail.includes(`FA-${run}`));
    assert.equal(await db.fantasyEntry.count({ where: { contestId, managerUserId: competitor.id } }), 0);
    const official = await user('Scoped match official');
    for (const [scopeType, scopeId] of [['TOURNAMENT', tournament.id], ['LEAGUE', league.id]]) {
      const assignment = await db.roleAssignment.create({ data: { userId: official.id,
        role: 'MATCH_OFFICIAL', scopeType, scopeId, assignedByUserId: admin.id } });
      assert.equal(await authorization.canVerifyResult(official.id, fixtures[0].match.id), true);
      await rejectsStatus(() => fantasy.saveSquad(official.id, contestId, selection()), [403]);
      await db.roleAssignment.delete({ where: { id: assignment.id } });
    }
  });
  await check('concurrent first saves create one entry and reject the stale revision', async () => {
    const outcomes = await Promise.allSettled([
      fantasy.saveSquad(manager.id, contestId, selection(0, 'Racing squad A')),
      fantasy.saveSquad(manager.id, contestId, selection(0, 'Racing squad B')),
    ]);
    assert.equal(outcomes.filter(item => item.status === 'fulfilled').length, 1);
    const failed = outcomes.find(item => item.status === 'rejected');
    assert.equal(failed.reason.getStatus(), 409);
    assert.equal(await db.fantasyEntry.count({ where: { contestId, managerUserId: manager.id } }), 1);
    squad = data(outcomes.find(item => item.status === 'fulfilled').value).squad;
    assert.equal(squad.revision, 1);
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId, selection(0)), [409]);
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId,
      { ...selection(), expectedRevision: undefined }), [400, 409]);
  });
  await check('captain-only edits use no transfers and cannot edit another manager', async () => {
    squad = data(await fantasy.saveSquad(manager.id, contestId, selection(squad.revision))).squad;
    assert.equal(squad.transfersUsed, 0);
    assert.equal(squad.transferPenalty, 0);
    const other = data(await fantasy.detail(competitor.id, contestId));
    assert.equal(other.myEntry, null);
    const board = JSON.stringify(data(await fantasy.leaderboard(manager.id, contestId)));
    assert.ok(!board.includes('captainAssetId') && !board.includes('assetIds'));
  });
  await check('lock/save race admits only writes committed before the lock', async () => {
    await db.fantasyRound.update({ where: { id: roundId }, data: { deadlineAt: past() } });
    const outcomes = await Promise.allSettled([
      fantasy.saveSquad(manager.id, contestId, selection(squad.revision, 'Before lock')),
      fantasy.roundAction(admin.id, contestId, roundId, { action: 'LOCK' }),
    ]);
    assert.equal(outcomes[1].status, 'fulfilled');
    if (outcomes[0].status === 'rejected') assert.ok([400, 409].includes(outcomes[0].reason.getStatus()));
    const locked = await db.fantasySquad.findUniqueOrThrow({ where: { id: squad.id } });
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId, selection(locked.revision)), [400, 409]);
    assert.equal((await db.fantasySquad.findUniqueOrThrow({ where: { id: squad.id } })).revision, locked.revision);
  });
  const first = await pendingResult(fixtures[0], 3, 0, competitor.id);
  await check('official transaction rollback leaves pending result and fantasy untouched', async () => {
    const original = db.$transactionWithRetry.bind(db);
    db.$transactionWithRetry = (work, options) => original(async tx => {
      await work(tx);
      throw new Error('Injected acceptance transaction rollback');
    }, options);
    try { await assert.rejects(() => results.confirmResult(admin.id, first.id), /Injected acceptance/); }
    finally { db.$transactionWithRetry = original; }
    assert.equal((await db.resultSubmission.findUniqueOrThrow({ where: { id: first.id } })).status, 'PENDING_VERIFICATION');
    assert.equal((await db.match.findUniqueOrThrow({ where: { id: fixtures[0].match.id } })).confirmedResultSubmissionId, null);
    assert.equal(await db.matchResultStatEvent.count({ where: { resultSubmissionId: first.id } }), 0);
    assert.equal(await total(manager.id, contestId), 0);
  });
  await check('only confirmed results score, with scheduled-opportunity normalization', async () => {
    assert.equal(await total(manager.id, contestId), 0);
    await results.confirmResult(admin.id, first.id);
    const second = await pendingResult(fixtures[1], 0, 0, players[2].id);
    await results.confirmResult(admin.id, second.id);
    await reconcile(tournament.id);
    // A: 3-0 = 23 / two opportunities * captain 2 = 23. C: 0-0 = 8 / two = 4.
    assert.equal(await total(manager.id, contestId), 27);
    const notices = await db.notification.findMany({ where: { userId: manager.id, entityType: 'FantasyRound', entityId: roundId },
      select: { href: true } });
    assert.ok(notices.length > 0, 'Scoring should notify the manager.');
    assert.ok(notices.every(notice => notice.href === `/fantasy/${contestId}`), 'Scoring notifications must link to the actual contest route.');
    const before = await db.fantasyRound.findUniqueOrThrow({ where: { id: roundId } });
    await Promise.all([reconcile(tournament.id), reconcile(tournament.id)]);
    assert.equal(await total(manager.id, contestId), 27);
    assert.equal((await db.fantasyRound.findUniqueOrThrow({ where: { id: roundId } })).revision, before.revision);
  });
  await check('correction replaces old points; reversal transfers captain to the vice', async () => {
    await corrections.correctResult(admin.id, fixtures[0].match.id, { homeScore: 1, awayScore: 1, reason: 'Acceptance verified correction' });
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 11);
    const corrected = await db.match.findUniqueOrThrow({ where: { id: fixtures[0].match.id } });
    assert.notEqual(corrected.confirmedResultSubmissionId, first.id);
    await corrections.reverseResult(admin.id, fixtures[0].match.id, { reason: 'Acceptance verified reversal' });
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 8);
    const replacement = await pendingResult(fixtures[0], 3, 0, competitor.id);
    await results.confirmResult(admin.id, replacement.id);
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 27);
  });
  await check('open disputes remove points and closing all disputes restores them', async () => {
    const raised = data(await disputes.createDispute(competitor.id, fixtures[0].match.id,
      { reason: 'Acceptance evidence needs review' })).dispute;
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 8);
    const other = data(await disputes.createDispute(players[1].id, fixtures[0].match.id,
      { reason: 'Acceptance second independent review' })).dispute;
    await disputes.resolveDispute(admin.id, raised.id, { status: 'REJECTED', resolutionNote: 'Verified result remains valid' });
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 8);
    await disputes.resolveDispute(admin.id, other.id, { status: 'RESOLVED', resolutionNote: 'Both reviews are complete' });
    await reconcile(tournament.id);
    assert.equal(await total(manager.id, contestId), 27);
  });
  await check('new rounds reject elapsed deadlines and enforce deadline inside save', async () => {
    for (const f of fixtures.slice(2)) {
      const pending = await pendingResult(f, 0, 0, players[f.homeRegistrationId === entries[4].id ? 4 : 0].id);
      await results.confirmResult(admin.id, pending.id);
    }
    await reconcile(tournament.id);
    await fantasy.roundAction(admin.id, contestId, roundId, { action: 'FINALIZE' });
    const next = await fixture(tournament.id, entries, 20, 0, 1, 2);
    await rejectsStatus(() => fantasy.createRound(admin.id, contestId, { name: 'Expired round',
      deadlineAt: past().toISOString(), fixtureIds: [next.id], squadSize: 2 }), [400, 409]);
    const nextId = data(await fantasy.createRound(admin.id, contestId, { name: 'Deadline round',
      deadlineAt: future(), fixtureIds: [next.id], squadSize: 2 })).roundId;
    await fantasy.roundAction(admin.id, contestId, nextId, { action: 'OPEN' });
    const transferred = data(await fantasy.saveSquad(manager.id, contestId, {
      ...selection(), roundId: nextId, assetIds: [assets[0].id, assets[1].id],
      captainAssetId: assets[0].id, viceCaptainAssetId: assets[1].id,
    })).squad;
    assert.equal(transferred.transfersUsed, 0, 'Replacing eliminated C with B should be free.');
    assert.equal(transferred.transferPenalty, 0);
    await rejectsStatus(() => fantasy.saveSquad(players[5].id, contestId, {
      ...selection(), roundId: nextId, assetIds: [assets[0].id, assets[1].id],
      captainAssetId: assets[0].id, viceCaptainAssetId: assets[1].id,
    }), [409]);
    await db.fantasyRound.update({ where: { id: nextId }, data: { deadlineAt: past() } });
    await rejectsStatus(() => fantasy.saveSquad(manager.id, contestId, {
      ...selection(), roundId: nextId, assetIds: [assets[0].id, assets[1].id],
      captainAssetId: assets[0].id, viceCaptainAssetId: assets[1].id, expectedRevision: transferred.revision,
    }), [400, 409]);
    assert.equal(await db.fantasySquad.count({ where: { roundId: nextId } }), 1);
    assert.equal((await db.fantasySquad.findUniqueOrThrow({ where: { id: transferred.id } })).revision, transferred.revision);
  });
  await check('feature switch disables contest operations without changing official results', async () => {
    const official = await db.match.findUniqueOrThrow({ where: { id: fixtures[0].match.id } });
    process.env.FANTASY_ENABLED = 'false';
    try {
      assert.equal(data(await fantasy.config(manager.id)).enabled, false);
      await rejectsStatus(() => fantasy.detail(manager.id, contestId), [404, 403, 503]);
    } finally { process.env.FANTASY_ENABLED = 'true'; }
    assert.equal((await db.match.findUniqueOrThrow({ where: { id: official.id } })).confirmedResultSubmissionId, official.confirmedResultSubmissionId);
  });
  await check('verified two-game DUO contributions average and aggregate outcome scores once',
    () => formatAcceptance(admin, manager, league.id, 'DUO', 2));
  await check('verified four-game DUO has the same normalized opportunity as two-game DUO',
    () => formatAcceptance(admin, manager, league.id, 'DUO', 4));
  await check('TEAM scores verified aggregate once without multiplying by roster size',
    () => formatAcceptance(admin, manager, league.id, 'TEAM'));
  await check('knockout feasibility blocks unresolved or oversized squads and retains historical rosters',
    () => knockoutAndRosterAcceptance(admin, manager, league.id));
  await check('authenticated HTTP enforces active accounts, UUIDs, DTOs and private responses',
    () => httpAcceptance(manager, outsider, contestId, roundId, assets));
  await legacyDependencyAcceptance(admin, manager, league.id);
  await lifecycleDependencyAcceptance({ admin, manager, players, leagueId: league.id });
  return { admin, manager, players, leagueId: league.id };
}

let failure;
try {
  const context = await main();
  if (process.env.FANTASY_BROWSER_FIXTURE === '1') {
    console.log(`All ${passed} acceptance checks passed. Preparing a fresh open browser contest.`);
    const { serveFantasyBrowserFixture } = await import('./fantasy-browser-server.mjs');
    await serveFantasyBrowserFixture(await seedBrowserFixture(context));
  }
}
catch (error) { failure = error; }
finally {
  try {
    // Delete only IDs created by this invocation, in FK-safe order.
    await db.fantasyContest.deleteMany({ where: { tournamentId: { in: owned.tournaments } } });
    await db.tournament.deleteMany({ where: { id: { in: owned.tournaments } } });
    await db.league.deleteMany({ where: { id: { in: owned.leagues } } });
    await db.auditLog.deleteMany({ where: { actorUserId: { in: owned.users } } });
    await db.user.deleteMany({ where: { id: { in: owned.users } } });
  } catch (error) { failure ??= error; }
  await db.$disconnect();
}
if (failure) {
  // Never print environment variables, connection strings, private rows or credentials.
  console.error(`FAIL after ${passed} checks: ${failure.name}: ${failure.message}`);
  if (failure instanceof assert.AssertionError) console.error(`Expected: ${JSON.stringify(failure.expected)}; actual: ${JSON.stringify(failure.actual)}`);
  process.exitCode = 1;
} else console.log(`ARENA FANTASY acceptance passed: ${passed} checks on disposable PostgreSQL 17; seeded records removed.`);
