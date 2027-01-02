import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import test from 'node:test';

const source = stripTypeScriptTypes(
  readFileSync(new URL('../apps/web/src/lib/android-app-gate.ts', import.meta.url), 'utf8'),
  { mode: 'transform' },
);
const {
  buildAndroidIntentUrl,
  buildPlayStoreInstallUrl,
  isAndroidBrowserVisitor,
  isGatedAppPath,
  isProductionGateHost,
  PLAY_STORE_BASE_URL,
  sanitizeRelativePath,
} = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

test('gates all tournament, Event Cup, public share, watch, match, league, and Fantasy links', () => {
  for (const path of [
    '/event-cup',
    '/tournaments/53813c3a-2714-4d8c-8bcb-e52844ff4512',
    '/tournaments/abc/registration',
    '/public/tournaments',
    '/public/tournaments/FCA-T-001',
    '/public/players/FCA-P-000001',
    '/public/h2h/A/B',
    '/watch/LIVE123',
    '/matches/m1',
    '/leagues/l1',
    '/fantasy',
    '/fantasy/c1',
    '/elite-cup/t1',
    '/ucl-cup/t1',
  ]) {
    assert.equal(isGatedAppPath(path), true, `Expected gated: ${path}`);
  }
  assert.equal(isGatedAppPath('/register', '?ref=FCA-P-000001&utm_source=ig'), true);
});

test('gates only production fcarena.in hosts so local/CI tests remain unaffected', () => {
  assert.equal(isProductionGateHost('fcarena.in'), true);
  assert.equal(isProductionGateHost('WWW.FCARENA.IN'), true);
  assert.equal(isProductionGateHost('127.0.0.1'), false);
  assert.equal(isProductionGateHost('localhost'), false);
  assert.equal(isProductionGateHost('staging.example.invalid'), false);
});

test('never gates legal, auth, admin, or plain homepage routes', () => {
  for (const path of [
    '/',
    '/privacy',
    '/terms',
    '/account-deletion',
    '/about',
    '/help',
    '/safety',
    '/login',
    '/register',
    '/forgot-password',
    '/reset-password',
    '/verify-email',
    '/auth/social/callback',
    '/admin/system',
  ]) {
    assert.equal(isGatedAppPath(path), false, `Expected NOT gated: ${path}`);
  }
});

test('targets only Android browsers outside the installed app WebView and crawlers', () => {
  assert.equal(
    isAndroidBrowserVisitor('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/130.0.0.0 Mobile Safari/537.36'),
    true,
  );
  // Installed FC ARENA WebView (UA or JS bridge)
  assert.equal(
    isAndroidBrowserVisitor('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0 FC-Arena-Android/1.0.24'),
    false,
  );
  assert.equal(
    isAndroidBrowserVisitor('Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/130.0', { hasNativeBridge: true }),
    false,
  );
  // iOS stays on website
  assert.equal(
    isAndroidBrowserVisitor('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Safari/604.1'),
    false,
  );
  // Desktop stays on website
  assert.equal(
    isAndroidBrowserVisitor('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0'),
    false,
  );
  // Link preview bots stay ungated so OG images/titles render
  assert.equal(isAndroidBrowserVisitor('WhatsApp/2.24.20 A'), false);
  assert.equal(isAndroidBrowserVisitor('Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)'), false);
});

test('builds safe Play Store referrer and Android intent URLs', () => {
  assert.equal(sanitizeRelativePath('//evil.com/x', '?a=1'), '/dashboard?a=1');
  const storeUrl = buildPlayStoreInstallUrl('/tournaments/abc', '?ref=FCA-P-1&utm_source=whatsapp&evil=ignored');
  assert.ok(storeUrl.startsWith(`${PLAY_STORE_BASE_URL}&referrer=`));
  const decoded = decodeURIComponent(storeUrl.split('&referrer=')[1]);
  assert.equal(decoded, 'fc_path=%2Ftournaments%2Fabc&ref=FCA-P-1&utm_source=whatsapp');

  const intentUrl = buildAndroidIntentUrl('/event-cup', '?ref=FCA-P-1');
  assert.ok(intentUrl.startsWith('intent://fcarena.in/event-cup?ref=FCA-P-1#Intent;scheme=https;package=in.fcarena.app;S.browser_fallback_url='));
  assert.ok(intentUrl.endsWith(';end'));
});

test('truncates long referrer parameters before encoding so percent escapes are never split', () => {
  const longPath = '/tournaments/' + 'a/b/c/d/'.repeat(30);
  const query =
    `?ref=${'FCA/'.repeat(30)}` +
    `&utm_source=${'wa/'.repeat(40)}` +
    `&utm_medium=${'social/'.repeat(20)}` +
    `&utm_campaign=${'கூட்டம்/'.repeat(20)}` +
    `&utm_content=${'card/'.repeat(25)}`;
  const storeUrl = buildPlayStoreInstallUrl(longPath, query);
  const rawEncoded = storeUrl.split('&referrer=')[1];
  const decodedReferrer = decodeURIComponent(rawEncoded);
  assert.ok(decodedReferrer.length <= 512, `Expected referrer <= 512 chars, got ${decodedReferrer.length}`);
  assert.equal(/%(?![0-9A-Fa-f]{2})/.test(decodedReferrer), false, `Broken percent escape in: ${decodedReferrer}`);
  const parsed = new URLSearchParams(decodedReferrer);
  assert.ok(parsed.get('fc_path')?.startsWith('/tournaments/'));
});
