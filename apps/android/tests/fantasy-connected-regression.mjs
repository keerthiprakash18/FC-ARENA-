// Real Fantasy HTTP/DB integration, with only unrelated shell/auth reads intercepted.
// Run the guarded fantasy acceptance runner with FANTASY_BROWSER_FIXTURE=1 first.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { createUiContext, checkLayout, user as shellUser } from './phase-ui-harness.mjs';

const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3124';
// The guarded seed runner supplies these synthetic credentials through the test
// environment. Never read arbitrary local file contents into an HTTP request.
assert(process.env.FANTASY_BROWSER_FIXTURE_JSON, 'Supply the guarded runner fixture through FANTASY_BROWSER_FIXTURE_JSON.');
const fixture = JSON.parse(process.env.FANTASY_BROWSER_FIXTURE_JSON);
for (const value of [origin, fixture.apiBaseUrl]) {
  const parsed = new URL(value);
  assert.equal(parsed.protocol, 'http:');
  assert(['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname), 'Connected browser tests must remain local.');
}
const output = process.env.SMOKE_OUTPUT || '.cache/fantasy/connected-browser';
await mkdir(output, { recursive: true });
const account = fixture.accounts.manager;
async function readActual(path) {
  const response = await fetch(fixture.apiBaseUrl + path, { redirect: 'error', headers: { Authorization: `Bearer ${account.accessToken}` } });
  assert.equal(response.status, 200, `Real Fantasy GET ${path}`);
  return (await response.json()).data;
}
const detailPath = '/fantasy/contests/' + fixture.contestId;
const before = await readActual(detailPath);
if (before.myEntry) assert.equal(before.myEntry.name, 'Connected browser managers', 'Only replay this test’s owned entry.');
const choices = before.market.filter(asset => asset.selectable).slice(0, before.rounds[0].squadSize);
assert.equal(choices.length, before.rounds[0].squadSize);
assert(choices.length >= 2);

const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}) });
const actualCalls = [];
async function forward(route, headers) {
  const request = route.request();
  const parsed = new URL(request.url());
  assert(parsed.pathname.startsWith('/api/fantasy/'));
  const requestHeaders = { ...request.headers(), origin: 'http://localhost:3000' };
  delete requestHeaders.host;
  const response = await route.fetch({ url: fixture.apiBaseUrl + parsed.pathname.slice(4) + parsed.search,
    headers: requestHeaders, maxRedirects: 0 });
  actualCalls.push({ method: request.method(), path: parsed.pathname, status: response.status() });
  await route.fulfill({ response, headers: { ...response.headers(), ...headers } });
}
const overrides = Object.fromEntries(['/fantasy/config', '/fantasy/contests', '/fantasy/me', detailPath,
  detailPath + '/leaderboard', detailPath + '/audit'].map(path => ['/api' + path, forward]));
overrides['/api/auth/refresh'] = (route, headers) => route.fulfill({ headers, json: account.refreshResponse });
overrides['/api/auth/me'] = (route, headers) => route.fulfill({ headers, json: { ...account.meResponse,
  data: { user: { ...account.meResponse.data.user, dateOfBirth: '1995-01-01', phoneNumber: shellUser.phoneNumber,
    player: { ...shellUser.player, identity: { ...shellUser.player.identity, inGameName: account.meResponse.data.user.fullName } } } } } });
const context = await createUiContext(browser, { width: 390, direct: true, native: true, mode: 'DARK', overrides,
  onMutation: forward });
try {
  await context.context.addInitScript(id => { localStorage.setItem(`fc-arena:fantasy-guide:arena-v1:${id}`, 'seen'); }, account.userId);
  await context.page.goto(origin + '/fantasy/' + fixture.contestId);
  await context.page.getByRole('heading', { name: before.contest.name, exact: true }).waitFor();
  for (const choice of choices) {
    if (!before.myEntry?.squads.find(squad => squad.roundId === fixture.roundId)?.assetIds.includes(choice.id)) {
      await context.page.getByRole('button', { name: 'Select ' + choice.name, exact: true }).click();
    }
  }
  await context.page.getByRole('button', { name: 'C 2× · Make ' + choices[0].name + ' captain', exact: true }).click();
  await context.page.getByRole('button', { name: 'VC · Make ' + choices[1].name + ' vice-captain', exact: true }).click();
  await context.page.getByLabel('Squad name', { exact: true }).fill('Connected browser managers');
  await context.page.getByRole('button', { name: before.myEntry ? 'Review changes' : 'Review & save squad', exact: true }).click();
  const dialog = context.page.getByRole('dialog', { name: 'Ready for the round?', exact: true });
  await dialog.waitFor();
  await dialog.getByRole('button', { name: 'Save squad', exact: true }).click();
  await context.page.getByRole('status').filter({ hasText: 'Squad saved for' }).first().waitFor();
  const after = await readActual(detailPath);
  const saved = after.myEntry?.squads.find(squad => squad.roundId === fixture.roundId);
  assert(saved, 'Actual browser save must create a persisted squad.');
  assert.deepEqual([...saved.assetIds].sort(), choices.map(choice => choice.id).sort());
  assert.equal(saved.captainAssetId, choices[0].id);
  assert.equal(saved.viceCaptainAssetId, choices[1].id);
  assert.equal(saved.budgetUsed, choices.reduce((sum, choice) => sum + choice.price, 0));
  assert.equal(saved.transferPenalty, 0);
  assert(actualCalls.some(call => call.method === 'POST' && call.path.endsWith('/preview') && call.status === 201));
  assert(actualCalls.some(call => call.method === 'PUT' && call.path.endsWith('/squad') && call.status === 200));
  await checkLayout(context.page, 'real connected fantasy squad');
  const axe = await new AxeBuilder({ page: context.page }).include('main').analyze();
  if (axe.violations.length) {
    const failures = axe.violations.map(item => ({ id: item.id, impact: item.impact,
      nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) }));
    await writeFile(output + '/axe-violations.json', JSON.stringify(failures, null, 2));
    console.error(JSON.stringify(failures));
  }
  assert.deepEqual(axe.violations.map(item => ({ id: item.id, impact: item.impact })), []);
  await context.page.screenshot({ path: output + '/connected-squad-390-dark.png', fullPage: true });
  await context.page.getByRole('link', { name: 'Leaderboards', exact: true }).click();
  await context.page.getByRole('heading', { name: 'The table is waiting for its managers', exact: true }).waitFor();
  assert.deepEqual((await readActual(detailPath + '/leaderboard')).rows, [], 'Pre-lock squads must stay out of the standings.');
  await checkLayout(context.page, 'real connected fantasy board');
  assert.deepEqual(context.errors, []);
  const report = { status: 'PASS', realFantasyHTTP: true, realPostgreSQLPersistence: true,
    realJWTGuard: true, publicWebOrigin: origin, syntheticOwnedFixturesOnly: true, productionTouched: false,
    cases: ['real market/round read', 'real preview validation', 'browser squad selection/captain/save',
      'database persisted values', 'real tournament leaderboard', '390px dark/axe'], actualCalls };
  await writeFile(output + '/result.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ status: report.status, realFantasyHTTP: true, realPostgreSQLPersistence: true, cases: report.cases.length }));
} catch (error) {
  await context.page.screenshot({ path: output + '/failure.png', fullPage: true }).catch(() => {});
  throw error;
} finally { await context.context.close(); await browser.close(); }
