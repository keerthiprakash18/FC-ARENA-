import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createUiContext, career, user, checkLayout } from './phase-ui-harness.mjs';
import { phaseData } from './phase-ui-fixtures.mjs';

const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
const browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
const cup = { ...phaseData['/api/tournaments/phase3'].tournament, status: 'ACTIVE', leagueId: 'phase3', leagueName: 'Arena League' };
const fixture = { id: 'home-fixture', sequence: 1, matchday: 1, roundName: 'MATCHDAY 1', status: 'SCHEDULED',
  scheduledAt: new Date(Date.now() + 86400000).toISOString(), tournamentId: 'phase3', tournamentName: cup.name,
  leagueId: 'phase3', leagueName: 'Arena League', match: { id: 'phase3', status: 'SCHEDULED' },
  home: { id: 'home', entryName: 'Home Club', members: [{ id: user.id, fullName: user.fullName, inGameName: 'Player One' }] },
  away: { id: 'away', entryName: 'Away Club', members: [{ id: 'opponent', fullName: 'Away Player', inGameName: 'Away FC' }] } };

async function contextFor(width, mode, scenario = 'empty', reducedMotion = 'reduce') {
  const active = ['active', 'hidden', 'unscheduled'].includes(scenario);
  const noProfile = scenario === 'profile';
  let reads = 0;
  const nonBirthdayDob = new Date().getUTCMonth() === 0 ? '1995-06-15' : '1995-01-01';
  const currentUser = noProfile
    ? { ...user, dateOfBirth: nonBirthdayDob, player: { ...user.player, identity: null } }
    : { ...user, dateOfBirth: nonBirthdayDob };
  const nextFixture = scenario === 'unscheduled'
    ? { ...fixture, scheduledAt: null, status: 'UNSCHEDULED', match: { ...fixture.match, status: 'UNSCHEDULED' } }
    : fixture;
  const data = { career: noProfile ? { ...career, profile: { ...career.profile, identity: null } } : career,
    memberships: active ? phaseData['/api/leagues/my'].leagues : [], tournaments: active ? [cup] : [], fixtures: active ? [nextFixture] : [] };
  const result = await createUiContext(browser, { width, mode, reducedMotion, direct: true, native: width < 500,
    overrides: {
      '/api/auth/me': { user: currentUser },
      '/api/players/opponent/whatsapp': (route, headers) => {
        assert.equal(new URL(route.request().url()).searchParams.get('fixtureId'), fixture.id);
        return route.fulfill({ headers, json: { success: true, data: { available: false, url: null }, error: null } });
      },
      '/api/auth/preferences/dashboard': { preferences: { hiddenSections: scenario === 'hidden'
        ? ['nextMatch', 'league', 'activeTournament', 'stats', 'quickActions', 'activity'] : [] } },
      '/api/players/me/dashboard': (route, headers) => {
        reads++;
        return route.fulfill({ headers, json: { success: true, data, error: null } });
      },
    }, onMutation: (route, headers) => {
      assert.equal(new URL(route.request().url()).pathname, '/api/telemetry/web-vitals');
      return route.fulfill({ status: 204, headers });
    },
  });
  return { ...result, reads: () => reads };
}

try {
  for (const width of [320, 390, 1280]) for (const mode of ['LIGHT', 'DARK']) {
    const f = await contextFor(width, mode);
    try {
      await f.page.goto(origin + '/dashboard');
      const action = f.page.locator('.premium-home-hero').getByRole('link', { name: /Join a League/ });
      await action.waitFor();
      assert.equal(await action.getAttribute('href'), '/leagues');
      const button = await action.boundingBox();
      assert(button.height >= 44 && button.y + button.height < 778, 'First action must be visible above mobile navigation');
      assert.equal(await f.page.locator('.fc-main .theme-primary-button').count(), 1, 'Empty Home has one clear primary action');
      assert.equal(await f.page.locator('.home-empty-row').count(), 3, 'Empty competition information remains available in three compact rows');
      assert.equal(await f.page.locator('.fc-next-match-panel,.fc-league-panel,.fc-tournament-panel').count(), 0);
      if (width < 500) {
        const height = await f.page.evaluate(() => document.documentElement.scrollHeight);
        assert(height < 1750, `Empty mobile Home should fit a compact reading flow: ${height}`);
        const hero = await f.page.locator('.premium-home-hero').boundingBox();
        assert(hero.height < 285, `Welcome should not dominate the first screen: ${hero.height}`);
      }
      assert.equal(await f.page.locator('.home-core-actions > a').count(), 4);
      const tools = f.page.locator('.home-more-tools');
      assert.equal(await tools.getByRole('link', { name: /Awards/ }).count(), 0);
      await tools.locator('summary').focus(); await f.page.keyboard.press('Enter');
      await tools.getByRole('link', { name: /Awards/ }).waitFor();
      assert.equal(await tools.getByRole('link', { name: /League War/ }).getAttribute('href'), '/league-war');
      assert.equal(await tools.getByRole('link', { name: /Update Profile/ }).getAttribute('href'), '/profile');
      const before = f.reads();
      await f.page.evaluate(() => window.dispatchEvent(new Event('focus')));
      await f.page.waitForTimeout(300);
      assert(f.reads() <= before + 1, 'Foreground refresh must not fan out into duplicate dashboard reads');
      assert.equal(await tools.getAttribute('open'), '', 'A background refresh preserves expanded tools');
      await tools.locator('summary').focus(); await f.page.keyboard.press('Enter');

      const onboarding = f.page.getByRole('region', { name: 'Getting started', exact: true });
      const steps = onboarding.locator('nav');
      assert.equal(await steps.isVisible(), false, 'Getting-started detail is initially compact');
      await onboarding.locator('summary').focus(); await f.page.keyboard.press('Enter');
      assert.equal(await steps.getByRole('link').count(), 3);
      await onboarding.getByRole('button', { name: 'Dismiss', exact: true }).click();
      assert.equal(await f.page.evaluate(() => localStorage.getItem('fc-onboarding:phase3')), 'dismissed');
      await f.page.reload(); await action.waitFor();
      assert.equal(await f.page.getByRole('region', { name: 'Getting started', exact: true }).count(), 0);
      await checkLayout(f.page, `Home ${width}px ${mode}`); assert.deepEqual(f.errors, []);
      console.log(`PASS ${width}px ${mode}: compact empty Home, one leading action, keyboard disclosures and persisted dismissal`);
    } finally { await f.context.close(); }
  }

  for (const width of [320, 390, 1280]) {
    const f = await contextFor(width, 'DARK', 'active', width === 1280 ? 'no-preference' : 'reduce');
    try {
      await f.page.goto(origin + '/dashboard');
      const match = f.page.locator('.fc-next-match-panel');
      const action = match.getByRole('link', { name: /^View Match/ }); await action.waitFor();
      const hero = f.page.locator('.premium-home-hero');
      const overview = hero.getByLabel('Overall career overview');
      await overview.waitFor();
      assert.deepEqual(await overview.locator('dd').allTextContents(), ['4', '50%', '6', '0']);
      assert.deepEqual(await overview.locator('dt').allTextContents(), ['Matches', 'Win rate', 'Goals', 'Achievements']);
      const achievementLabel = overview.locator('dt').filter({ hasText: /^Achievements$/ });
      assert.equal(await achievementLabel.count(), 1);
      const labelLayout = await achievementLabel.evaluate(element => {
        const range = document.createRange(); range.selectNodeContents(element);
        return { lines: range.getClientRects().length, fits: element.scrollWidth <= element.clientWidth + 1 };
      });
      assert.deepEqual(labelLayout, { lines: 1, fits: true }, 'Achievements must not break midword or overflow');
      assert.equal(await overview.getByRole('link', { name: /Full stats/ }).getAttribute('href'), '/career');
      assert.equal(await overview.getByLabel('2 wins, 1 draws, 1 losses').count(), 1);
      assert.equal(await f.page.locator('.home-hero-career').count(), 1);
      assert.equal(await hero.getByText(/Home Club|Away Club/).count(), 0);
      assert.equal(await action.getAttribute('href'), '/matches/phase3');
      assert.equal(await f.page.locator('.premium-home-hero .theme-primary-button').count(), 0, 'The real match keeps the primary action');
      const jump = f.page.getByRole('link', { name: /See match details/ });
      assert.equal(await jump.getAttribute('href'), '#dashboard-next-match');
      const metrics = await action.boundingBox();
      if (width === 390) assert(metrics.y + metrics.height < 778, 'The next-match action must be in the first mobile screen');
      await jump.click();
      const target = await f.page.locator('#dashboard-next-match').boundingBox();
      const header = await f.page.locator('.theme-top-header').boundingBox();
      assert(target.y >= header.y + header.height - 1, 'Sticky header must not hide the next-match anchor');
      await match.getByRole('button', { name: 'View players representing Away Club' }).click();
      await f.page.getByRole('dialog').getByText('Away Player', { exact: true }).waitFor();
      await f.page.getByRole('dialog').getByText('WhatsApp contact not shared with you').waitFor();
      await f.page.keyboard.press('Escape');
      assert.equal(await f.page.locator('.home-empty-row').count(), 0);
      await checkLayout(f.page, `Active Home ${width}px`); assert.deepEqual(f.errors, []);
      console.log(`PASS ${width}px: match action, opponent details and header-safe jump remain accessible`);
    } finally { await f.context.close(); }
  }

  const unscheduled = await contextFor(390, 'LIGHT', 'unscheduled');
  try {
    await unscheduled.page.goto(origin + '/dashboard');
    const hero = unscheduled.page.locator('.premium-home-hero');
    const overview = hero.getByLabel('Overall career overview');
    await unscheduled.page.locator('#dashboard-next-match').getByRole('heading', { name: 'Fixture Ready' }).waitFor();
    await overview.waitFor();
    assert.equal(await hero.getByText('Fixture Ready', { exact: true }).count(), 0);
    assert.equal(await unscheduled.page.getByText('Fixture Ready', { exact: true }).count(), 1);
    assert.equal(await overview.evaluate(element => getComputedStyle(element).animationName), 'none');
    assert.deepEqual(unscheduled.errors, []);
    console.log('PASS unscheduled: Fixture Ready appears only in the match card and the career overview respects reduced motion');
  } finally { await unscheduled.context.close(); }

  for (const scenario of ['profile', 'hidden']) {
    const f = await contextFor(390, 'LIGHT', scenario);
    try {
      await f.page.goto(origin + '/dashboard');
      const action = f.page.locator('.premium-home-hero').getByRole('link', { name: scenario === 'profile' ? /Complete Profile/ : /Open Match Centre/ });
      await action.waitFor(); assert.equal(await action.getAttribute('href'), scenario === 'profile' ? '/profile' : '/matches/phase3');
      if (scenario === 'hidden') {
        assert.equal(await f.page.locator('.fc-next-match-panel,.fc-league-panel,.fc-tournament-panel,.home-empty-row').count(), 0);
        assert.equal(await f.page.locator('.home-hero-career').isVisible(), false);
        assert.equal(await f.page.locator('.fc-quick-actions-panel').isVisible(), false);
        assert.equal(await f.page.locator('.fc-activity-panel').isVisible(), false);
      }
      assert.deepEqual(f.errors, []); await checkLayout(f.page, scenario);
      console.log(`PASS ${scenario}: the right next action and saved section preferences are respected`);
    } finally { await f.context.close(); }
  }
} finally { await browser.close(); }
