/**
 * Validate user- or API-supplied URLs before binding to `<a href>` so
 * `javascript:`, `data:`, and other non-HTTP(S) schemes can never execute.
 */
export function safeHttpUrl(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

/**
 * Restrict remote Play Store URLs to the official FC ARENA listing.
 */
export function safePlayStoreUrl(
  raw: string | null | undefined,
  fallback = 'https://play.google.com/store/apps/details?id=in.fcarena.app',
): string {
  const safe = safeHttpUrl(raw);
  if (!safe) return fallback;
  try {
    const parsed = new URL(safe);
    if (
      parsed.protocol === 'https:' &&
      parsed.hostname.toLowerCase() === 'play.google.com' &&
      parsed.pathname === '/store/apps/details' &&
      parsed.searchParams.get('id') === 'in.fcarena.app'
    ) {
      return parsed.toString();
    }
  } catch {
    return fallback;
  }
  return fallback;
}
