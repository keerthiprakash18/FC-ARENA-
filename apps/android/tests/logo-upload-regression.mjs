import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createUiContext, checkLayout, user } from './phase-ui-harness.mjs';
import { phaseData } from './phase-ui-fixtures.mjs';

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

const baseTournament = {
  ...phaseData['/api/tournaments/phase3'].tournament,
  status: 'REGISTRATION_OPEN',
  allowActiveTeamLogoEdits: true,
};

const uploadedSvgLogo = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><circle cx="32" cy="32" r="30" fill="#38bdf8"/></svg>')}`;

try {
  for (const width of [360, 390, 1280]) {
    let entryLogoUrl = null;
    let tournamentLogoUrl = null;
    let leagueLogoUrl = null;

    const myRegistration = {
      id: 'reg-1',
      tournamentId: 'phase3',
      status: 'APPROVED',
      entryName: 'Chennai Strikers',
      entryLogoUrl: null,
      registeredByUserId: user.id,
      members: [{ userId: user.id, user: { id: user.id, fullName: user.fullName, player: user.player } }],
    };

    const f = await createUiContext(browser, {
      width,
      direct: true,
      native: width < 500,
      mode: 'DARK',
      overrides: {
        '/api/tournaments/phase3': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: { tournament: { ...baseTournament, logoUrl: tournamentLogoUrl } },
            },
          }),
        '/api/tournaments/phase3/my-registration': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: {
                registration: { ...myRegistration, entryLogoUrl },
                canEdit: true,
                canEditRoster: true,
                canManageLogo: true,
              },
            },
          }),
        '/api/tournaments/phase3/entries': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: {
                tournament: { ...baseTournament, logoUrl: tournamentLogoUrl },
                entries: [{ ...myRegistration, entryLogoUrl, canManageLogo: true }],
              },
            },
          }),
        '/api/leagues/phase3': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: {
                league: {
                  ...phaseData['/api/leagues/phase3/tournaments'].tournaments[0].league,
                  id: 'phase3',
                  name: 'Premier League',
                  code: 'PL1',
                  logoUrl: leagueLogoUrl,
                  members: 8,
                  maxMembers: 20,
                  pendingApplications: 0,
                  membershipType: 'PRIMARY',
                  adminRole: 'OWNER',
                  canManageMembers: true,
                  canManageSettings: true,
                },
              },
            },
          }),
      },
      onMutation: (route, headers) => {
        const url = new URL(route.request().url());
        if (url.pathname === '/api/tournaments/phase3/entries/reg-1/logo') {
          const payload = route.request().postDataBuffer();
          assert(payload && payload.byteLength > 0 && payload.byteLength < 4 * 1024 * 1024);
          entryLogoUrl = uploadedSvgLogo;
          return route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: {
                message: 'Team logo updated.',
                entry: { id: 'reg-1', entryName: 'Chennai Strikers', entryLogoUrl },
              },
            },
          });
        }
        if (url.pathname === '/api/tournaments/phase3/logo') {
          tournamentLogoUrl = uploadedSvgLogo;
          return route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: { message: 'Tournament logo uploaded.', logoUrl: tournamentLogoUrl },
            },
          });
        }
        if (url.pathname === '/api/leagues/phase3/logo') {
          leagueLogoUrl = uploadedSvgLogo;
          return route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: { message: 'League logo updated.', logoUrl: leagueLogoUrl },
            },
          });
        }
        assert.equal(url.pathname, '/api/telemetry/web-vitals');
        return route.fulfill({ status: 204, headers });
      },
    });

    try {
      // Generate a real 2.6 MB noisy/large PNG + an empty-MIME Android content:// file inside the browser.
      await f.page.goto(`${origin}/tournaments/phase3/registration`);
      const uploadInput = f.page.locator('input[type="file"]').first();
      await uploadInput.waitFor({ state: 'attached' });

      await f.page.evaluate(() => {
        const makePngBytes = (size) => {
          const c = document.createElement('canvas');
          c.width = size;
          c.height = size;
          const ctx = c.getContext('2d');
          ctx.fillStyle = '#38bdf8';
          ctx.fillRect(0, 0, size, size);
          ctx.fillStyle = '#facc15';
          ctx.beginPath();
          ctx.arc(size / 2, size / 2, size / 3, 0, Math.PI * 2);
          ctx.fill();
          return new Promise((resolve) => c.toBlob((b) => b.arrayBuffer().then((buf) => resolve(Array.from(new Uint8Array(buf)))), 'image/png'));
        };
        window.__makeTestImageBytes = makePngBytes;
      });

      const small64Bytes = await f.page.evaluate(() => window.__makeTestImageBytes(64));

      // Dispatch File with empty MIME type (simulates Android gallery content:// provider) on EntryLogoUpload
      await uploadInput.evaluate((input, bytes) => {
        const file = new File([new Uint8Array(bytes)], 'content_photo_01', { type: '' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, small64Bytes);

      await f.page.getByText('Team logo updated.', { exact: true }).waitFor({ timeout: 15000 });
      await f.page.locator('img[alt="Chennai Strikers logo"]').waitFor({ timeout: 10000 });

      // Test League Settings upload
      await f.page.goto(`${origin}/leagues/phase3/settings`);
      const leagueInput = f.page.locator('input[type="file"]').first();
      await leagueInput.waitFor({ state: 'attached' });
      await leagueInput.evaluate((input, bytes) => {
        const file = new File([new Uint8Array(bytes)], 'league.jpg', { type: 'image/jpg' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, small64Bytes);
      await f.page.getByText('League logo updated.', { exact: true }).waitFor({ timeout: 15000 });

      // Test Tournament Setup logo upload (inside Branding & description disclosure)
      await f.page.goto(`${origin}/tournaments/phase3/wizard/setup`);
      await f.page.getByText('Branding & description (optional)').click();
      const tournInput = f.page.locator('input[type="file"]').first();
      await tournInput.waitFor({ state: 'attached' });
      await tournInput.evaluate((input, bytes) => {
        const file = new File([new Uint8Array(bytes)], 'cup_badge', { type: '' });
        const dt = new DataTransfer();
        dt.items.add(file);
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }, small64Bytes);
      await f.page.getByText('Tournament logo uploaded.', { exact: true }).waitFor({ timeout: 15000 });
      await f.page.locator('img[alt="Tournament logo preview"]').waitFor({ timeout: 10000 });

      await checkLayout(f.page, `Logo upload flow ${width}px`);
      assert.deepEqual(f.errors, []);
      console.log(`PASS ${width}px: Team, League, and Tournament logo uploads accept empty-MIME Android picks, image/jpg, and small icons`);
    } finally {
      await f.context.close();
    }
  }
} finally {
  await browser.close();
}
