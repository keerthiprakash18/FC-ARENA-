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

export function buildPlayStoreInstallUrl(pathname: string, search = ''): string {
  const safePath = sanitizeRelativePath(pathname, search);
  const pathOnly = safePath.split('?')[0] || '/dashboard';
  const incoming = new URLSearchParams(
    safePath.includes('?') ? safePath.slice(safePath.indexOf('?') + 1) : '',
  );
  const referrer = new URLSearchParams();
  referrer.set('fc_path', pathOnly);
  for (const key of ['ref', 'utm_source', 'utm_medium', 'utm_campaign', 'utm_content']) {
    const val = incoming.get(key);
    if (val) referrer.set(key, val.slice(0, 120));
  }
  const encodedReferrer = encodeURIComponent(referrer.toString().slice(0, 512));
  return `${PLAY_STORE_BASE_URL}&referrer=${encodedReferrer}`;
}

export function buildAndroidIntentUrl(pathname: string, search = ''): string {
  const safePath = sanitizeRelativePath(pathname, search);
  const fallback = encodeURIComponent(buildPlayStoreInstallUrl(pathname, search));
  return `intent://fcarena.in${safePath}#Intent;scheme=https;package=${PLAY_STORE_PACKAGE};S.browser_fallback_url=${fallback};end`;
}
