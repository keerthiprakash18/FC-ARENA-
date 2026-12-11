import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import ts from 'typescript';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('client instrumentation avoids heavy Sentry Replay bundle & blob workers while keeping error reporting', () => {
  const client = read('apps/web/src/instrumentation-client.ts');
  assert.doesNotMatch(client, /replayIntegration/);
  assert.doesNotMatch(client, /replaysSessionSampleRate/);
  assert.match(client, /readMeta\('fc-arena-sentry-dsn'\)/);
});

test('static fonts and brand media configure long-lived HTTP caching', () => {
  const nextConfig = read('apps/web/next.config.ts');
  const sw = read('apps/web/public/sw.js');
  assert.match(nextConfig, /\/fonts\/:path\*.*max-age=31536000, immutable/);
  assert.match(sw, /\/fonts\/geist-latin\.woff2/);
});

test('dashboard loads preferences in parallel and seeds league role cache', () => {
  const dashboard = read('apps/web/src/app/dashboard/page.tsx');
  assert.match(dashboard, /\/auth\/preferences\/dashboard/);
  assert.match(dashboard, /seedMyLeaguesCache\(summary\.data\.memberships/);
});

test('auth-client seeds currentUserCache from refresh response and coalesces concurrent GETs with AbortSignal', async () => {
  const source = read('apps/web/src/lib/auth-client.ts');
  const code = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  let calls = [];
  const exportsObject = {};
  const api = {
    API_URL: '/api',
    apiRequest: async (reqPath) => {
      calls.push(reqPath);
      await new Promise((r) => setTimeout(r, 5));
      if (reqPath === '/auth/refresh') {
        return {
          success: true,
          data: {
            accessToken: 'fresh-token',
            expiresIn: 3600,
            user: {
              id: 'user-1',
              fullName: 'Player One',
              email: 'one@example.invalid',
              phoneNumber: null,
              role: 'PLAYER',
              status: 'ACTIVE',
              themePreference: 'CLASSIC_BLUE',
              player: null,
            },
          },
          error: null,
        };
      }
      return { success: true, data: { leagues: [{ membershipType: 'PRIMARY', adminRole: null, league: { id: 'l-1' } }] }, error: null };
    },
  };

  vm.runInNewContext(code, {
    exports: exportsObject,
    require: () => api,
    Headers,
    Date,
    Promise,
    Error,
    JSON,
    Map,
    AbortController,
    DOMException,
    setTimeout,
  });

  // Trigger refresh -> should seed user cache so getCurrentUser() needs zero /auth/me requests
  await exportsObject.refreshAccessToken();
  const me = await exportsObject.getCurrentUser();
  assert.equal(me.id, 'user-1');
  assert.deepEqual(calls, ['/auth/refresh']);

  // Concurrent signal-bearing reads to /leagues/my should coalesce into one network call
  const c1 = new AbortController();
  const c2 = new AbortController();
  await Promise.all([
    exportsObject.authenticatedRequest('/leagues/my', { signal: c1.signal }),
    exportsObject.authenticatedRequest('/leagues/my', { signal: c2.signal }),
  ]);
  assert.deepEqual(calls, ['/auth/refresh', '/leagues/my']);
});
