export interface EventTimelineStage {
  key: 'REG' | 'GROUPS' | 'KO' | 'FINAL';
  label: string;
  window: string;
  detail: string;
}

export const DEFAULT_EVENT_TIMELINE: EventTimelineStage[] = [
  {
    key: 'REG',
    label: '1. Registration',
    window: 'Days 1–3',
    detail: 'Free solo entry, UID verification & automatic FIFO waitlist.',
  },
  {
    key: 'GROUPS',
    label: '2. 4-Player Groups',
    window: 'Days 4–6',
    detail: '1 match per day (7 AM – 7 AM IST). Min. 3 real matches each.',
  },
  {
    key: 'KO',
    label: '3. Knockouts',
    window: 'Days 8–12',
    detail: 'Top 2 advance per group. Live schedule on /watch/[code].',
  },
  {
    key: 'FINAL',
    label: '4. Grand Final',
    window: 'Days 13–14',
    detail: 'Final match + verified prize delivery proof & next cup alert.',
  },
];

export const DEFAULT_SAFETY_NOTICE =
  'Delivered via official redeem code/gift after verification. We never ask for your game password.';

export const DEFAULT_DISCLAIMER =
  'Unofficial free-to-play community tournament. Not affiliated with or endorsed by EA Sports.';

export function normalizeGameUid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .normalize('NFKC')
    .replace(/[\s\-_.]+/g, '')
    .toUpperCase();
  return cleaned.length >= 4 && cleaned.length <= 100 ? cleaned : null;
}

export function maskGameUid(raw: string | null | undefined): string | null {
  const normalized = normalizeGameUid(raw);
  if (!normalized) return null;
  const tail = normalized.slice(-4);
  return `••••${tail}`;
}

export function slugifyCampaign(name: string): string {
  let base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-');
  while (base.startsWith('-')) base = base.slice(1);
  while (base.endsWith('-')) base = base.slice(0, -1);
  base = base.slice(0, 62);
  while (base.endsWith('-')) base = base.slice(0, -1);
  return base || `event-cup-${Date.now().toString(36)}`;
}

export function isSafeHttpsUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function computeCurrentWindowBoundsIst(
  windowStartHourIst = 7,
  matchWindowHours = 24,
  now = new Date(),
): { windowStart: Date; windowEnd: Date; msRemaining: number } {
  const safeHour = Math.min(23, Math.max(0, Math.trunc(windowStartHourIst)));
  const safeHours = Math.max(1, Math.trunc(matchWindowHours));
  const istOffsetMs = 5.5 * 3_600_000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const startIst = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate(), safeHour, 0, 0, 0),
  );
  if (istNow.getTime() < startIst.getTime()) {
    startIst.setUTCDate(startIst.getUTCDate() - 1);
  }
  const windowStart = new Date(startIst.getTime() - istOffsetMs);
  const windowEnd = new Date(windowStart.getTime() + safeHours * 3_600_000);
  return {
    windowStart,
    windowEnd,
    msRemaining: Math.max(0, windowEnd.getTime() - now.getTime()),
  };
}

export function isWalkoverMarker(note: string | null | undefined): boolean {
  if (!note) return false;
  return /\[EVENT_CUP_WALKOVER\]|\[DOUBLE_FORFEIT\]/i.test(note);
}
