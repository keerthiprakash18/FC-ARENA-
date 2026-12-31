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

export function resolveCompetitionShape(
  rawFormat: string | null | undefined,
  rawLegType?: string | null,
  rawQualifiers?: number | null,
): {
  competitionFormat: 'GROUP_STAGE_KNOCKOUT' | 'LEAGUE_ROUND_ROBIN' | 'DOUBLE_ROUND_ROBIN' | 'SINGLE_ELIMINATION' | 'UCL_CUP';
  format: 'ROUND_ROBIN' | 'KNOCKOUT';
  groupMode: 'SINGLE_GROUP' | 'MULTIPLE_GROUPS';
  legType: 'SINGLE_LEG' | 'HOME_AWAY';
  qualifiersPerGroup: number | null;
  formatLabel: string;
} {
  const fmt = (rawFormat || 'GROUP_STAGE_KNOCKOUT').toUpperCase();
  if (fmt === 'LEAGUE_ROUND_ROBIN') {
    return {
      competitionFormat: 'LEAGUE_ROUND_ROBIN',
      format: 'ROUND_ROBIN',
      groupMode: 'SINGLE_GROUP',
      legType: rawLegType === 'HOME_AWAY' ? 'HOME_AWAY' : 'SINGLE_LEG',
      qualifiersPerGroup: null,
      formatLabel: rawLegType === 'HOME_AWAY' ? 'League (2 Legs)' : 'League Format',
    };
  }
  if (fmt === 'DOUBLE_ROUND_ROBIN') {
    return {
      competitionFormat: 'DOUBLE_ROUND_ROBIN',
      format: 'ROUND_ROBIN',
      groupMode: 'SINGLE_GROUP',
      legType: 'HOME_AWAY',
      qualifiersPerGroup: null,
      formatLabel: 'League (Home & Away)',
    };
  }
  if (fmt === 'SINGLE_ELIMINATION') {
    return {
      competitionFormat: 'SINGLE_ELIMINATION',
      format: 'KNOCKOUT',
      groupMode: 'SINGLE_GROUP',
      legType: rawLegType === 'HOME_AWAY' ? 'HOME_AWAY' : 'SINGLE_LEG',
      qualifiersPerGroup: null,
      formatLabel: rawLegType === 'HOME_AWAY' ? 'Knockout (2 Legs)' : 'Knockout Cup',
    };
  }
  if (fmt === 'UCL_CUP') {
    return {
      competitionFormat: 'UCL_CUP',
      format: 'ROUND_ROBIN',
      groupMode: 'MULTIPLE_GROUPS',
      legType: rawLegType === 'HOME_AWAY' ? 'HOME_AWAY' : 'SINGLE_LEG',
      qualifiersPerGroup: rawQualifiers ?? 2,
      formatLabel: 'Champions Cup',
    };
  }
  return {
    competitionFormat: 'GROUP_STAGE_KNOCKOUT',
    format: 'ROUND_ROBIN',
    groupMode: 'MULTIPLE_GROUPS',
    legType: rawLegType === 'HOME_AWAY' ? 'HOME_AWAY' : 'SINGLE_LEG',
    qualifiersPerGroup: rawQualifiers ?? 2,
    formatLabel: 'Groups + Knockout',
  };
}

export interface EventScheduleDates {
  registrationDeadlineAt?: Date | null;
  startAt?: Date | null;
  endAt?: Date | null;
}

export function formatIstCompact(date: Date | null | undefined): string | null {
  if (!date || Number.isNaN(date.getTime())) return null;
  try {
    return `${date.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })} IST`;
  } catch {
    return null;
  }
}

export function validateEventScheduleDates(dates: EventScheduleDates): string | null {
  const reg = dates.registrationDeadlineAt ?? null;
  const start = dates.startAt ?? null;
  const end = dates.endAt ?? null;
  if (reg && Number.isNaN(reg.getTime())) return 'Registration close date is invalid.';
  if (start && Number.isNaN(start.getTime())) return 'Tournament start date is invalid.';
  if (end && Number.isNaN(end.getTime())) return 'Tournament end date is invalid.';
  if (reg && start && reg.getTime() > start.getTime()) {
    return 'Registration close date must be on or before the tournament start date.';
  }
  if (start && end && end.getTime() < start.getTime()) {
    return 'Tournament end date must be on or after the start date.';
  }
  if (reg && end && reg.getTime() > end.getTime()) {
    return 'Registration close date must be on or before the end date.';
  }
  return null;
}

export function buildEventTimeline(
  formatLabel: string,
  competitionFormat: string,
  dates?: EventScheduleDates,
): EventTimelineStage[] {
  const regLabel = formatIstCompact(dates?.registrationDeadlineAt)
    ? `Closes ${formatIstCompact(dates?.registrationDeadlineAt)}`
    : 'Open';
  const startLabel = formatIstCompact(dates?.startAt)
    ? `Starts ${formatIstCompact(dates?.startAt)}`
    : null;
  const endLabel = formatIstCompact(dates?.endAt)
    ? `Ends ${formatIstCompact(dates?.endAt)}`
    : null;

  if (competitionFormat === 'SINGLE_ELIMINATION') {
    return [
      { key: 'REG', label: '1. Registration', window: regLabel, detail: 'Free solo entry, UID verification & FIFO waitlist.' },
      { key: 'GROUPS', label: '2. Early Rounds', window: startLabel || 'Knockout', detail: 'Win-or-out bracket on a 24h match window.' },
      { key: 'KO', label: '3. Semi-Finals', window: 'Top 4', detail: 'Live bracket updates on /watch/[code].' },
      { key: 'FINAL', label: '4. Grand Final', window: endLabel || 'Final', detail: 'Final match + verified prize delivery proof.' },
    ];
  }
  if (competitionFormat === 'LEAGUE_ROUND_ROBIN' || competitionFormat === 'DOUBLE_ROUND_ROBIN') {
    return [
      { key: 'REG', label: '1. Registration', window: regLabel, detail: 'Free solo entry, UID verification & FIFO waitlist.' },
      { key: 'GROUPS', label: '2. League Table', window: startLabel || 'Matchdays', detail: 'Every player competes on the shared standings table.' },
      { key: 'KO', label: '3. Title Race', window: 'Final Weeks', detail: 'Points & GD decide the champion on /watch/[code].' },
      { key: 'FINAL', label: '4. Prize Proof', window: endLabel || 'Finish', detail: 'Verified delivery proof & next event alert.' },
    ];
  }
  return [
    { key: 'REG', label: '1. Registration', window: regLabel, detail: 'Free solo entry, UID verification & FIFO waitlist.' },
    { key: 'GROUPS', label: `2. ${formatLabel}`, window: startLabel || 'Stage 1', detail: '24h daily window (7 AM – 7 AM IST) with verified OCR.' },
    { key: 'KO', label: '3. Knockouts', window: 'Stage 2', detail: 'Top qualifiers advance. Live table on /watch/[code].' },
    { key: 'FINAL', label: '4. Grand Final', window: endLabel || 'Final', detail: 'Final match + verified prize delivery proof.' },
  ];
}

export function isWalkoverMarker(note: string | null | undefined): boolean {
  if (!note) return false;
  return /\[EVENT_CUP_WALKOVER\]|\[DOUBLE_FORFEIT\]/i.test(note);
}
