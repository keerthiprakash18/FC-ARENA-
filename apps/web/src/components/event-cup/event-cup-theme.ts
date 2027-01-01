export type EventCupThemeKey = 'TOTS' | 'TOTY' | 'UCL' | 'CLASSIC';

export interface EventCupThemeTokens {
  label: string;
  bg1: string;
  bg2: string;
  accent: string;
  accentSoft: string;
  gold: string;
  glow: string;
  badgeText: string;
}

export const EVENT_CUP_THEMES: Record<EventCupThemeKey, EventCupThemeTokens> = {
  TOTS: {
    label: 'TOTS · Emerald Gold',
    bg1: '#0C1722',
    bg2: '#0F2426',
    accent: '#10B981',
    accentSoft: 'rgba(16, 185, 129, 0.18)',
    gold: '#D9B977',
    glow: 'rgba(217, 185, 119, 0.24)',
    badgeText: '#061510',
  },
  TOTY: {
    label: 'TOTY · Royal Gold',
    bg1: '#081426',
    bg2: '#10264A',
    accent: '#3B82F6',
    accentSoft: 'rgba(59, 130, 246, 0.20)',
    gold: '#D9B977',
    glow: 'rgba(59, 130, 246, 0.26)',
    badgeText: '#061124',
  },
  UCL: {
    label: 'UCL · Starlight Cyan',
    bg1: '#070E20',
    bg2: '#0E203C',
    accent: '#38BDF8',
    accentSoft: 'rgba(56, 189, 248, 0.20)',
    gold: '#D9B977',
    glow: 'rgba(56, 189, 248, 0.26)',
    badgeText: '#05131E',
  },
  CLASSIC: {
    label: 'Obsidian · Champagne Gold',
    bg1: '#0C1722',
    bg2: '#142436',
    accent: '#D9B977',
    accentSoft: 'rgba(217, 185, 119, 0.18)',
    gold: '#D9B977',
    glow: 'rgba(217, 185, 119, 0.26)',
    badgeText: '#0C1722',
  },
};

export function resolveEventTheme(raw: string | null | undefined): EventCupThemeTokens {
  const key = (raw ?? 'TOTS').toUpperCase() as EventCupThemeKey;
  return EVENT_CUP_THEMES[key] ?? EVENT_CUP_THEMES.TOTS;
}

export interface EventCampaignSummary {
  id: string;
  slug: string;
  name: string;
  tournamentId: string;
  tournamentCode: string;
  tournamentStatus: string;
  leagueId?: string | null;
  leagueName?: string | null;
  ballonSeason?: {
    id: string;
    name: string;
    status: string;
    minimumMatches: number;
  } | null;
  competitionFormat?: string;
  formatLabel?: string;
  editionLabel: string;
  theme: EventCupThemeKey;
  status: 'DRAFT' | 'OPEN' | 'LIVE' | 'COMPLETED' | 'ARCHIVED';
  slotCap: number;
  slotsFilled: number;
  slotsLeft: number;
  waitlistCount: number;
  isFull: boolean;
  registrationDeadlineAt: string | null;
  startAt?: string | null;
  endAt?: string | null;
  shareUrl?: string;
  fixtureCount?: number;
  completedMatchesCount?: number;
  canDelete?: boolean;
  deleteBlockReason?: string | null;
  windowStartHourIst: number;
  matchWindowHours: number;
  graceMinutes: number;
  walkoverScore: number;
  maxExtensionsPerPlayer: number;
  currentWindow: {
    startsAt: string;
    endsAt: string;
    msRemaining: number;
  };
  prizes: {
    first: string;
    second: string;
    topReferrer: string;
    semiFinalistPerk: string | null;
  };
  safetyNotice: string;
  disclaimerText: string;
  sponsor: {
    enabled: boolean;
    name: string | null;
    url: string | null;
  };
  timeline: Array<{ key: string; label: string; window: string; detail: string }>;
  popup: { enabled: boolean; version: number };
  bannerImageUrl: string | null;
  whatsappGroupUrl?: string | null;
  watchUrl: string;
  proof: {
    winnerName: string | null;
    winnerPlayerCode: string | null;
    finalScoreLabel: string | null;
    prizeRefId: string | null;
    prizeDeliveredAt: string | null;
    proofVerifiedAt: string;
    proofNote: string | null;
  } | null;
  alertOptInCount?: number;
  pendingClaimsCount?: number;
}

/** Grapheme-safe initials so Tamil vowel signs (e.g. கா, கி) are never split across code units. */
export function graphemeInitials(name: string): string {
  const cleaned = name.trim();
  if (!cleaned) return 'FC';
  const SegmenterCtor = (
    Intl as unknown as {
      Segmenter?: new (
        locales?: string | string[],
        options?: { granularity: 'grapheme' },
      ) => { segment: (input: string) => Iterable<{ segment: string }> };
    }
  ).Segmenter;
  const words = cleaned.split(/\s+/).filter(Boolean);
  const firstGrapheme = (word: string): string => {
    if (SegmenterCtor) {
      const seg = new SegmenterCtor(undefined, { granularity: 'grapheme' });
      for (const part of seg.segment(word)) return part.segment;
    }
    return [...word][0] ?? '';
  };
  if (words.length === 1) {
    if (SegmenterCtor) {
      const seg = new SegmenterCtor(undefined, { granularity: 'grapheme' });
      const list = [...seg.segment(words[0])].map((p) => p.segment);
      return list.slice(0, 2).join('').toUpperCase();
    }
    return [...words[0]].slice(0, 2).join('').toUpperCase();
  }
  return `${firstGrapheme(words[0])}${firstGrapheme(words[1])}`.toUpperCase();
}

export function formatRemaining(ms: number): string {
  if (ms <= 0) return 'Window closing';
  const totalMinutes = Math.floor(ms / 60_000);
  const hours = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return hours > 0 ? `${hours}h ${mins}m left` : `${mins}m left`;
}

export function formatIstShort(iso: string | null | undefined): string {
  if (!iso) return 'TBA';
  try {
    return `${new Date(iso).toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      hour: 'numeric',
      minute: '2-digit',
    })} IST`;
  } catch {
    return 'TBA';
  }
}

/** Formats an ISO timestamp as `YYYY-MM-DDTHH:mm` in Asia/Kolkata (+05:30) for `<input type="datetime-local">`. */
export function toIstDateTimeLocal(iso: string | null | undefined): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const istMs = date.getTime() + 5.5 * 3_600_000;
  return new Date(istMs).toISOString().slice(0, 16);
}

/** Interprets a `<input type="datetime-local">` value as Asia/Kolkata (+05:30) and returns ISO UTC. */
export function fromIstDateTimeLocal(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(`${trimmed}:00+05:30`);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

export function getEventCupShareUrl(campaign: Pick<EventCampaignSummary, 'slug' | 'shareUrl'>): string {
  return campaign.shareUrl || `https://fcarena.in/event-cup?slug=${encodeURIComponent(campaign.slug)}`;
}

export function buildEventShareMessage(campaign: EventCampaignSummary): string {
  const lines = [
    `🏆 ${campaign.name} (Free Entry)`,
    campaign.startAt ? `📅 Starts: ${formatIstShort(campaign.startAt)}` : null,
    campaign.registrationDeadlineAt ? `⏳ Reg Closes: ${formatIstShort(campaign.registrationDeadlineAt)}` : null,
    `🎮 ${campaign.formatLabel || 'Event Cup'} · ${campaign.slotCap} Slots`,
    `🎁 1st Prize: ${campaign.prizes.first}`,
    `👉 Join Free: ${getEventCupShareUrl(campaign)}`,
  ].filter((l): l is string => Boolean(l));
  return lines.join('\n');
}
