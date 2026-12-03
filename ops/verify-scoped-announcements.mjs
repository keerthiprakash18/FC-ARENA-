import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import path from 'node:path';

const url = new URL(process.env.DATABASE_URL ?? 'invalid:');
assert(process.env.NODE_ENV === 'test' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) && url.pathname.endsWith('_test'), 'Only a loopback disposable *_test database is allowed');
assert(process.env.PUSH_ENABLED !== 'true', 'Real push delivery must be disabled');
await import('reflect-metadata');
const dist = path.resolve('apps/api/dist');
const {PrismaService} = await import(pathToFileURL(path.join(dist, 'database/prisma.service.js')));
const {AuthorizationService} = await import(pathToFileURL(path.join(dist, 'security/authorization.service.js')));
const {AnnouncementAudienceService} = await import(pathToFileURL(path.join(dist, 'notifications/announcement-audience.service.js')));
const {AnnouncementsSupportService} = await import(pathToFileURL(path.join(dist, 'announcements-support/announcements-support.service.js')));
const db = new PrismaService(); await db.$connect();
const authorization = new AuthorizationService(db), audience = new AnnouncementAudienceService(db, authorization), service = new AnnouncementsSupportService(db, audience);
const ids = Object.fromEntries(['manager', 'admin', 'duo1', 'duo2', 'duo3', 'optout', 'solo', 'team1', 'team2', 'team3', 'pending1', 'pending2', 'nonparticipant', 'outsider', 'super'].map(key => [key, randomUUID()]));
const leagueA = randomUUID(), leagueB = randomUUID(), tournaments = {SOLO: randomUUID(), DUO: randomUUID(), TEAM: randomUUID()};
const evidence = {status: 'RUNNING', disposable: true, checks: []};
async function check(name, fn) { await fn(); evidence.checks.push(name); console.log('PASS ' + name); }
try {
  assert.equal(await db.user.count(), 0, 'Rehearsal requires a fresh empty disposable database');
  for (const [key, id] of Object.entries(ids)) await db.user.create({data: {
    id, email: `${key}@announcement-test.invalid`, fullName: `Test ${key}`, passwordHash: 'disposable-not-a-login-hash',
    role: key === 'super' ? 'SUPER_ADMIN' : 'USER', notificationPreferences: key === 'optout' ? {announcements: false} : {},
  }});
  await db.league.createMany({data: [
    {id: leagueA, name: 'Announcement test A', code: 'ANNOUNCE-TEST-A', creatorUserId: ids.manager},
    {id: leagueB, name: 'Announcement test B', code: 'ANNOUNCE-TEST-B', creatorUserId: ids.outsider},
  ]});
  await db.leagueAdmin.createMany({data: [{leagueId: leagueA, userId: ids.manager, role: 'OWNER'}, {leagueId: leagueB, userId: ids.outsider, role: 'OWNER'}]});
  await db.leagueMember.createMany({data: Object.entries(ids).filter(([key]) => key !== 'super').map(([key, userId]) => ({leagueId: key === 'outsider' ? leagueB : leagueA, userId, type: 'PRIMARY'}))});
  for (const [mode, id] of Object.entries(tournaments)) {
    await db.tournament.create({data: {id, leagueId: leagueA, createdByUserId: ids.manager, name: `Test ${mode} Cup`, code: `ANN-${mode}`, mode, format: 'ROUND_ROBIN', teamSize: mode === 'SOLO' ? 1 : mode === 'DUO' ? 2 : 3, maxEntries: 32}});
    await db.tournamentAdmin.create({data: {tournamentId: id, userId: ids.admin, role: 'ADMIN', permissions: ['MANAGE_SETTINGS']}});
  }
  async function entry(mode, members, status = 'APPROVED') {
    await db.tournamentRegistration.create({data: {tournamentId: tournaments[mode], registeredByUserId: ids[members[0]], status,
      members: {create: members.map(key => ({tournamentId: tournaments[mode], userId: ids[key]}))},
    }});
  }
  await entry('SOLO', ['solo']); await entry('DUO', ['duo1', 'duo2']); await entry('DUO', ['duo3', 'optout']);
  await entry('DUO', ['pending1', 'pending2'], 'PENDING'); await entry('TEAM', ['team1', 'team2', 'team3']);
  const posts = {};
  await check('SOLO/DUO/TEAM notifications include approved players and admins exactly once', async () => {
    for (const mode of ['SOLO', 'DUO', 'TEAM']) {
      const requestId = randomUUID();
      const response = await service.createAnnouncement(ids.admin, {requestId, scope: 'TOURNAMENT', tournamentId: tournaments[mode], title: `${mode} schedule update`, body: 'Please check the revised kickoff time before your next match.'});
      posts[mode] = response.data.announcement;
      const expected = ['manager', 'admin', 'super', ...(mode === 'SOLO' ? ['solo'] : mode === 'DUO' ? ['duo1', 'duo2', 'duo3'] : ['team1', 'team2', 'team3'])].map(key => ids[key]).sort();
      const rows = await db.notification.findMany({where: {entityType: 'Announcement', entityId: requestId}});
      assert.deepEqual(rows.map(row => row.userId).sort(), expected);
      assert.equal(response.data.notifiedCount, expected.length); assert.equal(response.data.announcement.status, 'PUBLISHED_SCOPED');
      assert(rows.every(row => row.type === 'ANNOUNCEMENT_PUBLISHED' && row.href === `/announcements?announcementId=${requestId}`));
    }
  });
  await check('cross-league and player publishing attempts create no post or alerts', async () => {
    for (const key of ['outsider', 'duo1']) {
      const requestId = randomUUID();
      await assert.rejects(service.createAnnouncement(ids[key], {requestId, scope: 'TOURNAMENT', tournamentId: tournaments.DUO, title: 'Unauthorized', body: 'This request must never be published.'}));
      assert.equal(await db.announcement.count({where: {id: requestId}}), 0);
      assert.equal(await db.notification.count({where: {entityId: requestId}}), 0);
    }
  });
  await check('scoped feed and direct links exclude other leagues, pending entries and nonparticipants', async () => {
    for (const key of ['outsider', 'pending1', 'nonparticipant']) assert.equal((await service.listAnnouncements(ids[key], {announcementId: posts.DUO.id})).data.announcements.length, 0);
    assert.equal((await service.listAnnouncements(ids.duo1, {announcementId: posts.DUO.id})).data.announcements.length, 1);
    const context = await service.listAnnouncements(ids.admin);
    assert.equal(context.data.publishTargets.filter(item => item.scope === 'TOURNAMENT').length, 3);
    assert.equal((await service.listAnnouncements(ids.duo1)).data.canPublish, false);
  });
  await check('retries and concurrent duplicate requests do not republish or notify twice', async () => {
    const dto = {requestId: randomUUID(), scope: 'TOURNAMENT', tournamentId: tournaments.DUO, title: 'Retry-safe notice', body: 'This notice must create only one notification for each recipient.'};
    const responses = await Promise.all([service.createAnnouncement(ids.admin, dto), service.createAnnouncement(ids.admin, dto)]);
    assert.equal(responses.filter(value => value.data.replayed).length, 1);
    assert.equal(await db.announcement.count({where: {id: dto.requestId}}), 1);
    assert.equal(await db.notification.count({where: {entityId: dto.requestId}}), responses[0].data.notifiedCount);
    await assert.rejects(service.createAnnouncement(ids.admin, {...dto, body: 'A different message cannot reuse the same request id.'}));
  });
  await check('league posts reach league members without notifying unrelated leagues', async () => {
    const response = await service.createAnnouncement(ids.manager, {scope: 'LEAGUE', leagueId: leagueA, title: 'League notice', body: 'A clear official update for every member of this league.'});
    const rows = await db.notification.findMany({where: {entityId: response.data.announcement.id}});
    assert(!rows.some(row => row.userId === ids.outsider || row.userId === ids.optout));
    assert(rows.some(row => row.userId === ids.nonparticipant));
    assert.equal(new Set(rows.map(row => row.userId)).size, rows.length);
  });
  await check('a delivery failure rolls back the post, inbox rows and audit entry atomically', async () => {
    const requestId = randomUUID();
    await db.$executeRawUnsafe(`ALTER TABLE notifications ADD CONSTRAINT announcement_rehearsal_failure CHECK (message NOT LIKE '%FAIL_REHEARSAL_ONLY%')`);
    try {
      await assert.rejects(service.createAnnouncement(ids.admin, {requestId, scope: 'TOURNAMENT', tournamentId: tournaments.DUO, title: 'Rollback proof', body: 'FAIL_REHEARSAL_ONLY forces a disposable transaction failure.'}));
      assert.equal(await db.announcement.count({where: {id: requestId}}), 0); assert.equal(await db.notification.count({where: {entityId: requestId}}), 0);
      assert.equal(await db.auditLog.count({where: {targetId: requestId}}), 0);
    } finally { await db.$executeRawUnsafe('ALTER TABLE notifications DROP CONSTRAINT announcement_rehearsal_failure'); }
  });
  await check('phone delivery rechecks opt-outs and revoked tournament membership', async () => {
    assert.equal(await audience.canDeliver(ids.duo1, posts.DUO.id), true);
    assert.equal(await audience.canDeliver(ids.optout, posts.DUO.id), false);
    await db.tournamentRegistrationMember.deleteMany({where: {tournamentId: tournaments.DUO, userId: ids.duo1}});
    assert.equal(await audience.canDeliver(ids.duo1, posts.DUO.id), false);
  });
  await check('public/scoped status constraint protects legacy readers during rollback', async () => {
    await assert.rejects(db.announcement.update({where: {id: posts.DUO.id}, data: {status: 'PUBLISHED'}}));
    const publicPost = await service.createAnnouncement(ids.super, {scope: 'GLOBAL', title: 'Community update', body: 'A public community announcement from a super administrator.'});
    assert.equal(publicPost.data.announcement.status, 'PUBLISHED');
    const legacyRows = await db.announcement.findMany({where: {status: 'PUBLISHED'}});
    assert(legacyRows.every(row => row.leagueId === null && row.tournamentId === null));
    assert.equal(legacyRows.length, 1);
  });
  evidence.status = 'PASS'; evidence.verifiedAtUtc = new Date().toISOString();
  if (process.env.ANNOUNCEMENT_EVIDENCE_OUTPUT) await writeFile(process.env.ANNOUNCEMENT_EVIDENCE_OUTPUT, JSON.stringify({...evidence, ids, leagueA, leagueB, tournaments, posts: Object.fromEntries(Object.entries(posts).map(([key, value]) => [key, value.id]))}, null, 2));
  console.log(JSON.stringify(evidence));
} finally { await db.$disconnect(); }
