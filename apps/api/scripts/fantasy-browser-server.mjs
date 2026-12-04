// Optional local browser harness. Invoked only by fantasy-acceptance.mjs after PG17 checks.
import { mkdir, writeFile, rm } from 'node:fs/promises';
import { watchFile, unwatchFile } from 'node:fs';
import { resolve, dirname } from 'node:path';

export async function serveFantasyBrowserFixture({ db, fantasy, manager, admin, contestId, roundId }) {
  const url = new URL(process.env.DATABASE_URL ?? '');
  if (process.env.NODE_ENV !== 'test' || process.env.FANTASY_ACCEPTANCE_ALLOW_WRITE !== '1' ||
    process.env.FANTASY_ENABLED !== 'true' || process.env.FANTASY_BROWSER_FIXTURE !== '1' ||
    !['postgres:', 'postgresql:'].includes(url.protocol) || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname) ||
    !/^\/[a-zA-Z0-9_]+_test$/.test(url.pathname) ||
    (url.searchParams.has('schema') && url.searchParams.get('schema') !== 'public')) throw new Error('Browser fixture requires the disposable acceptance environment.');
  const [{ Test }, { JwtService }, { JwtAuthGuard }, { FantasyService }, { FantasyController },
    { configureHttpSecurity }] = await Promise.all([
    import('@nestjs/testing'), import('@nestjs/jwt'), import('../dist/auth/guards/jwt-auth.guard.js'),
    import('../dist/fantasy/fantasy.service.js'), import('../dist/fantasy/fantasy.controller.js'),
    import('../dist/security/http-security.js'),
  ]);
  const port = Number(process.env.FANTASY_BROWSER_PORT ?? '5047');
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Use an unprivileged local browser API port.');
  const jwt = new JwtService();
  const app = (await Test.createTestingModule({ controllers: [FantasyController], providers: [
    { provide: FantasyService, useValue: fantasy },
    { provide: JwtAuthGuard, useValue: new JwtAuthGuard(jwt, db) },
    { provide: JwtService, useValue: jwt }, { provide: db.constructor, useValue: db },
  ] }).compile()).createNestApplication();
  configureHttpSecurity(app);
  const token = user => jwt.sign({ sub: user.id, role: user.role, email: user.email, type: 'access' },
    { secret: process.env.JWT_ACCESS_SECRET, expiresIn: 3600 });
  const identity = user => ({ id: user.id, fullName: user.fullName, email: user.email, phoneNumber: null,
    role: user.role, status: 'ACTIVE', themePreference: 'CLASSIC_BLUE', player: null,
    features: { arenaFantasy: true } });
  const file = resolve('.cache/fantasy-browser-fixture.json');
  const stopFile = resolve(`.cache/fantasy-browser-fixture-${process.pid}.stop`);
  const fixture = { apiBaseUrl: `http://127.0.0.1:${port}/api`, contestId, roundId,
    stopFile,
    accounts: Object.fromEntries([['manager', manager], ['admin', admin]].map(([key, user]) => {
      const accessToken = token(user);
      return [key, { userId: user.id, accessToken,
        refreshResponse: { success: true, data: { accessToken, expiresIn: 3600 }, error: null },
        meResponse: { success: true, data: { user: identity(user) }, error: null } }];
    })) };
  try {
    await rm(stopFile, { force: true });
    await app.listen(port, '127.0.0.1');
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, JSON.stringify(fixture, null, 2), { mode: 0o600 });
    console.log(`Browser fixture API ready at http://127.0.0.1:${port}/api; synthetic login fixtures saved privately in .cache/fantasy-browser-fixture.json. Send stop on stdin or create the stopFile named in that private file to remove seeded records.`);
    await new Promise(resolveStop => {
      const onInput = input => { if (input.trim() === 'stop') stop(); };
      const stop = () => { process.off('SIGINT', stop); process.off('SIGTERM', stop);
        unwatchFile(stopFile);
        process.stdin.off('data', onInput); process.stdin.pause(); resolveStop(); };
      process.once('SIGINT', stop); process.once('SIGTERM', stop);
      // A non-TTY exec session may close stdin. This owned marker keeps shutdown
      // available without a new HTTP route or terminating cleanup abruptly.
      watchFile(stopFile, { interval: 250 }, stat => { if (stat.nlink > 0) stop(); });
      process.stdin.setEncoding('utf8'); process.stdin.on('data', onInput);
    });
  } finally {
    try { await app.close(); }
    finally { await Promise.all([rm(file, { force: true }), rm(stopFile, { force: true })]); }
  }
}
