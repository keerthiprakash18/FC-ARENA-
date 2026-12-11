import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (relPath) => fs.readFileSync(path.join(root, relPath), 'utf8');

test('dashboard consolidates league selector, supports tournament switching, and fixes light-mode divider', () => {
  const dashboard = read('apps/web/src/app/dashboard/page.tsx');
  assert.doesNotMatch(dashboard, /aria-label="Active tournament league"/);
  assert.equal((dashboard.match(/id="dashboard-league-context"/g) ?? []).length, 1);
  assert.match(dashboard, /aria-label="Select active tournament"/);
  assert.doesNotMatch(dashboard, /divide-\[#203141\]/);
  assert.match(dashboard, /divide-\[var\(--theme-border\)\]/);
  assert.doesNotMatch(dashboard, /fc-quick-actions-panel \$\{!isVisible\("quickActions"\)/);
  assert.doesNotMatch(dashboard, /fc-activity-panel p-4 sm:p-5 \$\{!isVisible\("activity"\)/);
});

test('navigation avoids mobile crowding, de-duplicates mobile drawer links, and surfaces sign out', () => {
  const shell = read('apps/web/src/components/app/app-shell.tsx');
  assert.match(shell, /items=\{mobilePrimaryNavigation\}/);
  assert.match(shell, /pathname === '\/dashboard' && <DailyRewards/);
  assert.match(shell, /canManageCompetitions \? 'Create Tournament' : 'Browse Tournaments'/);

  const drawer = read('apps/web/src/components/app/mobile-app-menu.tsx');
  assert.doesNotMatch(drawer, /href: '\/dashboard'/);
  assert.doesNotMatch(drawer, /href: '\/more'/);
  assert.match(drawer, /href: '\/fantasy'/);
  assert.match(drawer, /href: '\/clubs'/);
  assert.match(drawer, /href: '\/arena-talk'/);
  assert.match(drawer, /onSignOut/);

  const header = read('apps/web/src/components/app/app-header.tsx');
  assert.match(header, /href: '\/fantasy'/);
  assert.match(header, /href: '\/clubs'/);
  assert.match(header, /hidden sm:grid/);
  assert.match(header, /hidden sm:block/);

  const more = read('apps/web/src/app/more/page.tsx');
  assert.match(more, /"Sign Out"/);
  assert.ok(more.lastIndexOf('Sign Out') > more.lastIndexOf('</details>'));
});

test('public home header keeps Sign In visible on mobile viewports', () => {
  for (const cssPath of [
    'apps/web/src/app/arena-consolidated.css',
    'apps/web/src/app/premium-redesign.css',
  ]) {
    const css = read(cssPath);
    assert.doesNotMatch(css, /\.fc-public-home-header nav a:first-child\s*\{\s*display:\s*none/i);
  }
});

test('sentry instrumentation is configured without hardcoded DSNs and CSP allows Sentry ingest', () => {
  const apiInstrument = read('apps/api/src/instrument.ts');
  const apiMain = read('apps/api/src/main.ts');
  const apiModule = read('apps/api/src/app.module.ts');
  const apiFilter = read('apps/api/src/security/safe-exception.filter.ts');
  const webClient = read('apps/web/src/instrumentation-client.ts');
  const webInstr = read('apps/web/src/instrumentation.ts');
  const proxy = read('apps/web/src/proxy.ts');

  assert.match(apiMain, /import 'dotenv\/config';\r?\nimport '\.\/instrument\.js';/);
  assert.match(apiModule, /SentryModule\.forRoot\(\)/);
  assert.match(apiFilter, /Sentry\.isInitialized\(\)/);
  assert.match(apiFilter, /Sentry\.captureException\(exception\)/);
  assert.match(apiInstrument, /userInfo:\s*false/);
  assert.match(webInstr, /export const onRequestError = Sentry\.captureRequestError/);
  assert.match(webClient, /readMeta\('fc-arena-sentry-dsn'\)/);
  assert.match(webClient, /userInfo:\s*false/);
  assert.match(proxy, /https:\/\/\*\.ingest\.de\.sentry\.io/);

  for (const fileText of [apiInstrument, webClient, read('apps/web/src/sentry.server.config.ts'), read('apps/web/src/sentry.edge.config.ts')]) {
    assert.doesNotMatch(fileText, /https:\/\/[a-f0-9]{16,}@/);
  }
});
