import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createUiContext, checkLayout, user } from './phase-ui-harness.mjs';
import { phaseData } from './phase-ui-fixtures.mjs';
import { makeFixtureFeed } from './fixture-feed-fixtures.mjs';

const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROMIUM_PATH ||
    (process.platform === 'win32'
      ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
      : undefined),
  args: ['--no-sandbox'],
});

const myFixture = {
  ...phaseData['/api/tournaments/phase3/fixtures'].fixtures[0],
  id: 'my-match',
  fixtureCode: 'MY-01',
  roundName: 'MATCHDAY 1',
  status: 'SCHEDULED',
  group: null,
  match: { id: 'my-match', status: 'SCHEDULED', confirmedResult: null },
  home: {
    id: 'home-my',
    entryName: 'My Club',
    members: [{ id: user.id, fullName: user.fullName, inGameName: 'Player One', playerCode: 'P1' }],
  },
  away: {
    id: 'away-my',
    entryName: 'Rival One FC',
    members: [{ id: 'player-rival', fullName: 'Rival One', inGameName: 'RivalOne', playerCode: 'P2' }],
  },
};

const otherFixture = {
  ...phaseData['/api/tournaments/phase3/fixtures'].fixtures[0],
  id: 'other-match',
  fixtureCode: 'ALL-02',
  roundName: 'MATCHDAY 2',
  status: 'COMPLETED',
  group: null,
  match: {
    id: 'other-match',
    status: 'COMPLETED',
    confirmedResult: { id: 'res-other', homeScore: 3, awayScore: 1, confirmedAt: new Date().toISOString() },
  },
  home: {
    id: 'home-other',
    entryName: 'Alpha FC',
    members: [{ id: 'other-user-1', fullName: 'Alpha Player', inGameName: 'Alpha', playerCode: 'A1' }],
  },
  away: {
    id: 'away-other',
    entryName: 'Beta FC',
    members: [{ id: 'other-user-2', fullName: 'Beta Player', inGameName: 'Beta', playerCode: 'B1' }],
  },
};

const thirdFixture = {
  ...phaseData['/api/tournaments/phase3/fixtures'].fixtures[0],
  id: 'third-match',
  fixtureCode: 'ALL-03',
  roundName: 'MATCHDAY 3',
  status: 'COMPLETED',
  group: null,
  match: {
    id: 'third-match',
    status: 'COMPLETED',
    confirmedResult: { id: 'res-third', homeScore: 2, awayScore: 0, confirmedAt: new Date().toISOString() },
  },
  home: {
    id: 'home-third',
    entryName: 'Gamma United',
    members: [{ id: 'other-user-3', fullName: 'Gamma Player', inGameName: 'Gamma', playerCode: 'G1' }],
  },
  away: {
    id: 'away-third',
    entryName: 'Delta SC',
    members: [{ id: 'other-user-4', fullName: 'Delta Player', inGameName: 'Delta', playerCode: 'D1' }],
  },
};

const tournaments = phaseData['/api/leagues/phase3/tournaments'].tournaments;
const baseMatch = phaseData['/api/matches/phase3'].match;

function makeMatchPayload(fixture) {
  return {
    match: {
      ...baseMatch,
      id: fixture.id,
      status: fixture.match.status,
      confirmedResult: fixture.match.confirmedResult,
      fixture: {
        ...baseMatch.fixture,
        id: fixture.id,
        roundName: fixture.roundName,
        home: fixture.home,
        away: fixture.away,
      },
    },
  };
}

try {
  for (const width of [360, 390, 1280]) {
    const f = await createUiContext(browser, {
      width,
      direct: true,
      native: width < 500,
      mode: 'DARK',
      overrides: {
        '/api/leagues/phase3/fixture-feed': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: makeFixtureFeed('phase3', tournaments, {
                phase3: [myFixture, otherFixture, thirdFixture],
              }),
            },
          }),
        '/api/matches/other-match': makeMatchPayload(otherFixture),
        '/api/matches/other-match/results': {
          isLeagueAdmin: false,
          canVerifyResult: false,
          confirmedResultSubmissionId: 'res-other',
          submissions: [],
        },
        '/api/matches/other-match/ocr/latest': { extraction: null },
        '/api/matches/other-match/scheduling': { enabled: false, proposals: [] },
        '/api/matches/other-match/chat': { myUserId: user.id, mySide: 'HOME', isAdmin: false, canSend: true, messages: [] },
        '/api/matches/other-match/prediction': { matchId: 'other-match', homeName: 'Home', awayName: 'Away', tournamentName: 'Cup', scheduledAt: null, rewardCoins: 25, locked: true, canPredict: false, lockReason: 'COMPLETED', myPick: null, summary: { total: 0, home: 0, draw: 0, away: 0 } },
        '/api/matches/other-match/events': (route, headers) =>
          route.fulfill({
            headers: { ...headers, 'content-type': 'text/event-stream' },
            body: 'event: connected\ndata: {"type":"connected"}\n\n',
          }),
        '/api/matches/third-match': makeMatchPayload(thirdFixture),
        '/api/matches/third-match/results': {
          isLeagueAdmin: false,
          canVerifyResult: false,
          confirmedResultSubmissionId: 'res-third',
          submissions: [],
        },
        '/api/matches/third-match/ocr/latest': { extraction: null },
        '/api/matches/third-match/scheduling': { enabled: false, proposals: [] },
        '/api/matches/third-match/chat': { myUserId: user.id, mySide: 'HOME', isAdmin: false, canSend: true, messages: [] },
        '/api/matches/third-match/prediction': { matchId: 'third-match', homeName: 'Home', awayName: 'Away', tournamentName: 'Cup', scheduledAt: null, rewardCoins: 25, locked: true, canPredict: false, lockReason: 'COMPLETED', myPick: null, summary: { total: 0, home: 0, draw: 0, away: 0 } },
        '/api/matches/third-match/events': (route, headers) =>
          route.fulfill({
            headers: { ...headers, 'content-type': 'text/event-stream' },
            body: 'event: connected\ndata: {"type":"connected"}\n\n',
          }),
      },
      onMutation: (route, headers) => {
        assert.equal(new URL(route.request().url()).pathname, '/api/telemetry/web-vitals');
        return route.fulfill({ status: 204, headers });
      },
    });

    try {
      await f.page.goto(`${origin}/fixtures`);

      const myMatchesBtn = f.page.getByRole('button', { name: 'My Matches', exact: true });
      const allMatchesBtn = f.page.getByRole('button', { name: 'All Matches', exact: true });
      const completedBtn = f.page.getByRole('button', { name: 'COMPLETED', exact: true });

      await myMatchesBtn.waitFor();
      assert.equal(await myMatchesBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(await allMatchesBtn.getAttribute('aria-pressed'), 'false');
      await f.page.locator('a[href="/matches/my-match"]').first().waitFor();
      await f.page.locator('.premium-fixture-sides', { hasText: 'Rival One FC' }).first().waitFor();
      assert.equal(await f.page.locator('.premium-fixture-sides', { hasText: 'Alpha FC' }).count(), 0);

      // Switch to All Matches + COMPLETED filter, then inspect another player's match.
      await allMatchesBtn.click();
      assert.equal(await allMatchesBtn.getAttribute('aria-pressed'), 'true');
      await completedBtn.click();
      assert.equal(await completedBtn.getAttribute('aria-pressed'), 'true');
      await f.page.locator('.premium-fixture-sides', { hasText: 'Alpha FC' }).first().waitFor();
      await f.page.locator('.premium-fixture-sides', { hasText: 'Gamma United' }).first().waitFor();

      await f.page.locator('a[href="/matches/other-match"]').last().click();
      await f.page.waitForURL((url) => url.pathname === '/matches/other-match');
      await f.page.getByText('Alpha FC', { exact: true }).first().waitFor();

      // Return via Back to Fixtures link and verify All Matches + COMPLETED stay active.
      const backToFixtures = f.page.locator('a[href="/fixtures"]').filter({ hasText: 'Back to Fixtures' }).first();
      await backToFixtures.waitFor();
      await backToFixtures.click();
      await f.page.waitForURL((url) => url.pathname === '/fixtures');

      await allMatchesBtn.waitFor();
      assert.equal(await allMatchesBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(await myMatchesBtn.getAttribute('aria-pressed'), 'false');
      assert.equal(await completedBtn.getAttribute('aria-pressed'), 'true');
      await f.page.locator('.premium-fixture-sides', { hasText: 'Alpha FC' }).first().waitFor();
      await f.page.locator('.premium-fixture-sides', { hasText: 'Gamma United' }).first().waitFor();

      // Continue to the next All Matches fixture and use browser Back.
      await f.page.locator('a[href="/matches/third-match"]').last().click();
      await f.page.waitForURL((url) => url.pathname === '/matches/third-match');
      await f.page.getByText('Gamma United', { exact: true }).first().waitFor();

      await f.page.goBack();
      await f.page.waitForURL((url) => url.pathname === '/fixtures');
      await allMatchesBtn.waitFor();
      assert.equal(await allMatchesBtn.getAttribute('aria-pressed'), 'true');
      assert.equal(await completedBtn.getAttribute('aria-pressed'), 'true');
      await f.page.locator('.premium-fixture-sides', { hasText: 'Alpha FC' }).first().waitFor();

      await checkLayout(f.page, `Fixtures All Matches persistence ${width}px`);
      assert.deepEqual(f.errors, []);
      console.log(`PASS ${width}px: All Matches scope and filters persist after viewing other matches via Back link and browser Back`);
    } finally {
      await f.context.close();
    }
  }
} finally {
  await browser.close();
}
