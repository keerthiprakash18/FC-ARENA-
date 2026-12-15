// Local WEB plus synthetic, contract-shaped API fixtures. Every write is intercepted.
// Refuse a remote web origin; this suite must never exercise a production service.
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createUiContext, checkLayout, user } from './phase-ui-harness.mjs';

const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
assert(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname), 'Fantasy regression requires a local web origin.');
const output = process.env.SMOKE_OUTPUT || mkdtempSync(join(tmpdir(), 'fcarena-fantasy-browser-'));
mkdirSync(output, { recursive: true });
const accessibilityChecks = [], screenshots = [];
const id = n => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const contestId = id(100), tournamentId = id(101), roundId = id(200), fixtureId = id(300);
const guideKey = managerId => `fc-arena:fantasy-guide:arena-v1:${managerId}`;
const rules = { version: 'arena-v1', completed: 2, win: 5, draw: 2, goal: 3, cleanSheet: 4, scoringBonus: 3, concededPenalty: -2, captainMultiplier: 2, normalization: 'AVERAGE_PER_FIXTURE', duo: 'AVERAGE_INDIVIDUAL_PLUS_AGGREGATE' };
const assetNames = ['Arun', 'Bala', 'Chandran', 'Deepak', 'Expensive Pick', 'My own registration', 'Withdrawn entry'];
const assets = assetNames.map((name, i) => ({ id: id(i + 1), registrationId: id(i + 20), name, imageUrl: null,
  memberNames: [name], price: [30, 25, 45, 15, 60, 20, 10][i], previousPrice: i ? 25 : 28, rating: 90 - i * 3,
  provisional: i === 3, available: i !== 6, selectable: i < 5, unavailableReason: i === 5 ? 'You cannot select your own registration.' : i === 6 ? 'Not eligible for the selected round.' : null,
  form: 'WWDLW', matches: i === 3 ? 2 : 20, winRate: i === 3 ? null : 65, goalsPerMatch: 2.1, concededPerMatch: 1.2,
  cleanSheetRate: 30, selectionPercentage: null, points: 0, upcomingOpponent: 'Official opponent' }));
const round = { id: roundId, number: 1, name: 'Group Matchday 1', deadlineAt: '2099-12-03T15:00:00.000Z', status: 'OPEN', squadSize: 3, fixtureIds: [fixtureId], fixtureCount: 1, revision: 1, lastScoredAt: null, lockedAt: null };
const card = { id: contestId, tournamentId, name: 'Arena Cup Fantasy', status: 'OPEN', mode: 'SOLO', tournamentName: 'Arena Cup', tournamentLogoUrl: null, leagueName: 'Synthetic League', budget: 100, squadSize: 3, managerCount: 3, currentRound: round, joined: false };
function initialDetail(admin = false) {
  return structuredClone({ contest: card, rules, freeTransfers: 2, transferPenalty: 4, rounds: [round], market: assets, editableRoundId: roundId,
    myEntry: null, permissions: { canManage: admin, canJoin: !admin, joinBlockedReason: admin ? 'Result and contest administrators cannot enter a contest they administer.' : null },
    fixtures: [{ id: fixtureId, name: 'Arun vs Bala', roundName: 'Group A', scheduledAt: '2099-12-04T15:00:00.000Z', status: 'SCHEDULED', homeRegistrationId: id(20), awayRegistrationId: id(21), assigned: true }],
    scoringNotice: 'Points update after official verification. Pending and disputed results score zero. Verified corrections can change standings.' });
}
function squadFor(input, revision = 1, penalty = 0) {
  return { id: id(400), roundId: input.roundId, name: input.name, assetIds: input.assetIds, captainAssetId: input.captainAssetId,
    viceCaptainAssetId: input.viceCaptainAssetId, picks: input.assetIds.map(assetId => { const asset = assets.find(item => item.id === assetId); return { assetId, name: asset.name, price: asset.price }; }),
    budgetUsed: input.assetIds.reduce((sum, assetId) => sum + assets.find(item => item.id === assetId).price, 0), revision,
    transfersUsed: penalty ? 1 : 0, freeTransfersRemaining: penalty ? 0 : 2, transferPenalty: penalty, points: -penalty, locked: false, breakdown: [] };
}
const baseInput = { roundId, name: 'The Arena Thinkers', assetIds: [id(1), id(2), id(3)], captainAssetId: id(1), viceCaptainAssetId: id(2), expectedRevision: 0 };
async function fixture(browser, options = {}) {
  const state = { enabled: true, admin: false, managerId: user.id, failPreview: false, failSave: false, forcedPenalty: 0, audit: [], ...options.state };
  state.detail = options.detail ?? initialDetail(state.admin);
  const reply = (route, headers, data) => route.fulfill({ headers, json: { success: true, data, error: null } });
  const fail = (route, headers, message) => route.fulfill({ status: 409, headers, json: { success: false, data: null, error: { code: 'FANTASY_CONFLICT', message } } });
  const f = await createUiContext(browser, { width: options.width ?? 390, native: (options.width ?? 390) < 768, direct: true, role: state.admin ? 'SUPER_ADMIN' : 'PLAYER', theme: options.theme ?? 'LUXURY_GOLD', mode: options.mode ?? 'LIGHT', reducedMotion: options.reducedMotion ?? 'reduce',
    overrides: {
      '/api/auth/me': (route, headers) => reply(route, headers, { user: { ...user, id: state.managerId, role: state.admin ? 'SUPER_ADMIN' : 'PLAYER', themePreference: options.theme ?? 'LUXURY_GOLD', features: { arenaFantasy: state.enabled } } }),
      '/api/fantasy/config': (route, headers) => reply(route, headers, { enabled: state.enabled, virtualCurrency: true, rules, manageableTournaments: state.admin ? [{ id: id(102), name: 'Another Cup', mode: 'DUO' }, { id: tournamentId, name: 'Arena Cup', mode: 'SOLO' }] : [], ...(state.manageableContests ? { manageableContests: state.deleted ? [] : state.manageableContests } : {}) }),
      '/api/fantasy/contests': (route, headers) => reply(route, headers, { contests: state.contests ?? [state.detail.contest] }),
      '/api/fantasy/me': (route, headers) => reply(route, headers, { entries: state.detail.myEntry ? [{ entryId: state.detail.myEntry.id, contestId, contestName: card.name, tournamentName: card.tournamentName, name: state.detail.myEntry.name, points: state.detail.myEntry.totalPoints, status: state.detail.contest.status }] : [], transfers: [] }),
      [`/api/fantasy/contests/${contestId}`]: (route, headers) => reply(route, headers, state.detail),
      [`/api/fantasy/contests/${contestId}/leaderboard`]: (route, headers) => reply(route, headers, { roundId: new URL(route.request().url()).searchParams.get('roundId'), updatedAt: '2026-12-03T15:00:00.000Z', revision: 1,
        rows: [{ rank: 1, entryId: id(410), managerName: 'Another Manager With A Long Name', squadName: 'A Long Squad Name To Check Responsive Wrapping', points: 75.5, transferPenalty: 0, isMe: false }, { rank: 2, entryId: id(411), managerName: user.fullName, squadName: baseInput.name, points: 64, transferPenalty: 4, isMe: true }] }),
      [`/api/fantasy/contests/${contestId}/audit`]: (route, headers) => reply(route, headers, { events: state.audit }),
    },
    onMutation: async (route, headers) => {
      const request = route.request(), path = new URL(request.url()).pathname, body = request.postDataJSON();
      assert(path.startsWith('/api/fantasy/'), `Unexpected non-fantasy mutation: ${path}`);
      if (path.endsWith('/squad/preview')) {
        assert.equal(request.method(), 'POST');
        if (state.failPreview) { state.failPreview = false; return fail(route, headers, 'Selection data changed. Review again.'); }
        const previous = state.detail.myEntry?.squads.find(item => item.roundId === body.roundId);
        const incoming = body.assetIds.filter(assetId => !previous?.assetIds.includes(assetId));
        return reply(route, headers, { budgetUsed: body.assetIds.reduce((sum, assetId) => sum + assets.find(item => item.id === assetId).price, 0), transfersUsed: previous ? incoming.length : 0, freeTransfersRemaining: state.forcedPenalty ? 0 : 2, transferPenalty: previous && incoming.length ? state.forcedPenalty : 0,
          outgoingAssetIds: previous?.assetIds.filter(assetId => !body.assetIds.includes(assetId)) ?? [], incomingAssetIds: incoming });
      }
      if (path.endsWith('/squad')) {
        assert.equal(request.method(), 'PUT');
        if (state.failSave) { state.failSave = false; return fail(route, headers, 'Another save changed this squad. Review again.'); }
        const previous = state.detail.myEntry?.squads.find(item => item.roundId === body.roundId);
        assert.equal(body.expectedRevision, previous?.revision ?? 0);
        assert.notEqual(body.captainAssetId, body.viceCaptainAssetId);
        assert(body.assetIds.includes(body.captainAssetId) && body.assetIds.includes(body.viceCaptainAssetId));
        const squad = squadFor(body, (previous?.revision ?? 0) + 1, previous ? state.forcedPenalty : 0);
        state.detail.myEntry = { id: id(500), name: body.name, totalPoints: squad.points, squads: [squad] };
        state.detail.contest.joined = true;
        return reply(route, headers, { squad });
      }
      assert(state.admin, 'Player UI must never invoke admin writes.');
      if (state.detail.management && body.expectedVersion !== state.detail.management.version) return fail(route, headers, 'Contest changed. Refresh and review before retrying.');
      if (request.method() === 'DELETE') {
        assert.equal(body.expectedVersion, state.detail.management.version);
        assert(body.reason.trim().length >= 8);
        if (state.failDelete) { state.failDelete = false; return fail(route, headers, 'Contest changed. Refresh and review before retrying.'); }
        if (path === `/api/fantasy/contests/${contestId}`) {
          assert.equal(body.confirmationName, state.detail.contest.name);
          state.deleted = true; return reply(route, headers, { deleted: true, contestId, tournamentId });
        }
        assert.equal(body.confirmationName, state.detail.rounds[0].name);
        state.detail.rounds = []; state.detail.fixtures[0].assigned = false;
        state.detail.management.deletableRoundIds = [];
        return reply(route, headers, { roundId });
      }
      if (request.method() === 'PATCH' && path === `/api/fantasy/contests/${contestId}`) {
        assert.equal(body.expectedVersion, state.detail.management.version);
        assert(body.reason.trim().length >= 8);
        Object.assign(state.detail.contest, { name: body.name, budget: body.budget, squadSize: body.squadSize });
        state.detail.freeTransfers = body.freeTransfers; state.detail.transferPenalty = body.transferPenalty;
        return reply(route, headers, { contestId });
      }
      if (path === `/api/fantasy/tournaments/${tournamentId}/contest`) {
        assert.equal(body.budget, 100); assert.equal(body.squadSize, 3);
        state.detail.contest.status = 'DRAFT'; state.detail.rounds = []; state.detail.contest.currentRound = null;
        state.detail.fixtures[0].assigned = false;
        return reply(route, headers, { contestId });
      }
      if (path.endsWith('/rounds')) {
        assert.equal(request.method(), 'POST'); assert.deepEqual(body.fixtureIds, [fixtureId]);
        state.detail.rounds = [{ ...structuredClone(round), name: body.name, deadlineAt: body.deadlineAt, status: 'DRAFT', squadSize: body.squadSize }];
        state.detail.fixtures[0].assigned = true;
        return reply(route, headers, { roundId });
      }
      if (request.method() === 'PATCH' && path.endsWith(`/rounds/${roundId}/deadline`)) {
        const wasLocked = state.detail.rounds[0].status === 'LOCKED';
        state.detail.rounds[0].status = 'OPEN';
        state.detail.rounds[0].lockedAt = null;
        state.detail.rounds[0].deadlineAt = body.deadlineAt;
        state.audit.unshift({ id: id(700 + state.audit.length), action: 'FANTASY_ROUND_DEADLINE_EXTENDED', actorName: 'Synthetic Admin', createdAt: new Date().toISOString(), metadata: { reopened: wasLocked, deadlineAt: body.deadlineAt } });
        return reply(route, headers, { roundId, status: 'OPEN', deadlineAt: body.deadlineAt, reopened: wasLocked });
      }
      if (request.method() === 'PATCH' && path.endsWith(`/rounds/${roundId}`)) {
        Object.assign(state.detail.rounds[0], body); state.detail.rounds[0].revision++;
        return reply(route, headers, { roundId });
      }
      if (path.endsWith('/actions')) {
        assert(body.reason.length >= 8);
        const isRound = path.includes('/rounds/');
        if (isRound) {
          if (body.action === 'OPEN') state.detail.rounds[0].status = 'OPEN';
          if (body.action === 'LOCK') {
            assert(new Date(state.detail.rounds[0].deadlineAt).getTime() <= Date.now(), 'Lock must not be requested before the published deadline.');
            state.detail.rounds[0].status = 'LOCKED';
          }
          if (body.action === 'RECALCULATE') assert(['LOCKED', 'FINALIZED'].includes(state.detail.rounds[0].status));
          if (body.action === 'FINALIZE') state.detail.rounds[0].status = 'FINALIZED';
        } else {
          state.detail.contest.status = { OPEN: 'OPEN', PAUSE: 'PAUSED', RESUME: 'OPEN', COMPLETE: 'COMPLETED', CANCEL: 'CANCELLED' }[body.action];
          if (body.action === 'OPEN') { state.detail.rounds[0].status = 'OPEN'; state.detail.contest.currentRound = state.detail.rounds[0]; }
        }
        state.audit.unshift({ id: id(700 + state.audit.length), action: `FANTASY_${body.action}`, actorName: 'Synthetic Admin', createdAt: new Date().toISOString(), metadata: { reason: body.reason } });
        return reply(route, headers, isRound ? { roundId } : { contestId });
      }
      assert.fail(`Unmocked fantasy mutation: ${path}`);
    },
  });
  if (options.seen !== false) await f.context.addInitScript(key => localStorage.setItem(key, 'seen'), guideKey(state.managerId));
  return { ...f, state };
}
async function healthy(f, label) { await checkLayout(f.page, label); assert.deepEqual(f.errors, [], label); }
async function screenshot(page, name) { await page.screenshot({ path: join(output, `${name}.png`), fullPage: await page.locator('dialog[open]').count() === 0, animations: 'disabled' }); screenshots.push(`${name}.png`); }
async function axe(page, label, include = 'main', allRules = false) {
  const builder = new AxeBuilder({ page }).include(include);
  if (!allRules) builder.withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa']);
  const report = await builder.analyze();
  const violations = report.violations.map(item => ({ id: item.id, impact: item.impact, nodes: item.nodes.map(node => ({ target: node.target, summary: node.failureSummary })) }));
  accessibilityChecks.push({ label, violations });
  assert.deepEqual(violations.filter(item => ['serious', 'critical'].includes(item.impact)), [], `${label}: serious/critical accessibility findings`);
}

const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH || undefined });
try {
  // Discoverable to ordinary players, with all existing destinations retained.
  for (const width of [320, 360, 390, 430, 1280]) for (const mode of ['LIGHT', 'DARK']) {
    const f = await fixture(browser, { width, mode });
    try {
      await f.page.goto(`${origin}/dashboard`);
      const homeEntry = f.page.getByRole('link', { name: /Arena Fantasy.*Play Fantasy/ });
      await homeEntry.waitFor();
      const nav = f.page.getByRole('navigation', { name: 'Primary navigation', exact: true });
      const tab = nav.getByRole('link', { name: 'Fantasy', exact: true });
      await tab.waitFor();
      assert.equal(await nav.getByRole('link').count(), 5);
      for (const label of ['Home', 'League', 'Cups', 'Fantasy', 'More']) {
        const link = nav.getByRole('link', { name: label, exact: true });
        const box = await link.boundingBox(); assert(box && box.width >= 44 && box.height >= 44, `${label} remains a usable touch target at ${width}`);
      }
      await healthy(f, `Fantasy discovery ${width}/${mode}`);
      await axe(f.page, `Fantasy navigation ${width}/${mode}`, width < 1024 ? '.theme-bottom-nav' : 'aside', true);
      await axe(f.page, `Fantasy Home entry ${width}/${mode}`, 'main a[href="/fantasy"]', true);
      await screenshot(f.page, `fantasy-discovery-${mode.toLowerCase()}-${width}`);
      await tab.click();
      await f.page.getByRole('heading', { name: 'Arena Fantasy', exact: true }).waitFor();
      assert.equal(await nav.getByRole('link', { name: 'Fantasy', exact: true }).getAttribute('aria-current'), 'page');
      assert.equal(await nav.getByRole('link', { name: 'More', exact: true }).getAttribute('aria-current'), null);
      await f.page.goto(`${origin}/fantasy/${contestId}`);
      await f.page.getByRole('heading', { name: card.name, exact: true }).waitFor();
      assert.equal(await nav.getByRole('link', { name: 'Fantasy', exact: true }).getAttribute('aria-current'), 'page');
      assert.equal(f.mutations.length, 0);
      console.log(`PASS Fantasy discovery ${width}/${mode}: player Home entry, five destinations, touch targets, active nested route, axe`);
    } finally { await f.context.close(); }
  }
  const unavailable = await fixture(browser, { state: { enabled: false } });
  try {
    await unavailable.page.goto(`${origin}/dashboard`);
    await unavailable.page.getByRole('navigation', { name: 'Primary navigation', exact: true }).getByRole('link', { name: 'Home', exact: true }).waitFor();
    assert.equal(await unavailable.page.getByRole('link', { name: /Arena Fantasy.*Play Fantasy/ }).count(), 0);
    assert.equal(await unavailable.page.getByRole('navigation', { name: 'Primary navigation', exact: true }).getByRole('link').count(), 4);
    console.log('PASS Fantasy disabled: four destinations, no unavailable Home entry');
  } finally { await unavailable.context.close(); }
  const scoped = await fixture(browser, { state: { contests: [structuredClone(card), { ...structuredClone(card), id: id(103), tournamentId: id(102), name: 'Another Cup Fantasy', tournamentName: 'Another Cup' }] } });
  try {
    await scoped.page.goto(`${origin}/fantasy?tournamentId=${tournamentId}`);
    await scoped.page.getByRole('heading', { name: 'Arena Cup Fantasy', exact: true }).waitFor();
    assert.equal(await scoped.page.getByRole('heading', { name: 'Another Cup Fantasy', exact: true }).count(), 0, 'Tournament context excludes unrelated contests.');
    await scoped.page.getByRole('link', { name: 'View all contests', exact: true }).click();
    await scoped.page.getByRole('heading', { name: 'Another Cup Fantasy', exact: true }).waitFor();
    await scoped.page.goto(`${origin}/fantasy?tournamentId=${id(999)}`);
    await scoped.page.getByRole('heading', { name: 'No fantasy contest for this tournament yet', exact: true }).waitFor();
    assert.equal(await scoped.page.getByRole('heading', { name: 'Arena Cup Fantasy', exact: true }).count(), 0, 'An unmatched filter never falls back to unrelated contests.');
    assert.equal(await scoped.page.getByRole('heading', { name: 'Another Cup Fantasy', exact: true }).count(), 0);
    await healthy(scoped, 'tournament filter'); assert.equal(scoped.mutations.length, 0);
    console.log('PASS tournament context: exact filter, clear filter, scoped empty state, no unrelated fallback');
  } finally { await scoped.context.close(); }

  // Optional guide, focus containment/return, keyboard, browser Back, persistence and account isolation.
  const guide = await fixture(browser, { seen: false });
  try {
    await guide.page.goto(`${origin}/fantasy`);
    await guide.page.getByRole('dialog', { name: 'Your eye for the game. Your squad.' }).waitFor();
    for (let i = 0; i < 10; i++) {
      await guide.page.keyboard.press('Tab');
      const focus = await guide.page.evaluate(() => ({ contained: !!document.activeElement.closest('dialog'), browserChrome: document.activeElement === document.body, active: document.activeElement.outerHTML.slice(0, 240), modal: !!document.querySelector('dialog:modal') }));
      // Native modal Tab order can pass through browser chrome (reported as body).
      // It must never focus any interactive background element.
      assert(focus.modal && (focus.contained || focus.browserChrome), `Guide focus must stay modal: ${JSON.stringify(focus)}`);
    }
    await guide.page.getByRole('button', { name: 'Next', exact: true }).click();
    await guide.page.getByRole('heading', { name: 'Build within your budget' }).waitFor();
    await guide.page.getByRole('button', { name: '← Previous step' }).click();
    await guide.page.getByRole('button', { name: 'Skip guide' }).click();
    await guide.page.getByRole('dialog').waitFor({ state: 'hidden' });
    const replay = guide.page.getByRole('button', { name: 'How to play', exact: true });
    await replay.click(); await guide.page.getByRole('dialog').waitFor();
    await guide.page.keyboard.press('Escape'); await guide.page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert(await replay.evaluate(element => element === document.activeElement), 'Escape returns focus to the guide opener.');
    await replay.click(); await guide.page.getByRole('dialog').waitFor();
    for (let step = 0; step < 4; step++) { await guide.page.getByRole('button', { name: 'Next', exact: true }).click(); if (step === 1) await guide.page.getByText('Example only · Solo rules').waitFor(); }
    await screenshot(guide.page, 'fantasy-guide-last-step');
    await guide.page.getByRole('button', { name: 'Let’s build my squad' }).click();
    await guide.page.getByRole('dialog').waitFor({ state: 'hidden' });
    await guide.page.reload(); await guide.page.getByRole('heading', { name: 'Arena Fantasy', exact: true }).waitFor();
    assert.equal(await guide.page.getByRole('dialog').count(), 0, 'Completed guide stays dismissed after reload.');
    await replay.click(); await guide.page.getByRole('dialog').waitFor();
    await guide.page.evaluate(() => history.back());
    await guide.page.getByRole('dialog').waitFor({ state: 'hidden' });
    assert.equal(new URL(guide.page.url()).pathname, '/fantasy', 'Browser Back dismisses guide before leaving the route.');
    guide.state.managerId = 'second-synthetic-manager';
    await guide.page.reload(); await guide.page.getByRole('dialog', { name: 'Your eye for the game. Your squad.' }).waitFor();
    await guide.page.keyboard.press('Escape');
    await healthy(guide, 'guide lifecycle'); assert.equal(guide.mutations.length, 0);
    console.log('PASS first-time guide: skip/replay/completion/persistence/account isolation/Back/Escape/focus');
  } finally { await guide.context.close(); }

  // Complete a budget-constrained squad and exercise explicit preview/write retry paths.
  const manage = await fixture(browser, { state: { failPreview: true, failSave: true } });
  try {
    await manage.page.goto(`${origin}/fantasy/${contestId}`);
    const review = () => manage.page.getByRole('button', { name: /Review (& save squad|changes)/ });
    await review().waitFor(); assert(await review().isDisabled());
    await manage.page.getByRole('button', { name: 'Select Arun', exact: true }).click();
    await manage.page.getByRole('button', { name: 'Select Bala', exact: true }).click();
    assert(await manage.page.getByRole('button', { name: 'Select Expensive Pick' }).isDisabled(), 'Over-budget selection is disabled.');
    assert(await manage.page.getByRole('button', { name: 'Select My own registration' }).isDisabled(), 'Self-selection is disabled.');
    await manage.page.getByRole('button', { name: 'Select Chandran', exact: true }).click();
    assert(await manage.page.getByRole('button', { name: 'Select Deepak' }).isDisabled(), 'Full squad cannot add another pick.');
    await manage.page.getByRole('button', { name: 'C 2× · Make Arun captain', exact: true }).click();
    await manage.page.getByRole('button', { name: 'VC · Make Bala vice-captain', exact: true }).click();
    await manage.page.getByLabel('Squad name', { exact: true }).fill(baseInput.name);
    await manage.page.getByRole('button', { name: 'Scout Arun' }).click();
    await manage.page.getByRole('dialog', { name: 'Arun', exact: true }).getByText('Hidden until lock', { exact: true }).waitFor();
    await manage.page.getByRole('button', { name: 'Back to market', exact: true }).click();
    await review().click(); await manage.page.getByRole('alert').filter({ hasText: 'Selection data changed' }).waitFor();
    assert.equal(manage.mutations.filter(item => item.path.endsWith('/squad/preview')).length, 1, 'Failed preview is never auto-replayed.');
    await review().click(); await manage.page.getByRole('dialog', { name: 'Ready for the round?' }).waitFor();
    await manage.page.getByRole('button', { name: 'Save squad', exact: true }).click();
    await manage.page.getByRole('alert').filter({ hasText: 'Another save changed' }).waitFor();
    assert.equal(manage.mutations.filter(item => item.method === 'PUT').length, 1, 'Ambiguous save is never auto-replayed.');
    await review().click(); await manage.page.getByRole('button', { name: 'Save squad', exact: true }).click();
    await manage.page.getByRole('status').filter({ hasText: 'Squad saved for' }).first().waitFor();
    assert.equal(manage.state.detail.myEntry.squads[0].budgetUsed, 100);
    manage.state.forcedPenalty = 4;
    await manage.page.getByRole('button', { name: 'Remove Chandran', exact: true }).first().click();
    await manage.page.getByRole('button', { name: 'Select Deepak', exact: true }).click();
    await review().click(); const confirm = manage.page.getByRole('dialog', { name: 'Ready for the round?' });
    await confirm.getByText('−4', { exact: true }).waitFor();
    await screenshot(manage.page, 'fantasy-transfer-review-390');
    await confirm.getByRole('button', { name: 'Save squad', exact: true }).click();
    await manage.page.getByRole('status').filter({ hasText: 'Squad saved for' }).first().waitFor();
    assert.equal(manage.state.detail.myEntry.squads[0].transferPenalty, 4);
    assert.deepEqual(manage.state.detail.myEntry.squads[0].assetIds, [id(1), id(2), id(4)]);
    await healthy(manage, 'squad/preview/save/transfer');
    console.log('PASS squad: exact budget, self/full/over-budget guard, captain/vice, scout, preview/save explicit retries, authoritative transfer deduction');
  } finally { await manage.context.close(); }

  // Locked round plus points and both leaderboard scopes.
  const lockedDetail = initialDetail();
  lockedDetail.rounds[0].status = 'LOCKED'; lockedDetail.rounds[0].lockedAt = '2026-12-03T14:00:00Z';
  lockedDetail.rounds[0].lastScoredAt = '2026-12-03T15:00:00Z'; lockedDetail.editableRoundId = null;
  const lockedSquad = squadFor(baseInput); lockedSquad.locked = true; lockedSquad.points = 64;
  lockedSquad.breakdown = [{ assetId: id(1), name: 'Arun', basePoints: 23, multiplier: 2, points: 46, appearances: 1, fixtures: [{ fixtureId, resultId: id(600), points: 23, explanation: 'Completion 2 + win 5 + goals 9 + clean sheet 4 + scoring bonus 3.' }] }];
  lockedDetail.myEntry = { id: id(500), name: baseInput.name, totalPoints: 64, squads: [lockedSquad] };
  lockedDetail.contest.joined = true; lockedDetail.contest.currentRound = lockedDetail.rounds[0];
  const locked = await fixture(browser, { detail: lockedDetail });
  try {
    await locked.page.goto(`${origin}/fantasy/${contestId}`);
    await locked.page.getByText('Selections locked', { exact: true }).waitFor();
    const managerCard = locked.page.getByRole('region', { name: 'Your fantasy manager card', exact: true });
    await managerCard.getByRole('heading', { name: user.player?.identity?.inGameName || user.fullName, exact: true }).waitFor();
    await managerCard.getByText(baseInput.name, { exact: true }).waitFor();
    await managerCard.getByText('Locked', { exact: true }).waitFor();
    await axe(locked.page, 'locked manager card and selection cards', 'main', true);
    assert.equal(await locked.page.getByRole('button', { name: /Review (& save squad|changes)/ }).count(), 0);
    assert(await locked.page.getByRole('button', { name: 'C 2× · Make Arun captain', exact: true }).isDisabled());
    await locked.page.getByRole('link', { name: 'Points & matches', exact: true }).click();
    await locked.page.getByText('Arun · Captain 2×', { exact: true }).click();
    await locked.page.getByText('Completion 2 + win 5 + goals 9 + clean sheet 4 + scoring bonus 3.', { exact: true }).waitFor();
    await locked.page.getByText('Arun vs Bala', { exact: true }).first().waitFor();
    await screenshot(locked.page, 'fantasy-points-390');
    await locked.page.getByRole('link', { name: 'Leaderboards', exact: true }).click();
    await locked.page.getByRole('table').waitFor();
    const leaders = locked.page.getByRole('region', { name: 'Leading fantasy managers', exact: true });
    await leaders.getByRole('heading', { name: 'Another Manager With A Long Name', exact: true }).waitFor();
    assert.equal(await leaders.locator('article').count(), 2, 'Only actual returned manager rows become cards.');
    assert(!(await leaders.innerText()).includes('Arun'), 'Other managers’ cards never disclose squad selections.');
    const standingsTable = locked.page.getByRole('region', { name: 'Fantasy standings table', exact: true });
    await standingsTable.focus(); await locked.page.keyboard.press('ArrowRight');
    await locked.page.waitForFunction(() => document.querySelector('[aria-label="Fantasy standings table"]').scrollLeft > 0);
    await axe(locked.page, 'verified manager standings cards', 'main', true);
    await screenshot(locked.page, 'fantasy-manager-standings-390');
    await locked.page.getByRole('button', { name: 'This round', exact: true }).click();
    await locked.page.getByRole('table').waitFor();
    assert(await locked.page.getByText(`${user.fullName} · You`, { exact: true }).isVisible());
    await healthy(locked, 'locked round + points + round/tournament boards'); assert.equal(locked.mutations.length, 0);
    console.log('PASS locked selections, fixture points explanation, tournament/round boards');
  } finally { await locked.context.close(); }

  const missingDetail = structuredClone(lockedDetail);
  const previousRoundId = id(205);
  missingDetail.rounds[0].number = 2; missingDetail.rounds[0].name = 'Next locked round'; missingDetail.rounds[0].squadSize = 2;
  missingDetail.rounds.unshift({ ...structuredClone(round), id: previousRoundId, number: 1, status: 'FINALIZED' });
  missingDetail.myEntry.squads[0].roundId = previousRoundId;
  const missing = await fixture(browser, { detail: missingDetail });
  try {
    await missing.page.goto(`${origin}/fantasy/${contestId}`);
    const card = missing.page.getByRole('region', { name: 'Your fantasy manager card', exact: true });
    await card.getByText('No squad saved', { exact: true }).waitFor();
    assert.deepEqual(await card.getByRole('definition').allTextContents(), ['—', '64']);
    assert.equal(await card.getByText('Not selected', { exact: true }).count(), 2);
    const pitch = missing.page.locator('[aria-label="Your fantasy selections"]');
    assert(!(await pitch.innerText()).includes('Arun'), 'An earlier squad must not appear as saved for a missing locked round.');
    assert.equal(missing.mutations.length, 0);
    await axe(missing.page, 'locked round with historical entry but no saved squad', 'main', true);
    console.log('PASS manager cards: real identity/points, private standings, no invented locked squad from previous picks');
  } finally { await missing.context.close(); }

  // Admin UI hides controls from players, then drives the actual draft/round/action contract.
  const denied = await fixture(browser);
  try {
    await denied.page.goto(`${origin}/fantasy/${contestId}#admin`);
    await denied.page.getByRole('heading', { name: 'Admin access is required' }).waitFor();
    assert.equal(await denied.page.getByRole('button', { name: 'Prepare round', exact: true }).count(), 0);
    await healthy(denied, 'admin denial'); assert.equal(denied.mutations.length, 0);
  } finally { await denied.context.close(); }
  const invalidPreset = await fixture(browser, { state: { admin: true } });
  try {
    await invalidPreset.page.goto(`${origin}/fantasy/admin?tournamentId=${id(999)}`);
    await invalidPreset.page.getByRole('heading', { name: 'Create a tournament contest', exact: true }).waitFor();
    assert.equal(await invalidPreset.page.getByRole('combobox', { name: /Official tournament/ }).inputValue(), '', 'An unauthorized query preset must not silently select a different tournament.');
    assert(await invalidPreset.page.getByRole('button', { name: 'Create draft contest', exact: true }).isDisabled());
    assert.equal(invalidPreset.mutations.length, 0);
  } finally { await invalidPreset.context.close(); }
  const admin = await fixture(browser, { width: 1280, state: { admin: true } });
  try {
    await admin.page.goto(`${origin}/fantasy/admin?tournamentId=${tournamentId}`);
    await admin.page.waitForFunction(expected => document.querySelector('select')?.value === expected, tournamentId);
    assert.equal(await admin.page.getByRole('combobox', { name: /Official tournament/ }).inputValue(), tournamentId, 'An authorized query preset selects its tournament.');
    assert.equal(await admin.page.getByLabel('Default squad size', { exact: true }).inputValue(), '5', 'The authorized Solo preset selects its mode default.');
    await admin.page.getByLabel('Default squad size', { exact: true }).fill('3');
    await admin.page.getByRole('button', { name: 'Create draft contest', exact: true }).click();
    await admin.page.getByRole('heading', { name: 'Fantasy control room', exact: true }).waitFor();
    await admin.page.getByRole('button', { name: 'Prepare round', exact: true }).click();
    await admin.page.getByLabel('Round name', { exact: true }).fill('Opening Stage');
    await admin.page.getByLabel('Selection deadline · local time', { exact: true }).fill('2099-12-03T20:30');
    await admin.page.getByRole('spinbutton', { name: /^Selections per squad/ }).fill('3');
    await admin.page.getByRole('checkbox', { name: /Arun vs Bala/ }).check();
    await admin.page.getByRole('button', { name: 'Save draft round', exact: true }).click();
    await admin.page.getByRole('button', { name: 'Edit draft', exact: true }).click();
    await admin.page.getByLabel('Round name', { exact: true }).fill('Confirmed Opening Stage');
    await admin.page.getByRole('button', { name: 'Save draft round', exact: true }).click();
    async function action(name) {
      await admin.page.getByRole('button', { name, exact: true }).first().click();
      const dialog = admin.page.getByRole('dialog', { name, exact: true });
      await dialog.getByLabel('Reason for the audit trail', { exact: true }).fill('Synthetic regression checks verified.');
      await dialog.getByRole('button', { name, exact: true }).click();
      await dialog.waitFor({ state: 'hidden' });
    }
    await action('Open contest'); await action('Pause contest'); await action('Resume contest');
    assert(await admin.page.getByRole('button', { name: 'Lock round', exact: true }).isDisabled(), 'Published deadline prevents an early lock.');
    admin.state.detail.rounds[0].deadlineAt = new Date(Date.now() - 60_000).toISOString();
    await admin.page.reload(); await admin.page.getByRole('heading', { name: 'Fantasy control room', exact: true }).waitFor();
    await action('Lock round');
    await admin.page.getByRole('button', { name: 'Reopen & extend deadline', exact: true }).click();
    await admin.page.getByRole('button', { name: '+6 hours', exact: true }).click();
    await admin.page.getByRole('button', { name: 'Reopen & save deadline', exact: true }).click();
    await admin.page.getByRole('status').filter({ hasText: 'reopened and deadline extended' }).waitFor();
    assert(await admin.page.getByRole('button', { name: 'Lock round', exact: true }).isDisabled(), 'Reopened round returns to OPEN with future deadline.');
    admin.state.detail.rounds[0].deadlineAt = new Date(Date.now() - 60_000).toISOString();
    await admin.page.reload(); await admin.page.getByRole('heading', { name: 'Fantasy control room', exact: true }).waitFor();
    await action('Lock round');
    await action('Recalculate points'); await action('Finalize round');
    await action('Recalculate points'); await action('Complete contest'); await action('Recalculate points');
    assert.equal(admin.state.detail.contest.status, 'COMPLETED');
    assert.equal(admin.state.detail.rounds[0].status, 'FINALIZED');
    assert.equal(admin.state.detail.rounds[0].name, 'Confirmed Opening Stage');
    assert(admin.mutations.some(item => item.method === 'PATCH'), 'Draft fixture/deadline form uses PATCH.');
    assert(admin.state.audit.length >= 9);
    assert.equal(await admin.page.getByRole('button', { name: 'Lock round', exact: true }).count(), 0);
    assert.equal(await admin.page.getByRole('button', { name: 'Finalize round', exact: true }).count(), 0);
    await screenshot(admin.page, 'fantasy-admin-1280');
    await healthy(admin, 'admin create/round/edit/actions/audit');
    console.log('PASS admin denial + create contest, draft round fixtures/deadline/edit, open/pause/resume/deadline lock/recalculate/finalize/complete/audit, finalized/completed corrections');
  } finally { await admin.context.close(); }

  // New management capabilities are additive: the earlier admin flow above
  // deliberately omits them to retain coverage against the previous API.
  for (const width of [320, 390, 768, 1280]) for (const mode of ['LIGHT', 'DARK']) {
    const draft = initialDetail(true);
    draft.contest.status = 'DRAFT'; draft.contest.currentRound = null;
    draft.rounds[0].status = 'DRAFT'; draft.editableRoundId = null;
    draft.management = { version: 'a'.repeat(64), canEditSettings: true, canDelete: true, deleteBlockedReason: null, deletableRoundIds: [roundId], publishBlockedReason: null };
    const f = await fixture(browser, { width, mode, detail: draft, state: { admin: true, manageableContests: [{ id: contestId, tournamentId, name: card.name, tournamentName: card.tournamentName, status: 'DRAFT' }] } });
    try {
      await f.page.goto(`${origin}/fantasy/admin?tournamentId=${tournamentId}`);
      await f.page.getByRole('heading', { name: 'Manage existing contests', exact: true }).waitFor();
      assert.equal(await f.page.getByRole('combobox', { name: /Official tournament/ }).inputValue(), '', 'An existing contest is managed instead of silently creating for another tournament.');
      assert(await f.page.getByRole('button', { name: 'Create draft contest', exact: true }).isDisabled());
      await f.page.getByRole('link', { name: 'Manage contest →', exact: true }).click();
      await f.page.getByRole('button', { name: 'Edit draft settings', exact: true }).click();
      assert(await f.page.getByRole('button', { name: 'Open contest', exact: true }).isDisabled(), 'Other lifecycle actions wait for the editor to close.');
      await healthy(f, `settings ${width}/${mode}`); await axe(f.page, `settings ${width}/${mode}`);
      if (width === 390 && mode === 'DARK') {
        await f.page.getByLabel('Contest name', { exact: true }).fill('Refined Fantasy Cup');
        await f.page.getByLabel('Reason for changing settings', { exact: true }).fill('Correct the draft before opening.');
        await f.page.getByRole('button', { name: 'Save draft settings', exact: true }).click();
        await f.page.getByRole('heading', { name: 'Refined Fantasy Cup', exact: true }).waitFor();
        await f.page.getByRole('button', { name: 'Delete draft round', exact: true }).click();
        const roundDialog = f.page.getByRole('dialog', { name: 'Delete draft round', exact: true });
        await roundDialog.getByLabel(/Type the exact name/).fill(draft.rounds[0].name);
        await roundDialog.getByLabel('Reason for the audit trail', { exact: true }).fill('Remove the unpublished draft.');
        await roundDialog.getByRole('button', { name: 'Delete draft round', exact: true }).click();
        await roundDialog.waitFor({ state: 'hidden' });
        await f.page.getByRole('heading', { name: 'Prepare the opening round', exact: true }).waitFor();
      } else await f.page.getByRole('button', { name: 'Close', exact: true }).click();
      await f.page.getByRole('button', { name: 'Delete empty contest', exact: true }).click();
      const dialog = f.page.getByRole('dialog', { name: 'Delete empty contest', exact: true });
      const confirm = dialog.getByRole('button', { name: 'Delete empty contest', exact: true });
      assert(await confirm.isDisabled());
      await dialog.getByLabel('Reason for the audit trail', { exact: true }).fill('Remove an unused fantasy contest.');
      await dialog.getByLabel(/Type the exact name/).fill('incorrect'); assert(await confirm.isDisabled());
      await dialog.getByLabel(/Type the exact name/).fill(f.state.detail.contest.name); assert(await confirm.isEnabled());
      await healthy(f, `delete confirmation ${width}/${mode}`); await axe(f.page, `delete confirmation ${width}/${mode}`, 'dialog', true);
      await screenshot(f.page, `fantasy-delete-${mode.toLowerCase()}-${width}`);
      if (width === 390 && mode === 'DARK') {
        f.state.failDelete = true; await confirm.click();
        await dialog.getByRole('alert').filter({ hasText: 'Contest changed' }).waitFor();
        assert.equal(f.mutations.filter(item => item.method === 'DELETE' && item.path.endsWith(contestId)).length, 1, 'A rejected delete is never replayed automatically.');
        assert.equal(await dialog.getByLabel(/Type the exact name/).inputValue(), 'Refined Fantasy Cup');
        await confirm.click(); await f.page.waitForURL('**/fantasy/admin');
        await f.page.getByRole('heading', { name: 'Create a tournament contest', exact: true }).waitFor();
        assert.equal(await f.page.getByRole('heading', { name: 'Manage existing contests', exact: true }).count(), 0, 'Deletion redirects to a freshly loaded contest list.');
      } else {
        const before = f.mutations.length; await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
        assert.equal(f.mutations.length, before, 'Cancelling the dialog performs no write.');
      }
      console.log(`PASS management ${width}px ${mode}: discovery, duplicate guard, editor interlock, typed delete, cancel/retry, axe`);
    } finally { await f.context.close(); }
  }

  const protectedDetail = initialDetail(true);
  protectedDetail.management = { version: 'b'.repeat(64), canEditSettings: false, canDelete: false, deleteBlockedReason: 'Managers have already joined. Cancel the contest to preserve their squads and points.', deletableRoundIds: [], publishBlockedReason: null };
  const protectedContest = await fixture(browser, { detail: protectedDetail, state: { admin: true } });
  try {
    await protectedContest.page.goto(`${origin}/fantasy/${contestId}#admin`);
    assert(await protectedContest.page.getByRole('button', { name: 'Delete empty contest', exact: true }).isDisabled());
    await protectedContest.page.getByText(protectedDetail.management.deleteBlockedReason, { exact: true }).waitFor();
    assert.equal(await protectedContest.page.getByRole('button', { name: 'Edit draft settings', exact: true }).count(), 0);
    assert.equal(protectedContest.mutations.length, 0);
  } finally { await protectedContest.context.close(); }

  const staleDetail = initialDetail(true); staleDetail.contest.status = 'DRAFT'; staleDetail.contest.currentRound = null;
  staleDetail.rounds[0].status = 'DRAFT'; staleDetail.editableRoundId = null;
  staleDetail.management = { version: 'a'.repeat(64), canEditSettings: true, canDelete: true, deleteBlockedReason: null, deletableRoundIds: [roundId], publishBlockedReason: null };
  const stale = await fixture(browser, { detail: staleDetail, state: { admin: true } });
  try {
    await stale.page.goto(`${origin}/fantasy/${contestId}#admin`);
    async function otherAdminUpdate(version, budget) {
      stale.state.detail.management.version = version.repeat(64); stale.state.detail.contest.budget = budget;
      await stale.page.waitForFunction(() => document.querySelector('button[aria-label="Refresh app"]')?.disabled === false);
      const read = stale.page.waitForResponse(response => new URL(response.url()).pathname === `/api/fantasy/contests/${contestId}` && response.request().method() === 'GET');
      await stale.page.locator('button[aria-label="Refresh app"]').evaluate(button => button.click()); await read;
      await stale.page.getByText(`${budget}M`, { exact: true }).waitFor();
    }
    await stale.page.getByRole('button', { name: 'Edit draft settings', exact: true }).click();
    await stale.page.getByLabel('Virtual budget · M', { exact: true }).fill('105');
    await stale.page.getByLabel('Reason for changing settings', { exact: true }).fill('An unsaved local settings edit.');
    await otherAdminUpdate('b', 120);
    assert.equal(await stale.page.getByLabel('Virtual budget · M', { exact: true }).inputValue(), '105', 'A background refresh preserves unsaved values.');
    await stale.page.getByRole('button', { name: 'Save draft settings', exact: true }).click();
    await stale.page.getByRole('alert').filter({ hasText: 'Contest changed.' }).waitFor();
    assert.equal(stale.state.detail.contest.budget, 120, 'The original version rejects an editor opened before another admin changed settings.');
    await stale.page.getByRole('button', { name: 'Close', exact: true }).click();
    await stale.page.getByRole('button', { name: 'Edit draft', exact: true }).click();
    await stale.page.getByLabel('Round name', { exact: true }).fill('Unsaved local round');
    stale.state.detail.rounds[0].name = 'Other organiser round'; await otherAdminUpdate('c', 125);
    await stale.page.getByRole('button', { name: 'Save draft round', exact: true }).click();
    await stale.page.getByRole('alert').filter({ hasText: 'Contest changed.' }).waitFor();
    assert.equal(stale.state.detail.rounds[0].name, 'Other organiser round');
    assert.equal(await stale.page.getByLabel('Round name', { exact: true }).inputValue(), 'Unsaved local round');
    await stale.page.getByRole('button', { name: 'Close', exact: true }).click();
    await stale.page.getByRole('button', { name: 'Delete empty contest', exact: true }).click();
    const dialog = stale.page.getByRole('dialog', { name: 'Delete empty contest', exact: true });
    await dialog.getByLabel(/Type the exact name/).fill(stale.state.detail.contest.name);
    await dialog.getByLabel('Reason for the audit trail', { exact: true }).fill('Review before deleting this contest.');
    await otherAdminUpdate('d', 130);
    await dialog.getByRole('button', { name: 'Delete empty contest', exact: true }).click();
    await dialog.getByRole('alert').filter({ hasText: 'Contest changed.' }).waitFor();
    assert(!stale.state.deleted, 'An open confirmation retains the version the organiser actually reviewed.');
    assert.equal(stale.mutations.length, 3, 'Background reads never replay the rejected writes.');
    console.log('PASS stale admin state: settings, round editor and destructive confirmation retain their reviewed versions across background refresh');
  } finally { await stale.context.close(); }

  for (const width of [320, 390, 768, 1280]) for (const mode of ['LIGHT', 'DARK']) {
    const f = await fixture(browser, { width, mode, detail: structuredClone(lockedDetail) });
    try {
      await f.page.goto(`${origin}/fantasy`); await f.page.getByRole('heading', { name: 'Pick your arena', exact: true }).waitFor();
      const heroContrast = await f.page.evaluate(() => {
        const hero = document.querySelector('[aria-label="Your next fantasy action"]');
        const luminance = color => color.match(/[\d.]+/g).slice(0, 3).map(Number).map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, index) => sum + value * [.2126, .7152, .0722][index], 0);
        const foreground = luminance(getComputedStyle(hero.querySelector('h2')).color), background = luminance(getComputedStyle(hero).backgroundColor);
        return (Math.max(foreground, background) + .05) / (Math.min(foreground, background) + .05);
      });
      assert(heroContrast >= 4.5, `Hero heading contrast must remain readable over the matchday background: ${heroContrast}`);
      await healthy(f, `home ${width}/${mode}`); await axe(f.page, `home ${width}/${mode}`);
      await screenshot(f.page, `fantasy-home-${mode.toLowerCase()}-${width}`);
      await f.page.getByRole('button', { name: 'How to play', exact: true }).click();
      await f.page.getByRole('dialog').waitFor();
      await f.page.getByRole('button', { name: 'Next', exact: true }).click();
      await f.page.getByRole('button', { name: 'Next', exact: true }).click();
      await f.page.getByRole('heading', { name: 'Choose who leads', exact: true }).waitFor();
      await healthy(f, `guide ${width}/${mode}`); await axe(f.page, `guide ${width}/${mode}`, 'dialog');
      await screenshot(f.page, `fantasy-guide-${mode.toLowerCase()}-${width}`);
      await f.page.keyboard.press('Escape'); await f.page.getByRole('dialog').waitFor({ state: 'hidden' });
      await f.page.goto(`${origin}/fantasy/${contestId}`); await f.page.getByText('Selections locked', { exact: true }).waitFor();
      await healthy(f, `squad ${width}/${mode}`); await axe(f.page, `squad ${width}/${mode}`);
      assert.equal(await f.page.evaluate(() => document.getAnimations().length), 0, 'Reduced motion disables fantasy transitions.');
      await screenshot(f.page, `fantasy-squad-${mode.toLowerCase()}-${width}`);
      assert.equal(f.mutations.length, 0);
      console.log(`PASS ${width}px ${mode}: hub/guide/squad layout, axe serious/critical, reduced motion`);
    } finally { await f.context.close(); }
  }
  const clubDetail = initialDetail(); clubDetail.myEntry = { id: id(500), name: baseInput.name, totalPoints: 0, squads: [squadFor(baseInput)] }; clubDetail.contest.joined = true;
  for (const theme of ['CLASSIC_BLUE', 'CITY_SKY', 'LONDON_RED', 'MERSEY_RED', 'MADRID_ROYAL', 'CATALAN_NIGHTS', 'MUNICH_RED', 'PARIS_NIGHT', 'MILAN_BLUE', 'MILAN_RED', 'TURIN_MONO']) for (const mode of ['LIGHT', 'DARK']) {
    const club = await fixture(browser, { width: 390, theme, mode, detail: structuredClone(clubDetail) });
    try {
      await club.page.goto(`${origin}/fantasy/${contestId}`); await club.page.getByRole('button', { name: 'Review changes', exact: true }).waitFor();
      await healthy(club, `${theme} ${mode} 390`); await axe(club.page, `${theme} ${mode} 390`);
      await screenshot(club.page, `fantasy-squad-${theme.toLowerCase().replaceAll('_', '-')}-${mode.toLowerCase()}-390`);
      assert.equal(club.mutations.length, 0);
      console.log(`PASS ${theme} ${mode} 390px: editable squad, layout, axe serious/critical`);
    } finally { await club.context.close(); }
  }
  const motion = await fixture(browser, { seen: false, reducedMotion: 'no-preference' });
  try {
    await motion.page.goto(`${origin}/fantasy`); await motion.page.getByRole('dialog').waitFor();
    await motion.page.getByRole('button', { name: 'Next', exact: true }).click();
    const guideMotion = await motion.page.evaluate(() => {
      const step = document.querySelector('[class*="guideStep"]');
      return { duration: getComputedStyle(step).animationDuration, iterations: getComputedStyle(step).animationIterationCount };
    });
    assert.deepEqual(guideMotion, { duration: '0.22s', iterations: '1' }, 'The guide uses a finite 220ms transition.');
    assert(await motion.page.getByRole('button', { name: 'Next', exact: true }).isEnabled(), 'Guide actions remain usable during motion.');
    await motion.page.keyboard.press('Escape'); await motion.page.getByRole('dialog').waitFor({ state: 'hidden' });
    await motion.page.goto(`${origin}/fantasy/${contestId}`); await motion.page.getByRole('button', { name: 'Select Arun', exact: true }).click();
    const pickMotion = await motion.page.evaluate(() => getComputedStyle(document.querySelector('[aria-label="Your fantasy selections"] > div')).animationDuration);
    assert.equal(pickMotion, '0.18s', 'Selection feedback uses a finite 180ms transition.');
    await healthy(motion, 'standard motion');
    console.log('PASS standard motion: finite 220ms guide/180ms pick feedback, available controls, no continuous animation');
  } finally { await motion.context.close(); }

  const normalPlayersDetail = initialDetail();
  normalPlayersDetail.rules = { ...normalPlayersDetail.rules, selectionMode: 'PLAYERS', enforcePositions: false, maxPlayersPerClub: 2 };
  normalPlayersDetail.contest.mode = 'TEAM';
  normalPlayersDetail.rounds[0].squadSize = 5;
  normalPlayersDetail.formation = null;
  normalPlayersDetail.maxPlayersPerClub = 2;
  normalPlayersDetail.market = [
    { id: id(601), registrationId: id(701), name: 'Vini', imageUrl: null, clubName: 'Real Madrid', clubLogoUrl: null, memberNames: ['Vini'], price: 20, previousPrice: 19, rating: 88, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WWWWW', matches: 10, winRate: 80, goalsPerMatch: 2.1, concededPerMatch: 0.7, cleanSheetRate: 40, selectionPercentage: null, points: 0, upcomingOpponent: 'Barcelona' },
    { id: id(602), registrationId: id(701), name: 'Jude', imageUrl: null, clubName: 'Real Madrid', clubLogoUrl: null, memberNames: ['Jude'], price: 18, previousPrice: 18, rating: 85, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WDWWW', matches: 10, winRate: 70, goalsPerMatch: 1.7, concededPerMatch: 0.8, cleanSheetRate: 30, selectionPercentage: null, points: 0, upcomingOpponent: 'Barcelona' },
    { id: id(603), registrationId: id(701), name: 'Kylian', imageUrl: null, clubName: 'Real Madrid', clubLogoUrl: null, memberNames: ['Kylian'], price: 22, previousPrice: 21, rating: 90, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WWWWW', matches: 10, winRate: 85, goalsPerMatch: 2.4, concededPerMatch: 0.7, cleanSheetRate: 40, selectionPercentage: null, points: 0, upcomingOpponent: 'Barcelona' },
    { id: id(604), registrationId: id(702), name: 'Lamine', imageUrl: null, clubName: 'Barcelona', clubLogoUrl: null, memberNames: ['Lamine'], price: 19, previousPrice: 18, rating: 86, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WWWDW', matches: 10, winRate: 75, goalsPerMatch: 1.8, concededPerMatch: 0.9, cleanSheetRate: 30, selectionPercentage: null, points: 0, upcomingOpponent: 'Real Madrid' },
    { id: id(605), registrationId: id(703), name: 'Saka', imageUrl: null, clubName: 'Arsenal', clubLogoUrl: null, memberNames: ['Saka'], price: 16, previousPrice: 16, rating: 82, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WDWDW', matches: 8, winRate: 63, goalsPerMatch: 1.5, concededPerMatch: 1.0, cleanSheetRate: 25, selectionPercentage: null, points: 0, upcomingOpponent: 'Liverpool' },
    { id: id(606), registrationId: id(704), name: 'Salah', imageUrl: null, clubName: 'Liverpool', clubLogoUrl: null, memberNames: ['Salah'], price: 17, previousPrice: 16, rating: 84, provisional: false, available: true, selectable: true, unavailableReason: null, form: 'WWWWL', matches: 9, winRate: 72, goalsPerMatch: 1.9, concededPerMatch: 1.0, cleanSheetRate: 22, selectionPercentage: null, points: 0, upcomingOpponent: 'Arsenal' },
  ];
  const playersMode = await fixture(browser, { width: 390, detail: normalPlayersDetail });
  try {
    await playersMode.page.goto(`${origin}/fantasy/${contestId}`);
    await playersMode.page.getByText('Max 2 per club', { exact: true }).waitFor();
    assert.equal(await playersMode.page.getByRole('group', { name: 'Filter by position', exact: true }).count(), 0, 'Normal Players mode hides GK/DEF/MID/FWD position tabs.');
    assert.equal(await playersMode.page.locator('[aria-label="Your fantasy selections"][data-compact="true"]').count(), 1, 'Normal Players mode uses compact symmetric 3-column pitch.');
    await playersMode.page.getByRole('button', { name: 'Select Vini', exact: true }).click();
    await playersMode.page.getByRole('button', { name: 'Select Jude', exact: true }).click();
    assert.equal(await playersMode.page.getByRole('button', { name: 'Select Kylian', exact: true }).isDisabled(), true, '3rd player from same club is disabled at maxPlayersPerClub=2.');
    await playersMode.page.getByText('Max 2 from Real Madrid', { exact: true }).waitFor();
    await healthy(playersMode, 'normal players club cap 390');
    await axe(playersMode.page, 'normal players club cap 390');
    console.log('PASS Normal Players Option 1: no GK/DEF/MID/FWD split, compact 3-col pitch, max 2 per club enforced cleanly');
  } finally { await playersMode.context.close(); }

  const disabled = await fixture(browser, { state: { enabled: false } });
  try { await disabled.page.goto(`${origin}/fantasy`); await disabled.page.getByRole('heading', { name: 'Arena Fantasy is not available yet', exact: true }).waitFor(); assert.equal(await disabled.page.getByRole('button', { name: 'How to play', exact: true }).count(), 0); assert.equal(disabled.mutations.length, 0); await healthy(disabled, 'feature flag off'); } finally { await disabled.context.close(); }
  console.log('PASS feature flag off: clear unavailable state, no guide or writes');
  writeFileSync(join(output, 'report.json'), JSON.stringify({ origin, accessibilityChecks, screenshots }, null, 2));
  console.log(`Fantasy regression complete. ${accessibilityChecks.length} axe scans; ${screenshots.length} screenshots. Evidence: ${output}`);
} finally { await browser.close(); }
