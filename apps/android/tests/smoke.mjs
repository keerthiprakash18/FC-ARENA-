import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { _android, chromium } from 'playwright';
import { collectedDailyFixture, emptyExperience } from './daily-rewards-fixtures.mjs';

const android = process.env.ANDROID_SMOKE === '1';
const output = process.env.SMOKE_OUTPUT || '/tmp/fcarena-smoke';
mkdirSync(output, { recursive: true });
const adb = (...args) => execFileSync('adb', args, { encoding: 'utf8' }).trim();
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const user = { id: 'smoke', fullName: 'Android Scroll Validation Long Player Name', email: 'smoke@example.invalid', dateOfBirth: new Date().getUTCMonth() === 0 ? '1995-06-15' : '1995-01-01', phoneNumber: '+919876543210', role: 'PLAYER', status: 'ACTIVE', themePreference: 'CLASSIC_BLUE', features: { arenaFantasy: true }, player: { playerCode: 'TEST01', profileImageUrl: null, identity: { inGameName: 'LongAndroidPlayerNameForLayoutValidation', gameUid: '123', isVerified: true } } };
const career = { profile: { ...user.player, primaryLeague: null, secondaryLeague: null }, lifetimeStatistics: { matches: 20, wins: 10, draws: 5, losses: 5, goalsFor: 40, goalsAgainst: 20, goalDifference: 20, winRate: 50, form: ['W','D','L'], tournaments: 2, achievements: 0 }, matchHistory: [], tournamentHistory: [], leagueHistory: [], achievements: [] };
const errors = [];
const results = [];
let browser;
let androidDevice;
let androidPage;
async function connect() {
  if (!android) {
    return chromium.launch({
      headless: true,
      executablePath: process.env.CHROMIUM_PATH || undefined,
      args: ['--no-sandbox'],
    });
  }

  // Use Playwright's Android/WebView transport instead of manually forwarding
  // webview_devtools_remote sockets. The socket endpoint exposed by Android
  // WebView is a page target rather than a normal browser CDP endpoint on some
  // WebView/API combinations, which makes chromium.connectOverCDP() unreliable.
  const devices = await _android.devices();
  assert(devices.length > 0, 'No Android device detected by Playwright');

  androidDevice = devices[0];
  const webView = await androidDevice.webView(
    { pkg: 'in.fcarena.app.debug' },
    { timeout: 90_000 },
  );

  androidPage = await webView.page();
  assert(androidPage, 'FC Arena Android WebView page was not available');
  return null;
}
async function prepare(page) {
  page.on('pageerror', (error) => errors.push(error.message));
  // All app content comes from this checkout. All API calls are fixtures;
  // never log into or mutate production. URL origin remains the real HTTPS
  // origin so Android allowlisting and same-origin SPA links are exercised.
  await page.context().route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.hostname.endsWith('.sentry.io')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{}' });
    }
    if (url.pathname.startsWith('/api/')) {
      let data;
      switch (url.pathname) {
        case '/api/auth/refresh': data = { accessToken: 'smoke-only', expiresIn: 3600 }; break;
        case '/api/auth/me': data = { user }; break;
        case '/api/auth/social/providers': data = { google: false, facebook: false }; break;
        case '/api/auth/preferences/dashboard': data = { preferences: { hiddenSections: [] } }; break;
        case '/api/experience/me/check-in': data = collectedDailyFixture(); break;
        case '/api/experience/me': data = emptyExperience; break;
        case '/api/fc-mobile/items': data = { tab: 'ALL', counts: { live: 0, upcoming: 0, leaks: 0, codes: 0 }, officialRedeemUrl: 'https://redeem.fcm.ea.com/', disclaimer: 'Unofficial community hub.', lastSync: null, items: [] }; break;
        case '/api/experience/referrals/me': data = { referralCode: null, shareUrl: null, totalReferred: 0, rewardedCount: 0, coinsEarned: 0, bonusPerReferral: 50, welcomeBonus: 25, referrals: [] }; break;
        case '/api/mobile/android/version': data = { updateAvailable: false, latest: null }; break;
        case '/api/players/me/career': data = career; break;
        case '/api/players/me/dashboard': data = { career, memberships: [], tournaments: [], fixtures: [] }; break;
        case '/api/leagues/my': data = { leagues: [] }; break;
        case '/api/league-wars': data = { wars: [] }; break;
        case '/api/league-wars/rankings': data = { leagueRankings: [], playerRankings: [] }; break;
        case '/api/notifications': data = { notifications: [], unreadCount: 0 }; break;
        case '/api/messages/unread-count': data = { unreadCount: 0 }; break;
        case '/api/event-cup/active/me': data = { campaign: null, myEntry: null }; break;
        case '/api/notifications/push/status': data = { configured: false, bound: false }; break;
        case '/api/matches/result-test/scheduling': data = { enabled: false, proposals: [] }; break;
        case '/api/matches/result-test/chat': data = { myUserId: 'smoke', mySide: 'HOME', isAdmin: false, canSend: true, messages: [] }; break;
        case '/api/matches/result-test/prediction': data = { matchId: 'result-test', homeName: 'Home Player', awayName: 'Away Player', tournamentName: 'Arena Cup', scheduledAt: null, rewardCoins: 25, locked: false, canPredict: false, lockReason: 'PARTICIPANT', myPick: null, summary: { total: 0, home: 0, draw: 0, away: 0 } }; break;
        case '/api/experience/bounties': data = { weekKey: '2026-12-28', resetsAt: '2027-01-03T18:30:00.000Z', balance: 0, bounties: [] }; break;
        case '/api/matches/predictions/upcoming': data = { rewardCoins: 25, items: [] }; break;
        case '/api/matches/predictions/leaderboard': data = { rewardCoins: 25, leaders: [], mine: { rank: null, userId: 'smoke', name: '', won: 0, total: 0, coins: 0, accuracy: 0, pending: 0 } }; break;
        case '/api/telemetry/web-vitals': data = { accepted: true }; break;
        case '/api/awards/overview': data = { currentBallon: null, trophyCabinet: {}, myTournamentAwards: [], mySeasonalAwards: [], activeAwardTournaments: [], recentSeasonalWinners: [] }; break;
        case '/api/awards/live-races': data = { races: [] }; break;
        case '/api/fantasy/config': data = { enabled: true, virtualCurrency: true, rules: {}, manageableTournaments: [] }; break;
        case '/api/fantasy/contests': data = { contests: [] }; break;
        case '/api/fantasy/me': data = { entries: [], transfers: [] }; break;
        default: errors.push(`Unmocked API: ${url.pathname}`); return route.abort();
      }
      return route.fulfill({ json: { success: true, data, error: null }, headers: { 'access-control-allow-origin': 'https://fcarena.in', 'access-control-allow-credentials': 'true' } });
    }
    if (url.hostname === 'fcarena.in') {
      try {
        const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
        const response = await fetch(`${origin}${url.pathname}${url.search}`, { headers: { ...route.request().headers(), host: new URL(origin).host } });
        const headers = Object.fromEntries(response.headers);
        delete headers['content-encoding']; delete headers['transfer-encoding']; delete headers['content-length'];
        return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
      } catch (error) { errors.push(String(error)); return route.abort(); }
    }
    errors.push(`Unexpected network request: ${url.origin}${url.pathname}`);
    return route.abort();
  });
}
async function metrics(page) {
  return page.evaluate(() => {
    const rect = (selector) => {
      const node = document.querySelector(selector);
      if (!node) return null;
      const r = node.getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, height: r.height };
    };
    const hit = document.elementFromPoint(innerWidth / 2, innerHeight * 0.65);
    const chain = [];
    for (let el = hit; el && chain.length < 8; el = el.parentElement) {
      const style = getComputedStyle(el);
      chain.push({ tag: el.tagName, class: String(el.className).slice(0, 120), touchAction: style.touchAction,
        overflowY: style.overflowY, scrollTop: el.scrollTop, clientHeight: el.clientHeight, scrollHeight: el.scrollHeight });
    }
    return { gestureHitChain: chain, height: innerHeight, width: innerWidth, scrollHeight: document.documentElement.scrollHeight, scrollY, scrollWidth: document.documentElement.scrollWidth, native: document.documentElement.dataset.nativeApp, header: rect('.theme-top-header'), nav: rect('.theme-bottom-nav'), hit: hit?.tagName + '.' + hit?.className, shellOverflow: getComputedStyle(document.querySelector('.fc-app-shell')).overflowY };
  });
}
async function swipe(page, upwards) {
  if (android) {
    const size = adb('shell', 'wm', 'size').match(/(\d+)x(\d+)/);
    const x = Math.round(Number(size[1]) * 0.5);
    const low = Math.round(Number(size[2]) * 0.70), high = Math.round(Number(size[2]) * 0.30);
    adb('shell', 'input', 'touchscreen', 'swipe', String(x), String(upwards ? low : high), String(x), String(upwards ? high : low), '700');
  } else {
    const session = await page.context().newCDPSession(page);
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }));
    const x = width / 2, start = height * (upwards ? 0.7 : 0.3), end = height * (upwards ? 0.3 : 0.7);
    await session.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: start }] });
    for (let i = 1; i <= 12; i++) {
      await session.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: start + (end - start) * i / 12 }] });
      await pause(30);
    }
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await session.detach();
  }
  await pause(800);
}
async function performVerifiedSwipe(page, upwards, startY, name) {
  // Android WebView may recycle only the DevTools target while the app process
  // and document stay alive, especially around lifecycle/gesture transitions.
  // Re-acquire the live target before and after each real ADB swipe so the
  // smoke harness does not confuse a debugger-target recycle with an app crash.
  let activePage = android ? await waitForResumedMain(page) : page;
  let current = await metrics(activePage);

  for (let attempt = 1; attempt <= 5; attempt++) {
    await swipe(activePage, upwards);
    if (android) {
      activePage = await waitForResumedMain(activePage);
    }
    current = await metrics(activePage);
    const moved = upwards
      ? current.scrollY > startY + 10
      : current.scrollY < startY - 10;
    if (moved) return current;

    // Emulator images can occasionally drop the first OS-level input event
    // immediately after a navigation/paint. Keep the test real (ADB swipe),
    // but retry the physical gesture before declaring the page stuck.
    await pause(500);
  }
  throw new Error(
    `${name}: REAL SWIPE DID NOT SCROLL after 5 ADB attempts ${JSON.stringify({ startY, current })}`,
  );
}

async function recoverAndroidPage(page) {
  if (!android || !page.isClosed()) return page;

  assert(adb('shell', 'pidof', 'in.fcarena.app.debug'), 'Android app process died while WebView target disconnected');

  const webView = await androidDevice.webView(
    { pkg: 'in.fcarena.app.debug' },
    { timeout: 30_000 },
  );
  const replacement = await webView.page();
  assert(replacement, 'Unable to reconnect to FC Arena Android WebView');
  await prepare(replacement);
  return replacement;
}

async function waitForResumedMain(page) {
  let activePage = page;
  try {
    await activePage.locator('.fc-main').waitFor({ timeout: 15_000 });
    return activePage;
  } catch (error) {
    if (!android || !activePage.isClosed()) throw error;
    activePage = await recoverAndroidPage(activePage);
    await activePage.locator('.fc-main').waitFor({ timeout: 15_000 });
    return activePage;
  }
}

async function checkScroll(page, name, required = false) {
  // Let WebView finish its first paint after navigation before injecting a
  // real OS-level touch gesture. Newer emulator images can drop input while
  // the compositor is still settling even though the DOM is already ready.
  if (android) await pause(400);
  const before = await metrics(page);
  assert.equal(before.native, 'android', 'native stylesheet marker missing');
  assert(before.scrollWidth <= before.width + 1, `${name}: horizontal overflow`);
  assert.equal(before.shellOverflow, 'visible', `${name}: shell creates nested scroll container`);
  if (required) assert(before.scrollHeight > before.height + 100, `${name}: dashboard did not render scrollable content`);
  if (before.scrollHeight > before.height + 100) {
    const after = await performVerifiedSwipe(page, true, before.scrollY, name);
    assert(Math.abs(after.header.top - before.header.top) < 2, `${name}: header moved`);
    if (before.nav) {
      assert(after.nav, `${name}: navigation disappeared`);
      assert(Math.abs(after.nav.top - before.nav.top) < 2, `${name}: navigation moved`);
    }
    const back = await performVerifiedSwipe(page, false, after.scrollY, name);
    results.push({ name, before, after, back });
  } else results.push({ name, before, note: 'Content fits viewport; no scroll expected' });
  console.log(`PASS ${name}`);
}
try {
  browser = await connect();
  const widths = android ? [null] : process.env.SMOKE_WIDTH ? [Number(process.env.SMOKE_WIDTH)] : [360,375,390,412,430,768];
  if (!android) assert(widths.every(width => Number.isInteger(width) && width >= 320 && width <= 1440), 'Invalid smoke viewport');
  for (const width of widths) {
    const context = android
      ? androidPage.context()
      : await browser.newContext({
          viewport: { width, height: 800 },
          isMobile: true,
          hasTouch: true,
          userAgent: 'Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36 FC-Arena-Android/1.0.6-debug',
        });
    let page = android ? androidPage : await context.newPage();
    await prepare(page);
    await page.goto('https://fcarena.in/dashboard');
    await page.locator('.fc-dashboard-hero').waitFor();
    await checkScroll(page, `dashboard-${width || 'emulator'}`, true);
    await page.screenshot({ path: `${output}/dashboard-${width || 'emulator'}.png` });
    await page.evaluate(() => {
      window.__smokeDocument = 'same-document';
      localStorage.setItem('fc-arena:fantasy-guide:arena-v1:smoke', 'seen');
    });
    await page.locator('.theme-bottom-nav a[href="/fantasy"]').waitFor();
    assert.equal(await page.locator('.theme-bottom-nav a').count(), 5, 'Mobile navigation must have five tabs');
    const navWidths = await page.locator('.theme-bottom-nav a').evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().width),
    );
    assert(
      Math.max(...navWidths) - Math.min(...navWidths) <= 1.5,
      `Mobile navigation tabs must be evenly distributed: ${JSON.stringify(navWidths)}`,
    );
    for (const path of ['/leagues','/tournaments','/fantasy','/more','/dashboard']) {
      await page.locator(`.theme-bottom-nav a[href="${path}"]`).click();
      await page.waitForURL(`**${path}`);
      await page.locator('.fc-main').waitFor();
      assert.equal(await page.evaluate(() => window.__smokeDocument), 'same-document', 'SPA tab caused full document reload');
      await checkScroll(page, `${path}-${width || 'emulator'}`);
    }
    // Awards and League War are dashboard destinations, not bottom tabs.
    for (const path of ['/awards','/league-war']) {
      const moreTools = page.locator('details.home-more-tools');
      if (!(await moreTools.evaluate(node => node.open))) await moreTools.locator('summary').click();
      await page.locator(`.fc-main a[href="${path}"]`).click();
      await page.waitForURL(`**${path}`);
      await page.locator('.fc-main').waitFor();
      assert.equal(await page.evaluate(() => window.__smokeDocument), 'same-document', 'Dashboard destination caused full document reload');
      await checkScroll(page, `${path}-${width || 'emulator'}`);
      await page.locator('.theme-bottom-nav a[href="/dashboard"]').click();
      await page.waitForURL('**/dashboard');
      await page.locator('.fc-dashboard-hero').waitFor();
    }
    for (const path of ['/profile','/career']) {
      await page.goto(`https://fcarena.in${path}`);
      await page.locator('.fc-main').waitFor();
      await checkScroll(page, `${path}-${width || 'emulator'}`);
    }
    if (android) {
      // Android back button to profile, then real background/resume lifecycle.
      adb('shell', 'input', 'keyevent', '4');
      await page.waitForURL('**/profile');
      await page.locator('.fc-main').waitFor();

      // /profile and /career above are intentional full-document navigations,
      // so establish the lifecycle continuity marker only after returning to
      // the page that will actually be backgrounded/resumed.
      await page.evaluate(() => {
      window.__smokeDocument = 'same-document';
      localStorage.setItem('fc-arena:fantasy-guide:arena-v1:smoke', 'seen');
    });

      // Real background/resume lifecycle: background the app with HOME, wait,
      // resume the SAME activity (no force-stop). Validate process survival,
      // session continuity, scroll behavior, and header/nav stability.
      for (let cycle = 1; cycle <= 5; cycle++) {
        // Android can recycle only the DevTools target while keeping the app
        // process/WebView document alive. Re-acquire that target before each
        // lifecycle iteration, but still require the continuity marker so a
        // real renderer/document replacement remains a hard failure.
        page = await waitForResumedMain(page);
        assert.equal(
          await page.evaluate(() => window.__smokeDocument),
          'same-document',
          `session lost before resume cycle ${cycle}`,
        );

        // Start every lifecycle cycle away from a scroll boundary. Previous
        // cycles intentionally move the document, so without this reset a
        // later upward swipe can begin at maxScrollY and falsely look stuck.
        await page.evaluate(() => window.scrollTo(0, 0));
        await pause(150);

        // Confirm a REAL upward ADB gesture can scroll before backgrounding.
        const beforeBg = await metrics(page);
        if (beforeBg.scrollHeight > beforeBg.height + 100) {
          await performVerifiedSwipe(
            page,
            true,
            beforeBg.scrollY,
            `pre-background scroll cycle ${cycle}`,
          );
        }

        // Background the app like a real user would (press HOME).
        adb('shell', 'input', 'keyevent', '3');
        await pause(3000);

        // Resume the SAME activity without force-stop.
        adb('shell', 'am', 'start', '-W', '-n', 'in.fcarena.app.debug/in.fcarena.app.MainActivity');
        page = await waitForResumedMain(page);

        // Process must survive the background/resume cycle.
        assert(adb('shell', 'pidof', 'in.fcarena.app.debug'), `resume cycle ${cycle} crashed`);

        // If Playwright's DevTools target was recycled while backgrounded,
        // reconnect to it but still require the original document marker.
        // A real renderer/document replacement therefore remains a failure.
        assert.equal(await page.evaluate(() => window.__smokeDocument), 'same-document', `session lost on resume cycle ${cycle}`);

        // Scrolling must still work after resume. The pre-background swipe
        // moved the page down, so verify a REAL downward ADB gesture can move
        // it back up. This avoids false failures at the document's bottom edge.
        const afterResume = await metrics(page);
        if (afterResume.scrollHeight > afterResume.height + 100) {
          const postResume = await performVerifiedSwipe(
            page,
            false,
            afterResume.scrollY,
            `post-resume scroll cycle ${cycle}`,
          );
          assert(Math.abs(postResume.header.top - afterResume.header.top) < 2, `header moved after resume cycle ${cycle}`);
          if (afterResume.nav) {
            assert(postResume.nav, `navigation disappeared after resume cycle ${cycle}`);
            assert(Math.abs(postResume.nav.top - afterResume.nav.top) < 2, `navigation moved after resume cycle ${cycle}`);
          }
        }
        results.push({ name: `resume-cycle-${cycle}`, before: beforeBg, after: afterResume, note: 'real background/resume lifecycle' });
        console.log(`PASS resume-cycle-${cycle}`);
      }

      // Exercise the same HTTPS deep-link shape used by notification PendingIntents.
      // This validates host allowlisting and confirms the app lands inside the
      // Notifications screen instead of opening an unsafe/external destination.
      adb(
        'shell',
        'am',
        'start',
        '-W',
        '-a',
        'android.intent.action.VIEW',
        '-d',
        'https://fcarena.in/notifications',
        '-n',
        'in.fcarena.app.debug/in.fcarena.app.MainActivity',
      );
      page = await waitForResumedMain(page);
      await page.waitForURL('**/notifications');
      await page.locator('.fc-main').waitFor();
      assert.equal(new URL(page.url()).hostname, 'fcarena.in', 'notification deep link escaped allowed host');
      results.push({ name: 'notification-deep-link', url: page.url(), note: 'real Android VIEW intent' });
      console.log('PASS notification-deep-link');
    } else await context.close();
  }
  if (android) {
    writeFileSync(`${output}/gfxinfo.txt`, adb('shell', 'dumpsys', 'gfxinfo', 'in.fcarena.app.debug'));
    writeFileSync(`${output}/meminfo.txt`, adb('shell', 'dumpsys', 'meminfo', 'in.fcarena.app.debug'));
  }
  assert.deepEqual(errors, [], 'Runtime/network errors');
  writeFileSync(`${output}/results.json`, JSON.stringify({ mode: android ? 'real adb swipe' : 'Chromium touch', results, errors }, null, 2));
  console.log(`PASS: ${results.length} page/viewport checks; ${android ? 'real adb swipe, back and 5 resumes' : 'Chromium touch profiles'}`);
} catch (error) {
  writeFileSync(`${output}/failure.json`, JSON.stringify({ error: String(error), results, errors }, null, 2));
  throw error;
} finally {
  await browser?.close();
  await androidDevice?.close();
}
