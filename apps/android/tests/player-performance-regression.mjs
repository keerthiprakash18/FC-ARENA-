import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import AxeBuilder from '@axe-core/playwright';
import { mkdir } from 'node:fs/promises';
import { createUiContext, career, checkLayout } from './phase-ui-harness.mjs';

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
      const heading = f.page.getByRole('heading', { name: 'Player performance', exact: true });
      await heading.waitFor();
      const section = heading.locator('xpath=ancestor::section[1]');
      const chart = f.page.getByRole('group', { name: 'Form score by confirmation date', exact: true });
      assert.equal(await chart.getByRole('button').count(), 2);
      await section.getByRole('status').filter({ hasText: '1 verified match' }).waitFor();
      assert.match(await section.innerText(), /66.7 percentage points down/);
      await f.page.getByLabel('Inspect a performance date').selectOption({ index: 0 });
      assert.match(await section.innerText(), /2 verified matches · 1 wins · 1 draws · 0 losses/);
      const latestPoint = chart.getByRole('button').last();
      await latestPoint.focus(); await f.page.keyboard.press('Enter');
      assert.equal(await latestPoint.getAttribute('aria-pressed'), 'true');
      await f.page.getByRole('group', { name: 'Performance date range' }).getByRole('button', { name: '90 days', exact: true }).click();
      assert.equal(await chart.getByRole('button').count(), 3);
      await f.page.getByLabel('Performance metric', { exact: true }).selectOption('goalBalance');
      await f.page.getByRole('group', { name: 'Team goal balance by confirmation date', exact: true }).waitFor();
      assert.match(await section.innerText(), /Includes team totals in DUO \/ TEAM/);
      const headingId = await heading.getAttribute('id');
      const accessibility = await new AxeBuilder({ page: f.page }).include(`section[aria-labelledby="${headingId}"]`).analyze();
      assert.deepEqual(accessibility.violations.map(v => ({ id: v.id, impact: v.impact })), [], 'Performance panel accessibility');
      await checkLayout(f.page, `performance ${width} ${mode}`);
      await f.page.screenshot({ path: `${output}/performance-${width}-${mode.toLowerCase()}.png`, fullPage: true });
      empty = true; await f.page.reload();
      await f.page.getByText('No verified results in this period', { exact: true }).waitFor();
      await checkLayout(f.page, `empty performance ${width} ${mode}`);
      assert.deepEqual(f.errors, []); assert.deepEqual(f.mutations, []);
      console.log(`PASS ${width}px ${mode}: dates, metrics, keyboard, range, empty, layout, read-only`); passed++;
    } finally { await f.context.close(); }
  }
  console.log(JSON.stringify({ passed }));
} finally { await browser.close(); }
