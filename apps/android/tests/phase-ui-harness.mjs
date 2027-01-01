import assert from 'node:assert/strict';
import { phaseData, draft } from './phase-ui-fixtures.mjs';
import { makeFixtureFeed } from './fixture-feed-fixtures.mjs';
import { collectedDailyFixture, emptyExperience } from './daily-rewards-fixtures.mjs';

export const user = {
  id: 'phase3', fullName: 'Phase Three Player', email: 'fixture@example.invalid', phoneNumber: '+919876543210',dateOfBirth: new Date().getUTCMonth() === 0 ? '1995-06-15' : '1995-01-01',
  role: 'SUPER_ADMIN', status: 'ACTIVE', themePreference: 'LUXURY_GOLD',
  player: { playerCode: 'P3', profileImageUrl: null, identity: { inGameName: 'Phase Three Player', gameUid: '123', isVerified: true } },
};
export const career = {
  profile: { ...user.player, primaryLeague: null, secondaryLeague: null },
  lifetimeStatistics: { matches: 4, wins: 2, draws: 1, losses: 1, goalsFor: 6, goalsAgainst: 4, goalDifference: 2, winRate: 50, form: ['W', 'D', 'L'], tournaments: 1, achievements: 0 },
  matchHistory: [], tournamentHistory: [], leagueHistory: [], achievements: [],
};

export async function createUiContext(browser, { width, native = false, direct = false, reducedMotion = 'reduce', theme = 'LUXURY_GOLD', mode = 'LIGHT', role = 'SUPER_ADMIN', overrides = {}, onMutation, existingPage, allowedHost = 'fcarena.in' } = {}) {
  const context = existingPage?.context() ?? await browser.newContext({
    viewport: { width, height: 850 }, serviceWorkers: 'block', reducedMotion,
    ...(native ? { userAgent: 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/140.0.0.0 Mobile Safari/537.36 FC-Arena-Android/1.0' } : {}),
  });
  const errors = [], mutations = [];
  await context.addInitScript(({ draft, theme, mode }) => {
    localStorage.setItem('fc-arena:fixture-generator-draft:v2', JSON.stringify(draft));
    localStorage.setItem('fc-arena-theme-preference', theme);
    localStorage.setItem('fc-arena-display-mode', mode);
  }, { draft, theme, mode });
  const origin = process.env.SMOKE_WEB_ORIGIN || 'http://127.0.0.1:3000';
  await context.route('**/*', async route => {
    const request = route.request(), url = new URL(request.url());
    const headers = { 'access-control-allow-origin': direct ? new URL(origin).origin : 'https://fcarena.in', 'access-control-allow-credentials': 'true', 'access-control-allow-methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS', 'access-control-allow-headers': 'Authorization,Content-Type' };
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname === '/api/matches/phase3/events') return route.fulfill({ headers: { ...headers, 'content-type': 'text/event-stream' }, body: 'event: connected\ndata: {"type":"connected"}\n\n' });
      if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (!['GET', 'HEAD'].includes(request.method()) && url.pathname !== '/api/auth/refresh') {
        if (url.pathname === '/api/telemetry/web-vitals') return route.fulfill({ headers, json: { success: true, data: { accepted: true }, error: null } });
        mutations.push({ method: request.method(), path: url.pathname, body: request.postData() });
        if (onMutation) return onMutation(route, headers);
        errors.push(`Unexpected mutation: ${request.method()} ${url.pathname}`);
        return route.abort();
      }
      if (Object.hasOwn(overrides, url.pathname)) {
        const override = overrides[url.pathname];
        if (typeof override === 'function') return override(route, headers);
        return route.fulfill({ headers, json: { success: true, data: override, error: null } });
      }
      const defaults = {
        '/api/fantasy/config': { enabled: false, virtualCurrency: true },
        '/api/awards/live-races': { races: [], failed: [], pagination: { offset: 0, limit: 6, total: 0, nextOffset: null } },
        '/api/matches/phase3/scheduling': { enabled: false, proposals: [] },
        '/api/matches/phase3/chat': { myUserId: 'phase3', mySide: 'HOME', isAdmin: false, canSend: true, messages: [] },
        '/api/matches/phase3/prediction': { matchId: 'phase3', homeName: 'Home', awayName: 'Away', tournamentName: 'Cup', scheduledAt: null, rewardCoins: 25, locked: false, canPredict: false, lockReason: 'PARTICIPANT', myPick: null, summary: { total: 0, home: 0, draw: 0, away: 0 } },
        '/api/experience/bounties': { weekKey: '2026-12-28', resetsAt: '2027-01-03T18:30:00.000Z', balance: 0, bounties: [] },
        '/api/matches/predictions/upcoming': { rewardCoins: 25, items: [] },
        '/api/matches/predictions/leaderboard': { rewardCoins: 25, leaders: [], mine: { rank: null, userId: 'phase3', name: '', won: 0, total: 0, coins: 0, accuracy: 0, pending: 0 } },
        '/api/experience/me/check-in': collectedDailyFixture(),
        '/api/experience/me': emptyExperience,
        '/api/fc-mobile/items': { tab: 'ALL', counts: { live: 0, upcoming: 0, leaks: 0, codes: 0 }, officialRedeemUrl: 'https://redeem.fcm.ea.com/', disclaimer: 'Unofficial community hub.', lastSync: null, items: [] },
        '/api/experience/referrals/me': { referralCode: null, shareUrl: null, totalReferred: 0, rewardedCount: 0, coinsEarned: 0, bonusPerReferral: 50, welcomeBonus: 25, referrals: [] },
        '/api/auth/preferences/dashboard': { preferences: {} },
        '/api/leagues/phase3/fixture-feed': makeFixtureFeed('phase3', phaseData['/api/leagues/phase3/tournaments'].tournaments,
          { phase3: phaseData['/api/tournaments/phase3/fixtures'].fixtures }),
        '/api/auth/refresh': { accessToken: 'fixture-only', expiresIn: 3600 },
        '/api/auth/me': { user: { ...user, role, themePreference: theme } },
        '/api/auth/social/providers':{google:false,facebook:false},
        '/api/notifications': { notifications: [], unreadCount: 0 },
        '/api/messages/unread-count': { unreadCount: 0 },
        '/api/event-cup/active/me': { campaign: null, myEntry: null },
        '/api/players/me/career': career,
        '/api/players/me/dashboard': { career, memberships: [], tournaments: [], fixtures: [] },
      };
      const data = defaults[url.pathname] ?? phaseData[url.pathname];
      if (!data) { errors.push(`Unmocked API: ${url.pathname}`); return route.abort(); }
      return route.fulfill({ headers, json: { success: true, data, error: null } });
    }
    if (direct && url.origin === new URL(origin).origin) return route.continue();
    if (url.hostname !== allowedHost) { errors.push(`Unexpected request: ${url.origin}${url.pathname}`); return route.abort(); }
    try {
      const response = await fetch(`${origin}${url.pathname}${url.search}`, { headers: { ...request.headers(), host: new URL(origin).host } });
      const headers = Object.fromEntries(response.headers);
      for (const key of ['content-encoding', 'transfer-encoding', 'content-length']) delete headers[key];
      return route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
    } catch (error) { errors.push(String(error)); return route.abort(); }
  });
  const page = existingPage ?? await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error' && message.text().includes('FC ARENA route error')) errors.push(message.text()); });
  return { context, page, errors, mutations };
}

export async function checkLayout(page, label) {
  const metrics = await page.evaluate(() => ({ width: innerWidth, scrollWidth: document.documentElement.scrollWidth, idleAnimations: document.getAnimations().filter(animation => animation.effect?.getTiming().iterations === Infinity).length }));
  if (metrics.scrollWidth > metrics.width + 1) console.log('Overflow diagnostic', label, await page.evaluate(() => [...document.querySelectorAll('body *')].filter(element => element.getBoundingClientRect().right > innerWidth + 1 && getComputedStyle(element).position !== 'absolute').map(element => ({ tag: element.tagName, class: element.className, text: element.textContent?.slice(0, 80), right: element.getBoundingClientRect().right })).slice(0, 12)));
  assert(metrics.scrollWidth <= metrics.width + 1, `${label}: horizontal overflow ${metrics.scrollWidth}`);
  assert.equal(metrics.idleAnimations, 0, `${label}: idle continuous animation`);
}
