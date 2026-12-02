import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { createUiContext, career, checkLayout } from './phase-ui-harness.mjs';
import { designCareer } from './performance-design-fixtures.mjs';

const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
const output = process.env.SMOKE_OUTPUT || '.cache/player-performance';
const browser = await chromium.launch({ headless: true, ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ['--no-sandbox'] });
await mkdir(output, { recursive: true });
const date = offset => { const day = new Date(); day.setDate(day.getDate() - offset); day.setHours(0, 0, 0, 0); return day.toISOString(); };
const history = [
  { id: 'loss', confirmedAt: date(1), outcome: 'L', teamGoalsFor: 0, teamGoalsAgainst: 3 },
  { id: 'win', confirmedAt: date(2), outcome: 'W', teamGoalsFor: 3, teamGoalsAgainst: 0 },
  { id: 'draw', confirmedAt: date(2), outcome: 'D', teamGoalsFor: 1, teamGoalsAgainst: 1 },
  { id: 'older', confirmedAt: date(40), outcome: 'W', teamGoalsFor: 2, teamGoalsAgainst: 1 },
];
let passed = 0;
try {
  for (const width of [320, 390, 768, 1280]) for (const mode of ['LIGHT', 'DARK']) {
    let empty = false;
    const f = await createUiContext(browser, { width, direct: true, native: width < 500, mode, overrides: {
      '/api/players/me/career': (route, headers) => route.fulfill({ headers, json: { success: true, data: { ...career, matchHistory: empty ? [] : history }, error: null } }),
    } });
    try {
      await f.page.goto(origin + '/career');
      const preview = f.page.getByRole('region', { name: 'Performance over time', exact: true });
      await preview.waitFor();
      assert((await preview.boundingBox()).height < 260, 'Career preview remains compact');
      assert.equal(await f.page.getByRole('group', { name: 'Performance metric', exact: true }).count(), 0, 'Full analytics no longer interrupts the overview');
      await f.page.getByRole('link', { name: 'View performance', exact: true }).click();
      await f.page.waitForURL(url => url.pathname === '/career/performance');
      const heading = f.page.getByRole('heading', { name: 'Performance trend', exact: true });
      await heading.waitFor();
      for (const button of await f.page.getByRole('group', { name: 'Match history range' }).getByRole('button').all()) {
        assert((await button.boundingBox()).height <= 50, 'Match-range labels stay on one line');
        assert.equal(await button.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, 'Match-range text is not clipped');
      }
      const section = heading.locator('xpath=ancestor::section[1]');
      const chart = f.page.getByRole('group', { name: 'Interactive performance chart', exact: true });
      const dates = f.page.getByLabel('Inspect match');
      assert.equal(await dates.locator('option').count(), 4, 'Same-day matches are separate points');
      await section.getByRole('status').filter({ hasText: 'Match 4 · Loss' }).waitFor();
      assert.match(await section.innerText(), /19.4 pts down from Match 3/);
      await dates.selectOption({ index: 0 });
      assert.match(await section.getByRole('status').innerText(), /Match 1 · Win/);
      await chart.focus(); await f.page.keyboard.press('End');
      assert.equal(await dates.inputValue(), await dates.locator('option').last().getAttribute('value'));
      await f.page.keyboard.press('ArrowLeft');
      assert.equal(await dates.inputValue(), await dates.locator('option').nth(2).getAttribute('value'));
      await f.page.getByRole('group', { name: 'Match history range' }).getByRole('button', { name: 'Last 5 matches', exact: true }).click();
      assert.equal(await dates.locator('option').count(), 4);
      await f.page.getByRole('group', { name: 'Performance metric', exact: true }).getByRole('button', { name: 'Team goal balance', exact: true }).click();
      await f.page.getByRole('img', { name: 'Team goal balance by match', exact: true }).waitFor();
      assert.match(await section.innerText(), /DUO \/ TEAM uses team-side goals/);
      assert.equal(await chart.evaluate(el => el.scrollWidth > el.clientWidth + 1), false, 'Whole chart fits without horizontal scrolling');
      const headingId = await heading.getAttribute('id');
      const accessibility = await new AxeBuilder({ page: f.page }).include(`section[aria-labelledby="${headingId}"]`).analyze();
      assert.deepEqual(accessibility.violations.map(v => ({ id: v.id, impact: v.impact, targets: v.nodes.map(node => node.target) })), [], 'Performance panel accessibility');
      await checkLayout(f.page, `performance ${width} ${mode}`);
      await f.page.screenshot({ path: `${output}/performance-${width}-${mode.toLowerCase()}.png`, fullPage: true });
      empty = true; await f.page.reload();
      await f.page.getByText('No verified matches yet', { exact: true }).waitFor();
      await checkLayout(f.page, `empty performance ${width} ${mode}`);
      assert.deepEqual(f.errors, []); assert.deepEqual(f.mutations, []);
      console.log(`PASS ${width}px ${mode}: compact preview, match sequence, metrics, keyboard, range, empty, axe, no chart scroll`); passed++;
    } finally { await f.context.close(); }
  }
  for (const state of ['dense', 'single', 'missing', 'representative']) {
    const matches = state === 'representative' ? designCareer.matchHistory : state === 'dense' ? Array.from({ length: 100 }, (_, index) => ({ ...history[index % 4], id: 'dense-' + index, confirmedAt: date(index + 1) })) : state === 'single' ? history.slice(0, 1) : history.map(({ teamGoalsFor, teamGoalsAgainst, ...match }) => match);
    const f = await createUiContext(browser, { width: 320, direct: true, mode: 'DARK', overrides: { '/api/players/me/career': { ...career, matchHistory: matches } } });
    try {
      await f.page.goto(origin + '/career/performance');
      await f.page.getByRole('heading', { name: 'Performance trend', exact: true }).waitFor();
      await f.page.getByRole('button', { name: 'All available matches', exact: true }).click();
      const dates = f.page.getByLabel('Inspect match');
      if (state === 'dense') assert.equal(await dates.locator('option').count(), 100);
      if (state === 'representative') assert.equal(await dates.locator('option').count(), 24, 'Every result remains its own point');
      if (state === 'single') await f.page.getByText('Your first available verified match', { exact: true }).waitFor();
      if (state === 'missing') {
        await f.page.getByRole('button', { name: 'Team goal balance', exact: true }).click();
        await f.page.getByText('Score unavailable', { exact: true }).waitFor();
      }
      await checkLayout(f.page, `performance ${state}`);
      assert.equal(await f.page.getByRole('group', { name: 'Interactive performance chart', exact: true }).evaluate(el => el.scrollWidth > el.clientWidth + 1), false);
      assert.deepEqual(f.errors, []); passed++; console.log(`PASS ${state}: available history stays accurate and fits 320px`);
    } finally { await f.context.close(); }
  }
  console.log(JSON.stringify({ passed }));
} finally { await browser.close(); }
