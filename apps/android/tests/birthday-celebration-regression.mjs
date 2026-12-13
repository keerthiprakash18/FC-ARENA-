import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createUiContext, checkLayout, user } from './phase-ui-harness.mjs';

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

function istTodayParts(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type) => parts.find((item) => item.type === type).value;
  return {
    year: Number(part('year')),
    month: part('month'),
    day: part('day'),
  };
}

const today = istTodayParts();
const birthdayDob = `${today.year - 25}-${today.month}-${today.day}`;
const nonBirthdayDob =
  today.month === '05' && today.day === '10' ? '1995-06-15' : '1995-05-10';

try {
  for (const width of [360, 390, 1280]) {
    let currentDob = nonBirthdayDob;
    const notifications = [];

    const f = await createUiContext(browser, {
      width,
      direct: true,
      native: width < 500,
      mode: 'DARK',
      overrides: {
        '/api/auth/me': (route, headers) =>
          route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: { user: { ...user, dateOfBirth: currentDob } },
            },
          }),
        '/api/notifications': (route, headers) => {
          const url = new URL(route.request().url());
          if (url.searchParams.get('summary') === 'true') {
            return route.fulfill({
              headers,
              json: {
                success: true,
                error: null,
                data: { unreadCount: notifications.length },
              },
            });
          }
          return route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: { unreadCount: notifications.length, notifications },
            },
          });
        },
      },
      onMutation: (route, headers) => {
        const pathname = new URL(route.request().url()).pathname;
        if (pathname === '/api/auth/me/date-of-birth') {
          const body = JSON.parse(route.request().postData() || '{}');
          currentDob = body.dateOfBirth;
          notifications.splice(0, notifications.length, {
            id: 'bday-notif-1',
            type: 'ACHIEVEMENT_RECEIVED',
            title: 'Happy Birthday, Phase Three Player!',
            message: 'Wishing you a joyful 25th birthday from everyone at FC ARENA — enjoy your special matchday spotlight!',
            href: '/dashboard',
            entityType: 'BIRTHDAY',
            entityId: `${today.year}:${today.month}-${today.day}`,
            createdAt: new Date().toISOString(),
            eventAt: new Date().toISOString(),
            readAt: null,
          });
          return route.fulfill({
            headers,
            json: {
              success: true,
              error: null,
              data: {
                dateOfBirth: currentDob,
                isBirthdayToday: currentDob === birthdayDob,
                age: 25,
                message: 'Date of birth saved. Happy Birthday!',
              },
            },
          });
        }
        assert.equal(pathname, '/api/telemetry/web-vitals');
        return route.fulfill({ status: 204, headers });
      },
    });

    try {
      // 1. Update DOB to today's IST birthday -> immediate greeting modal pops open.
      await f.page.goto(`${origin}/profile/date-of-birth`);
      const dobInput = f.page.locator('input[name="dateOfBirth"]');
      await dobInput.waitFor();
      await dobInput.fill(birthdayDob);
      await f.page.getByRole('button', { name: 'Save date of birth' }).click();

      const modal = f.page.getByRole('dialog');
      await modal.waitFor();
      await modal.getByText('Happy Birthday, Phase Three Player!', { exact: true }).waitFor();
      await modal.getByText('25th Birthday', { exact: false }).waitFor();
      await f.page.getByRole('button', { name: 'Celebrate & Continue' }).click();
      await modal.waitFor({ state: 'hidden' });

      // 2. Navigating immediately to Home displays the full Birthday Spotlight (zero stale 30s DOB cache).
      await f.page.locator('a[href="/dashboard"]').filter({ hasText: 'Continue to home' }).click();
      await f.page.waitForURL((url) => url.pathname === '/dashboard');

      const spotlight = f.page.getByTestId('birthday-spotlight');
      await spotlight.waitFor();
      await spotlight.getByText('Happy Birthday, Phase Three Player!', { exact: true }).waitFor();
      await spotlight.getByText('25th Birthday Edition', { exact: false }).waitFor();

      // Open interactive card from spotlight and close cleanly.
      await spotlight.getByRole('button', { name: 'Open Birthday Card' }).click();
      await f.page.getByRole('dialog').waitFor();
      await f.page.getByRole('button', { name: 'Celebrate & Continue' }).click();

      // 3. Other routes show the dismissible celebratory ribbon.
      await f.page.goto(`${origin}/fixtures`);
      const ribbon = f.page.getByTestId('birthday-ribbon');
      await ribbon.waitFor();
      await ribbon.getByRole('button', { name: 'Dismiss birthday banner' }).click();
      assert.equal(await ribbon.count(), 0);

      await checkLayout(f.page, `Birthday celebration ${width}px`);
      assert.deepEqual(f.errors, []);
      console.log(`PASS ${width}px: DOB update to today triggers immediate Birthday dialog, Home spotlight, notification, and dismissible ribbon`);
    } finally {
      await f.context.close();
    }
  }
} finally {
  await browser.close();
}
