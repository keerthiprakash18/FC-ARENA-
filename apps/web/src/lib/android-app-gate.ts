export const PLAY_STORE_PACKAGE = 'in.fcarena.app';
export const PLAY_STORE_BASE_URL = `https://play.google.com/store/apps/details?id=${PLAY_STORE_PACKAGE}`;

const EXCLUDED_EXACT = new Set([
  '/',
  '/privacy',
  '/terms',
  '/account-deletion',
  '/about',
  '/help',
  '/safety',
  '/login',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/auth/social/callback',
  '/web-release',
  '/opengraph-image',
  '/robots.txt',
  '/sitemap.xml',
]);

const GATED_PREFIXES = [
  '/event-cup',
  '/events',
  '/tournaments',
  '/public/tournaments',
  '/public/players',
  '/public/h2h',
  '/watch',
  '/matches',
  '/leagues',
  '/fantasy',
  '/elite-cup',
  '/ucl-cup',
  '/awards',
  '/leaderboards',
  '/discover',
] as const;

const BOT_OR_PREVIEW_RE =
  /bot|crawl|spider|googlebot|bingbot|facebookexternalhit|twitterbot|telegrambot|slackbot|discordbot|linkedinbot|pinterest|lighthouse|headlesschrome|playwright|whatsapp\/\d/i;

const IOS_RE = /iPhone|iPad|iPod/i;

export function sanitizeRelativePath(pathname: string, search = ''): string {
  const cleanPath =
    pathname.startsWith('/') && !pathname.startsWith('//') && !/[\\\r\n#]/.test(pathname)
      ? pathname
      : '/dashboard';
  const cleanSearch =
    search && search.startsWith('?') && !/[\\\r\n#]/.test(search)
      ? search
      : '';
  return `${cleanPath}${cleanSearch}`;
}

export function isProductionGateHost(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase();
  return clean === 'fcarena.in' || clean === 'www.fcarena.in';
}

export function isGatedAppPath(pathname: string, search = ''): boolean {
  const normalized = pathname.replace(/\/+$/, '') || '/';
  if (EXCLUDED_EXACT.has(normalized) || normalized.startsWith('/admin')) {
    return false;
  }
  if (normalized === '/register') {
    const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
    return Boolean(
      params.get('ref') ||
        params.get('utm_source') ||
        params.get('utm_campaign') ||
        params.get('tournament') ||
        params.get('event'),
    );
  }
  return GATED_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`),
  );
}

export function isAndroidBrowserVisitor(
  userAgent: string,
  options: { hasNativeBridge?: boolean; maxTouchPoints?: number } = {},
): boolean {
  if (options.hasNativeBridge) return false;
  if (!userAgent) return false;
  if (/FC-Arena-Android\//i.test(userAgent)) return false;
  if (IOS_RE.test(userAgent)) return false;
  if (BOT_OR_PREVIEW_RE.test(userAgent)) return false;
  return /Android/i.test(userAgent);
}

const MAX_REFERRER_LENGTH = 512;

function trimRawToFit(referrer: URLSearchParams, key: string, rawValue: string, maxRawChars: number): boolean {
  const chars = Array.from(rawValue).slice(0, maxRawChars);
  if (chars.length === 0) return false;
  referrer.set(key, chars.join(''));
  if (referrer.toString().length <= MAX_REFERRER_LENGTH) return true;
  // Binary-search the longest raw prefix whose URL-encoded form fits within MAX_REFERRER_LENGTH
  // so percent-encoded sequences like %2F are never sliced mid-sequence.
  let lo = 0;
  let hi = chars.length;
  let best = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (mid === 0) {
      referrer.delete(key);
    } else {
      referrer.set(key, chars.slice(0, mid).join(''));
    }
    if (referrer.toString().length <= MAX_REFERRER_LENGTH) {
      best = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  if (best === 0) {
    referrer.delete(key);
    return false;
  }
  referrer.set(key, chars.slice(0, best).join(''));
  return true;
}

export function buildPlayStoreInstallUrl(pathname: string, search = ''): string {
  const safePath = sanitizeRelativePath(pathname, search);
  const pathOnly = safePath.split('?')[0] || '/dashboard';
  const incoming = new URLSearchParams(
    safePath.includes('?') ? safePath.slice(safePath.indexOf('?') + 1) : '',
  );
  const referrer = new URLSearchParams();
  trimRawToFit(referrer, 'fc_path', pathOnly, 240);
  for (const key of ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
    const val = incoming.get(key);
    if (!val) continue;
    if (!trimRawToFit(referrer, key, val, 120)) break;
  }
  const encodedReferrer = encodeURIComponent(referrer.toString());
  return `${PLAY_STORE_BASE_URL}&referrer=${encodedReferrer}`;
}

export function buildAndroidIntentUrl(pathname: string, search = ''): string {
  const safePath = sanitizeRelativePath(pathname, search);
  const fallback = encodeURIComponent(buildPlayStoreInstallUrl(pathname, search));
  return `intent://fcarena.in${safePath}#Intent;scheme=https;package=${PLAY_STORE_PACKAGE};S.browser_fallback_url=${fallback};end`;
}
