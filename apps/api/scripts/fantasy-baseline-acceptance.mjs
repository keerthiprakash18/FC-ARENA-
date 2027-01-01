// Verify current organizer services against the pre-Fantasy schema on owned PG17.
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

let url;
try { url = new URL(process.env.FANTASY_BASELINE_DATABASE_URL ?? ''); } catch { /* fail below */ }
if (process.env.NODE_ENV !== 'test' || process.env.FANTASY_ENABLED !== 'false' ||
  process.env.FANTASY_ACCEPTANCE_ALLOW_WRITE !== '1' || !url ||
  !['postgres:', 'postgresql:'].includes(url.protocol) ||
  !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
  !/^\/[a-zA-Z0-9_]+_baseline_test$/.test(url.pathname) ||
  (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')) {
  throw new Error('Requires the explicit loopback *_baseline_test PG17 URL, NODE_ENV=test, FANTASY_ENABLED=false and FANTASY_ACCEPTANCE_ALLOW_WRITE=1.');
}
process.env.DATABASE_URL = url.href;
if (process.env.FANTASY_BASELINE_PREPARE === '1') {
  // CI creates a second empty database, never resets or reuses an existing one.
  const [{ Client }, { cp, mkdir, readdir, rm, writeFile }, { resolve, sep }, { spawn }] = await Promise.all([
    import('pg'), import('node:fs/promises'), import('node:path'), import('node:child_process'),
  ]);
  const databaseName = url.pathname.slice(1);
  const adminUrl = new URL(url); adminUrl.pathname = '/postgres';
  const client = new Client({ connectionString: adminUrl.href });
  try {
    await client.connect();
    const version = Number((await client.query('SHOW server_version_num')).rows[0]?.server_version_num);
    assert.ok(version >= 170000 && version < 180000, 'Baseline preparation requires PostgreSQL 17.');
    await client.query(`CREATE DATABASE "${databaseName}"`);
  } finally { await client.end(); }
  const cacheRoot = resolve('.cache');
  const configDirectory = resolve(cacheRoot, `fantasy-baseline-${randomUUID()}`);
  if (!configDirectory.startsWith(cacheRoot + sep)) throw new Error('Baseline configuration must remain inside the local cache.');
  await mkdir(resolve(configDirectory, 'migrations'), { recursive: true });
  try {
    const source = resolve('apps/api/prisma/migrations');
    const migrations = (await readdir(source, { withFileTypes: true }))
      .filter(item => item.isDirectory() && item.name < '20261203190000_arena_fantasy');
    assert.equal(migrations.length, 53, 'Baseline fixture must contain exactly the reviewed 53 pre-Fantasy migrations.');
    for (const migration of migrations) await cp(resolve(source, migration.name), resolve(configDirectory, 'migrations', migration.name), { recursive: true });
    await cp(resolve(source, 'migration_lock.toml'), resolve(configDirectory, 'migrations/migration_lock.toml'));
    await cp(resolve('apps/api/prisma/schema.prisma'), resolve(configDirectory, 'schema.prisma'));
    const config = resolve(configDirectory, 'prisma.config.mjs');
    await writeFile(config, `import { defineConfig } from 'prisma/config';\nexport default defineConfig({ schema: 'schema.prisma', migrations: { path: 'migrations' }, datasource: { url: process.env.DATABASE_URL } });\n`);
    await new Promise((resolveExit, reject) => {
      const child = spawn(process.execPath, [resolve('node_modules/prisma/build/index.js'), 'migrate', 'deploy', '--config', config],
        { stdio: 'inherit', env: process.env });
      child.once('error', reject);
      child.once('exit', code => code === 0 ? resolveExit() : reject(new Error(`Baseline migration rehearsal exited ${code}.`)));
    });
  } finally {
    // This newly-created path was resolved and checked against .cache above.
    await rm(configDirectory, { recursive: true, force: true });
  }
}
const [{ PrismaService }, { AuthorizationService }, { FantasyService }, { TournamentFixtureResetService },
  { TournamentEntriesService }] = await Promise.all([
  import('../dist/database/prisma.service.js'), import('../dist/security/authorization.service.js'),
  import('../dist/fantasy/fantasy.service.js'), import('../dist/tournaments/tournament-fixture-reset.service.js'),
  import('../dist/tournaments/tournament-entries.service.js'),
]);
const db = new PrismaService();
const authorization = new AuthorizationService(db);
const reset = new TournamentFixtureResetService(db, authorization);
const entries = new TournamentEntriesService(db, authorization);
const run = randomUUID().replaceAll('-', '').slice(0, 10);
const owned = { users: [], league: null, tournament: null };
let passed = 0;
async function check(name, work) { await work(); passed++; console.log(`PASS ${name}`); }
let failure;
try {
  await db.$connect();
  const version = Number((await db.$queryRawUnsafe('SHOW server_version_num'))[0]?.server_version_num);
  assert.ok(version >= 170000 && version < 180000, 'Baseline acceptance requires PostgreSQL 17.');
  const optionalTables = async () => db.$queryRawUnsafe("SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename LIKE 'fantasy_%'");
  await check('baseline has 53 completed migrations and no Fantasy tables', async () => {
    assert.equal((await db.$queryRawUnsafe('SELECT COUNT(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL'))[0].count, 53);
    assert.deepEqual(await optionalTables(), []);
  });
  for (let i = 0; i < 3; i++) owned.users.push((await db.user.create({ data: {
    fullName: `Baseline ${run} ${i}`, email: `baseline-${run}-${i}@example.invalid`,
    passwordHash: 'baseline-never-a-login-hash', status: 'ACTIVE', emailVerifiedAt: new Date(), phoneNumber: `BL-${run}-${i}`,
  } })).id);
  const [admin, home, away] = owned.users;
  owned.league = (await db.league.create({ data: { creatorUserId: admin, name: `Baseline ${run}`, code: `BL${run}`, maxMembers: 100 } })).id;
  await db.leagueMember.create({ data: { userId: admin, leagueId: owned.league, type: 'PRIMARY' } });
  await db.leagueAdmin.create({ data: { userId: admin, leagueId: owned.league, role: 'OWNER' } });
  const tournament = await db.tournament.create({ data: { leagueId: owned.league, createdByUserId: admin,
    name: `Baseline ${run}`, code: `BT${run}`, mode: 'SOLO', format: 'ROUND_ROBIN', competitionFormat: 'CUSTOM_MANUAL',
    status: 'REGISTRATION_CLOSED', maxEntries: 2, teamSize: 1,
  }, select: { id: true, name: true } });
  owned.tournament = tournament.id;
  const registrations = [];
  for (const userId of [home, away]) registrations.push(await db.tournamentRegistration.create({ data: {
    tournamentId: tournament.id, registeredByUserId: userId, entryName: `Baseline registration ${registrations.length}`, status: 'APPROVED',
    members: { create: { tournamentId: tournament.id, userId } },
  } }));
  await db.fixture.create({ data: { tournamentId: tournament.id, fixtureCode: `BF${run}`, sequence: 1,
    phase: 'STAGE', roundNumber: 1, roundName: 'Baseline round', bracketPosition: 1,
    homeRegistrationId: registrations[0].id, awayRegistrationId: registrations[1].id,
    match: { create: { tournamentId: tournament.id } },
  } });
  await check('flag-off Fantasy config remains available without optional tables', async () => {
    assert.equal((await new FantasyService(db, authorization).config(admin)).data.enabled, false);
  });
  await check('legacy fixture preview and reset work before the Fantasy migration', async () => {
    assert.equal((await reset.preview(admin, tournament.id)).data.allowed, true);
    await reset.reset(admin, tournament.id, tournament.name);
    assert.equal(await db.fixture.count({ where: { tournamentId: tournament.id } }), 0);
  });
  await check('legacy entry deletion works before the Fantasy migration', async () => {
    await entries.deleteEntry(admin, tournament.id, registrations[0].id);
    assert.equal(await db.tournamentRegistration.count({ where: { id: registrations[0].id } }), 0);
    assert.equal(await db.tournamentRegistration.count({ where: { id: registrations[1].id } }), 1);
    assert.deepEqual(await optionalTables(), []);
  });
} catch (error) { failure = error; }
finally {
  try {
    if (owned.tournament) await db.tournament.delete({ where: { id: owned.tournament }, select: { id: true } });
    if (owned.league) await db.league.delete({ where: { id: owned.league } });
    await db.auditLog.deleteMany({ where: { actorUserId: { in: owned.users } } });
    await db.user.deleteMany({ where: { id: { in: owned.users } } });
  } catch (error) { failure ??= error; }
  await db.$disconnect();
}
if (failure) {
  console.error(`FAIL baseline after ${passed} checks: ${failure.name}: ${failure.message}`);
  process.exitCode = 1;
} else console.log(`ARENA FANTASY baseline acceptance passed: ${passed} checks; only owned synthetic records removed.`);
