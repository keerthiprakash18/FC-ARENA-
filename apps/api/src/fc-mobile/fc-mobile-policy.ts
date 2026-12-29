import { createHash } from 'node:crypto';

export type FcMobileItemType = 'LIVE' | 'UPCOMING' | 'LEAK' | 'RUMOR' | 'REDEEM_CODE' | 'GUIDE';
export type FcMobileConfidence = 'CONFIRMED' | 'LIKELY' | 'RUMOR';
export type FcMobileStatus = 'DRAFT' | 'PUBLISHED' | 'ENDED' | 'EXPIRED' | 'HIDDEN';

export const OFFICIAL_REDEEM_PORTAL_URL = 'https://redeem.fcm.ea.com/';
export const RENDERZ_REDEEM_URL = 'https://renderz.app/redeem-codes';
export const RENDERZ_CALENDAR_URL = 'https://renderz.app/calendar';
export const RENDERZ_PROGRAMS_URL = 'https://renderz.app/programs';
export const RADIOTIMES_CODES_URL = 'https://www.radiotimes.com/technology/gaming/fc-mobile-redeem-codes/';
export const EA_OFFICIAL_NEWS_URL = 'https://www.ea.com/games/ea-sports-fc/fc-mobile/news';

export const FC_MOBILE_DISCLAIMER =
  'Unofficial community hub. Not affiliated with or endorsed by Electronic Arts Inc. All trademarks belong to their respective owners.';

export interface ParsedFeedItem {
  title: string;
  summary: string;
  sourceLabel: string;
  sourceUrl: string;
  publishedAt: Date | null;
}

export interface FcMobileCandidate {
  title: string;
  type: FcMobileItemType;
  confidence: FcMobileConfidence;
  status: FcMobileStatus;
  summary: string;
  keyRewards: string[];
  redeemCode: string | null;
  startsAt: Date | null;
  endsAt: Date | null;
  sourceLabel: string;
  sourceUrl: string;
  sourceHash: string;
}

export interface ParsedRadioTimesResult {
  active: FcMobileCandidate[];
  expiredCodes: string[];
}

export interface FcMobileProgramRef {
  name: string;
  slug: string;
  url: string;
}

export interface FcMobilePlayerCard {
  id: string;
  name: string;
  rating: number;
  position: string;
  program: string;
  programSlug: string;
  playerUrl: string;
}

export function validateHttpsSourceUrl(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length < 10 || trimmed.length > 500) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^\d{1,3}(\.\d{1,3}){3}$/.test(host) ||
      host.includes(':')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function normalizeRedeemCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const code = raw.trim().toUpperCase();
  if (!/^[A-Z0-9]{5,24}$/.test(code)) return null;
  const bannedWords = new Set([
    'EVENT',
    'MOBILE',
    'LEAKS',
    'RUMOR',
    'CODES',
    'REDEEM',
    'GUIDE',
    'UPDATE',
    'HTTPS',
    'ACTIVE',
    'EXPIRED',
    'LATEST',
  ]);
  if (bannedWords.has(code)) return null;
  return code;
}

export function extractRedeemCodeFromText(text: string): string | null {
  const regex =
    /(?:redeem\s*code|promo\s*code|gift\s*code|new\s*code|active\s*code|code\s*[:\-–])\s*["'`]?([A-Z0-9]{6,22})["'`]?/i;
  const match = text.match(regex);
  if (match?.[1]) {
    const normalized = normalizeRedeemCode(match[1]);
    if (normalized && (/\d/.test(normalized) || normalized.length >= 8)) {
      return normalized;
    }
  }
  return null;
}

export function classifyItemType(title: string, summary: string, redeemCode: string | null): FcMobileItemType {
  if (redeemCode) return 'REDEEM_CODE';
  const combined = `${title} ${summary}`.toLowerCase();
  if (/\b(leak|leaked|datamine|upcoming card|teaser)\b/.test(combined)) return 'LEAK';
  if (/\b(rumor|rumour|speculation|predicted|possible)\b/.test(combined)) return 'RUMOR';
  if (/\b(redeem|promo code|gift code|guide|tips|f2p|how to get|how to redeem|shard|best formation)\b/.test(combined)) {
    return 'GUIDE';
  }
  if (/\b(upcoming|coming soon|next week|drops on|reveal|livestream)\b/.test(combined)) return 'UPCOMING';
  return 'LIVE';
}

export function classifyConfidence(sourceUrl: string, corroboratingSources = 1): FcMobileConfidence {
  try {
    const host = new URL(sourceUrl).hostname.toLowerCase();
    if (host === 'ea.com' || host.endsWith('.ea.com')) return 'CONFIRMED';
  } catch {
    return 'RUMOR';
  }
  if (corroboratingSources >= 2) return 'LIKELY';
  return 'RUMOR';
}

export function computeSourceHash(sourceUrl: string, title: string, redeemCode: string | null): string {
  const key = redeemCode ? `code:${redeemCode}` : `${sourceUrl.trim().toLowerCase()}|${title.trim().toLowerCase()}`;
  return createHash('sha256').update(key).digest('hex');
}

export function shouldAutoHideByVotes(votesWorked: number, votesExpired: number): boolean {
  return votesExpired >= 5 && votesExpired > votesWorked * 2;
}

const HTML_ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&apos;': "'",
  '&nbsp;': ' ',
  '&ndash;': '–',
  '&mdash;': '—',
  '&rsquo;': '’',
  '&lsquo;': '‘',
  '&trade;': '™',
};

function decodeEntitiesOnce(input: string): string {
  return input.replace(
    /&(amp|lt|gt|quot|#39|apos|nbsp|ndash|mdash|rsquo|lsquo|trade);/gi,
    (entity) => HTML_ENTITIES[entity.toLowerCase()] ?? entity,
  );
}

function stripCdata(input: string): string {
  const startMarker = '<![CDATA[';
  const endMarker = ']]>';
  let result = '';
  let cursor = 0;
  while (cursor < input.length) {
    const start = input.indexOf(startMarker, cursor);
    if (start === -1) {
      result += input.slice(cursor);
      break;
    }
    const contentStart = start + startMarker.length;
    const end = input.indexOf(endMarker, contentStart);
    if (end === -1) {
      result += input.slice(cursor);
      break;
    }
    result += input.slice(cursor, start) + input.slice(contentStart, end);
    cursor = end + endMarker.length;
  }
  return result;
}

function stripTagsLinear(input: string): string {
  let result = '';
  let inTag = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (ch === '<') {
      inTag = true;
      result += ' ';
    } else if (ch === '>') {
      inTag = false;
    } else if (!inTag) {
      result += ch;
    }
  }
  return result;
}

function stripBlockLinear(html: string, tagName: string): string {
  const lower = html.toLowerCase();
  const openToken = `<${tagName}`;
  const closeToken = `</${tagName}>`;
  let result = '';
  let cursor = 0;
  while (cursor < html.length) {
    const start = lower.indexOf(openToken, cursor);
    if (start === -1) {
      result += html.slice(cursor);
      break;
    }
    const nextChar = lower[start + openToken.length];
    if (nextChar && nextChar !== '>' && nextChar !== ' ' && nextChar !== '\n' && nextChar !== '\t') {
      result += html.slice(cursor, start + openToken.length);
      cursor = start + openToken.length;
      continue;
    }
    result += html.slice(cursor, start) + ' ';
    const close = lower.indexOf(closeToken, start + openToken.length);
    if (close === -1) break;
    cursor = close + closeToken.length;
  }
  return result;
}

export function sanitizeSummary(raw: string): string {
  return decodeEntitiesOnce(stripTagsLinear(stripCdata(raw)))
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
}

export function cleanNewsTitle(rawTitle: string, sourceLabel: string): string {
  let cleaned = sanitizeSummary(rawTitle).replace(/^\[source analysis\]\s*/i, '');
  const trimmedSource = sourceLabel.trim();
  if (trimmedSource) {
    const suffix = ` - ${trimmedSource}`;
    if (cleaned.toLowerCase().endsWith(suffix.toLowerCase()) && cleaned.length > suffix.length + 12) {
      cleaned = cleaned.slice(0, cleaned.length - suffix.length).trim();
    }
  }
  return cleaned.slice(0, 180);
}

function readTag(block: string, tag: string): string {
  const match = block.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  return match?.[1] ? sanitizeSummary(match[1]) : '';
}

function readAtomLink(block: string): string {
  const hrefMatch = block.match(/<link[^>]+href=["']([^"']+)["'][^>]*>/i);
  if (hrefMatch?.[1]) return hrefMatch[1].trim();
  return readTag(block, 'link');
}

function extractLinesLinear(html: string): string[] {
  const noScripts = stripBlockLinear(stripBlockLinear(html, 'script'), 'style');
  const lines: string[] = [];
  let current = '';
  let inTag = false;
  let tagBuf = '';
  for (let i = 0; i < noScripts.length; i += 1) {
    const ch = noScripts[i];
    if (ch === '<') {
      inTag = true;
      tagBuf = '';
    } else if (ch === '>') {
      inTag = false;
      const tag = tagBuf.trim().toLowerCase().split(/\s+/)[0] ?? '';
      if (
        tag === 'br' ||
        tag === '/p' ||
        tag === '/div' ||
        tag === '/li' ||
        tag === '/h1' ||
        tag === '/h2' ||
        tag === '/h3' ||
        tag === '/h4' ||
        tag === '/span' ||
        tag === '/a'
      ) {
        const line = decodeEntitiesOnce(current).replace(/\s+/g, ' ').trim();
        if (line) lines.push(line);
        current = '';
      } else {
        current += ' ';
      }
    } else if (inTag) {
      if (tagBuf.length < 32) tagBuf += ch;
    } else {
      current += ch;
    }
  }
  const tail = decodeEntitiesOnce(current).replace(/\s+/g, ' ').trim();
  if (tail) lines.push(tail);
  return lines;
}

interface JsonLdListItem {
  name?: string;
  description?: string;
  url?: string;
}

interface JsonLdItemList {
  name: string;
  items: JsonLdListItem[];
}

function extractJsonLdItemLists(html: string): JsonLdItemList[] {
  const lists: JsonLdItemList[] = [];
  const lower = html.toLowerCase();
  const marker = 'application/ld+json';
  let cursor = 0;
  while (cursor < html.length) {
    const hit = lower.indexOf(marker, cursor);
    if (hit === -1) break;
    const openEnd = html.indexOf('>', hit);
    if (openEnd === -1) break;
    const close = lower.indexOf('</script>', openEnd + 1);
    if (close === -1) break;
    const rawJson = html.slice(openEnd + 1, close).trim();
    cursor = close + 9;
    try {
      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const nodes: Array<Record<string, unknown>> = Array.isArray(parsed['@graph'])
        ? (parsed['@graph'] as Array<Record<string, unknown>>)
        : [parsed];
      for (const node of nodes) {
        if (node?.['@type'] !== 'ItemList' || !Array.isArray(node.itemListElement)) continue;
        const name = typeof node.name === 'string' ? node.name : '';
        const items = node.itemListElement
          .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
          .map((entry) => ({
            name: typeof entry.name === 'string' ? entry.name : undefined,
            description: typeof entry.description === 'string' ? entry.description : undefined,
            url: typeof entry.url === 'string' ? entry.url : undefined,
          }));
        lists.push({ name, items });
      }
    } catch {
      // Ignore malformed JSON-LD blocks cleanly.
    }
  }
  return lists;
}

function parseMonthDate(monthStr: string, dayStr: string, year: number): Date | null {
  const months: Record<string, number> = {
    jan: 0,
    feb: 1,
    mar: 2,
    apr: 3,
    may: 4,
    jun: 5,
    jul: 6,
    aug: 7,
    sep: 8,
    oct: 9,
    nov: 10,
    dec: 11,
  };
  const m = months[monthStr.slice(0, 3).toLowerCase()];
  const d = Number.parseInt(dayStr, 10);
  if (m === undefined || !Number.isFinite(d) || d < 1 || d > 31) return null;
  const parsed = new Date(Date.UTC(year, m, d, 1, 0, 0));
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function parseDateRangeText(text: string, fallbackYear: number): { startsAt: Date | null; endsAt: Date | null } {
  const full = text.match(
    /\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2})(?:,\s*(\d{4}))?\s*[–—-]\s*(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+)?(\d{1,2})(?:,\s*(\d{4}))?/i,
  );
  if (!full) return { startsAt: null, endsAt: null };
  const endYear = full[6] ? Number.parseInt(full[6], 10) : full[3] ? Number.parseInt(full[3], 10) : fallbackYear;
  const startMonth = full[1];
  const endMonth = full[4] ?? startMonth;
  let startYear = full[3] ? Number.parseInt(full[3], 10) : endYear;
  const startsAt = parseMonthDate(startMonth, full[2], startYear);
  const endsAt = parseMonthDate(endMonth, full[5], endYear);
  if (startsAt && endsAt && startsAt > endsAt && !full[3]) {
    startYear = endYear - 1;
    return { startsAt: parseMonthDate(startMonth, full[2], startYear), endsAt };
  }
  return { startsAt, endsAt };
}

function inferReleaseDateFromLines(lines: string[], code: string, now: Date): Date | null {
  const idx = lines.findIndex((l) => l.toUpperCase() === code);
  if (idx === -1) return null;
  for (let offset = 1; offset <= 4; offset += 1) {
    const line = lines[idx + offset];
    if (!line) continue;
    const m = line.match(/Released\s+(\d{1,2})\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)/i);
    if (m) {
      let d = parseMonthDate(m[2], m[1], now.getUTCFullYear());
      if (d && d.getTime() > now.getTime() + 7 * 86_400_000) {
        d = parseMonthDate(m[2], m[1], now.getUTCFullYear() - 1);
      }
      return d;
    }
  }
  return null;
}

function titleCaseEventName(name: string): string {
  const acronyms = new Set(['EA', 'FC', 'UCL', 'UEL', 'UECL', 'TOTY', 'TOTS', 'POTM', 'AFC', 'OVR', 'II', 'III', 'IV']);
  if (name !== name.toUpperCase()) return name;
  return name
    .split(/\s+/)
    .map((word) => {
      const bare = word.replace(/[^A-Z0-9]/g, '');
      if (acronyms.has(bare) || bare.length <= 1) return word;
      return word[0] + word.slice(1).toLowerCase();
    })
    .join(' ');
}

/**
 * Extracts expired FC Mobile redeem codes listed on RenderZ below "Expired Redeem Codes".
 * Used strictly to auto-expire stale codes across the database.
 */
export function parseRenderzExpiredRedeemCodes(html: string): string[] {
  const markerIdx = html.toLowerCase().indexOf('expired redeem codes');
  if (markerIdx === -1) return [];
  const slice = html.slice(markerIdx);
  const lines = extractLinesLinear(slice);
  const expired: string[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < lines.length && expired.length < 250; i += 1) {
    const line = lines[i].trim();
    if (/^(how to redeem|why is my|faq|what are|footer|frequently asked)/i.test(line)) break;
    if (/^[A-Z0-9]{5,24}$/.test(line)) {
      const code = normalizeRedeemCode(line);
      if (code && !seen.has(code)) {
        seen.add(code);
        expired.push(code);
      }
    }
  }
  return expired;
}

/**
 * Extracts active FC Mobile redeem codes strictly from RenderZ JSON-LD ItemList ("Active Redeem Codes").
 * Fact-only (code + reward label + release date + source link); zero images or copied prose.
 */
export function parseRenderzRedeemCodes(html: string, now = new Date()): FcMobileCandidate[] {
  const lists = extractJsonLdItemLists(html);
  const codeList = lists.find((l) => l.name.toLowerCase().includes('redeem code'));
  if (!codeList) return [];
  const lines = extractLinesLinear(html);
  const out: FcMobileCandidate[] = [];
  const seen = new Set<string>();
  for (const entry of codeList.items) {
    const code = normalizeRedeemCode(entry.name);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    const reward = sanitizeSummary(entry.description ?? '').slice(0, 60);
    const releasedAt = inferReleaseDateFromLines(lines, code, now) ?? now;
    out.push({
      title: code,
      type: 'REDEEM_CODE',
      confidence: 'RUMOR',
      status: 'PUBLISHED',
      summary: reward ? `Reward: ${reward}. Redeem at EA's official portal.` : "Active FC Mobile redeem code. Redeem at EA's official portal.",
      keyRewards: reward ? [reward] : [],
      redeemCode: code,
      startsAt: releasedAt,
      endsAt: null,
      sourceLabel: 'RenderZ',
      sourceUrl: RENDERZ_REDEEM_URL,
      sourceHash: computeSourceHash(RENDERZ_REDEEM_URL, code, code),
    });
  }
  return out;
}

/**
 * Extracts active and expired redeem codes from Radio Times's structured list sections.
 * Fact-only (code + reward label + expired code list for automatic expiry).
 */
export function parseRadioTimesRedeemCodes(html: string, now = new Date()): ParsedRadioTimesResult {
  const lower = html.toLowerCase();
  const h1Pos = lower.indexOf('<h1');
  const article = h1Pos === -1 ? html : html.slice(h1Pos);
  const lines = extractLinesLinear(article);

  const active: FcMobileCandidate[] = [];
  const expiredCodes: string[] = [];
  const seenActive = new Set<string>();
  const seenExpired = new Set<string>();

  let mode: 'idle' | 'active' | 'expired' = 'idle';
  for (const raw of lines) {
    const line = raw.trim();
    const lc = line.toLowerCase();
    if (/^(latest|active|working)\s+(fc\s+mobile\s+)?(redeem\s+)?codes$/i.test(line)) {
      mode = 'active';
      continue;
    }
    if (/^expired\s+(fc\s+mobile\s+)?(redeem\s+)?codes$/i.test(line)) {
      mode = 'expired';
      continue;
    }
    if (
      mode !== 'idle' &&
      /^(how to redeem|why is my|more like this|follow us|related|advertisement|trending|subscribe)/i.test(lc)
    ) {
      break;
    }
    if (mode === 'active') {
      const m = line.match(/^([A-Z0-9]{5,24})(?:\s*\(NEW!?\))?\s*[—–\-:]\s*(.+)$/);
      if (m) {
        const code = normalizeRedeemCode(m[1]);
        const reward = sanitizeSummary(m[2]).slice(0, 60);
        if (code && !seenActive.has(code)) {
          seenActive.add(code);
          active.push({
            title: code,
            type: 'REDEEM_CODE',
            confidence: 'RUMOR',
            status: 'PUBLISHED',
            summary: reward ? `Reward: ${reward}. Redeem at EA's official portal.` : "Active FC Mobile redeem code. Redeem at EA's official portal.",
            keyRewards: reward ? [reward] : [],
            redeemCode: code,
            startsAt: now,
            endsAt: null,
            sourceLabel: 'Radio Times',
            sourceUrl: RADIOTIMES_CODES_URL,
            sourceHash: computeSourceHash(RADIOTIMES_CODES_URL, code, code),
          });
        }
      }
    } else if (mode === 'expired') {
      const candidate = line.split(/[\s—–\-:]/)[0] ?? '';
      const code = normalizeRedeemCode(candidate);
      if (code && candidate === code && !seenExpired.has(code)) {
        seenExpired.add(code);
        expiredCodes.push(code);
      }
    }
  }
  return { active, expiredCodes };
}

/**
 * Extracts live & upcoming FC Mobile events/drafts/boxes from RenderZ calendar JSON-LD + dates.
 */
export function parseRenderzCalendarEvents(html: string, now = new Date()): FcMobileCandidate[] {
  const lists = extractJsonLdItemLists(html);
  const eventList = lists.find((l) => l.name.toLowerCase().includes('events'));
  if (!eventList) return [];
  const lines = extractLinesLinear(html);
  const out: FcMobileCandidate[] = [];
  const seen = new Set<string>();

  for (const entry of eventList.items.slice(0, 16)) {
    const rawName = sanitizeSummary(entry.name ?? '');
    const safeUrl = validateHttpsSourceUrl(entry.url ?? RENDERZ_CALENDAR_URL) ?? RENDERZ_CALENDAR_URL;
    if (!rawName || seen.has(rawName.toLowerCase())) continue;
    seen.add(rawName.toLowerCase());

    const idx = lines.findIndex((l) => l.toUpperCase() === rawName.toUpperCase());
    const category = idx > 0 && lines[idx - 1].length <= 24 ? sanitizeSummary(lines[idx - 1]) : 'Event';
    let startsAt: Date | null = null;
    let endsAt: Date | null = null;
    let dayNote = '';
    if (idx !== -1) {
      for (let off = 1; off <= 5; off += 1) {
        const line = lines[idx + off] ?? '';
        if (!startsAt) {
          const parsed = parseDateRangeText(line, now.getUTCFullYear());
          if (parsed.startsAt || parsed.endsAt) {
            startsAt = parsed.startsAt;
            endsAt = parsed.endsAt;
          }
        }
        if (/^Day\s+\d+\s+of\s+\d+/i.test(line)) {
          dayNote = line;
        }
      }
    }
    const isUpcoming = Boolean(startsAt && startsAt.getTime() > now.getTime() + 60_000);
    const title = titleCaseEventName(rawName).slice(0, 180);
    const summaryParts = [
      `${category} ${isUpcoming ? 'upcoming' : 'live now'} in EA FC Mobile.`,
      dayNote ? `${dayNote}.` : '',
    ].filter(Boolean);
    const keyRewards = [category];
    if (dayNote) keyRewards.push(dayNote);

    out.push({
      title,
      type: isUpcoming ? 'UPCOMING' : 'LIVE',
      confidence: 'RUMOR',
      status: 'PUBLISHED',
      summary: summaryParts.join(' '),
      keyRewards,
      redeemCode: null,
      startsAt,
      endsAt,
      sourceLabel: 'RenderZ Calendar',
      sourceUrl: safeUrl,
      sourceHash: computeSourceHash(safeUrl, title, null),
    });
  }
  return out;
}

/**
 * Extracts active weekly FC Mobile player drop programs (name, player count, top featured names, release date)
 * from RenderZ Programs JSON-LD + text facts. Zero player photos scraped.
 */
export function parseRenderzPrograms(html: string, now = new Date()): FcMobileCandidate[] {
  const lists = extractJsonLdItemLists(html);
  const progList = lists.find((l) => l.name.toLowerCase() === 'programs');
  if (!progList) return [];
  const lines = extractLinesLinear(html);
  const out: FcMobileCandidate[] = [];
  const seen = new Set<string>();

  for (const entry of progList.items.slice(0, 8)) {
    const rawName = sanitizeSummary(entry.name ?? '');
    const safeUrl = validateHttpsSourceUrl(entry.url ?? RENDERZ_PROGRAMS_URL) ?? RENDERZ_PROGRAMS_URL;
    if (!rawName || seen.has(rawName.toLowerCase())) continue;
    seen.add(rawName.toLowerCase());

    const idx = lines.findIndex((l) => l.toLowerCase() === rawName.toLowerCase());
    let playerCount = '';
    let releaseDate: Date | null = null;
    const featuredPlayers: string[] = [];
    if (idx !== -1) {
      for (let off = 1; off <= 12; off += 1) {
        const line = lines[idx + off] ?? '';
        if (!line || /^View all\b/i.test(line)) break;
        const countMatch = line.match(/^(\d+)\s+players?$/i);
        if (countMatch) {
          playerCount = `${countMatch[1]} Players`;
          continue;
        }
        const relMatch = line.match(/Released\s+(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+(\d{1,2}),?\s*(\d{4})/i);
        if (relMatch) {
          releaseDate = parseMonthDate(relMatch[1], relMatch[2], Number.parseInt(relMatch[3], 10));
          continue;
        }
        if (
          line.length >= 3 &&
          line.length <= 28 &&
          !/^released/i.test(line) &&
          !featuredPlayers.includes(line)
        ) {
          featuredPlayers.push(line);
        }
      }
    }
    const keyRewards = ['Player Drop'];
    if (playerCount) keyRewards.push(playerCount);
    for (const p of featuredPlayers.slice(0, 3)) keyRewards.push(p);

    const summary = featuredPlayers.length
      ? `${playerCount || 'New'} drop featuring ${featuredPlayers.slice(0, 3).join(', ')}. View ratings on RenderZ.`
      : `FC Mobile ${rawName} player program. Check full card releases on RenderZ.`;

    out.push({
      title: `${rawName} — Player Drop`.slice(0, 180),
      type: 'LIVE',
      confidence: 'RUMOR',
      status: 'PUBLISHED',
      summary: summary.slice(0, 280),
      keyRewards: keyRewards.slice(0, 5),
      redeemCode: null,
      startsAt: releaseDate ?? now,
      endsAt: null,
      sourceLabel: 'RenderZ Programs',
      sourceUrl: safeUrl,
      sourceHash: computeSourceHash(safeUrl, rawName, null),
    });
  }
  return out;
}

/**
 * Extracts active program links from RenderZ /programs JSON-LD (zero images retained).
 */
export function parseRenderzProgramList(html: string, limit = 8): FcMobileProgramRef[] {
  const lists = extractJsonLdItemLists(html);
  const progList = lists.find((l) => l.name.toLowerCase() === 'programs');
  if (!progList) return [];
  const out: FcMobileProgramRef[] = [];
  const seen = new Set<string>();
  for (const entry of progList.items) {
    if (out.length >= limit) break;
    const name = sanitizeSummary(entry.name ?? '');
    const safeUrl = validateHttpsSourceUrl(entry.url ?? '');
    if (!name || !safeUrl) continue;
    try {
      const parsed = new URL(safeUrl);
      if (parsed.hostname.toLowerCase() !== 'renderz.app' || !parsed.pathname.startsWith('/programs/')) continue;
      const slug = parsed.pathname.slice('/programs/'.length).replace(/\/+$/, '');
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push({ name: name.slice(0, 80), slug, url: safeUrl });
    } catch {
      continue;
    }
  }
  return out;
}

/**
 * Linear non-ReDoS parser extracting text-only launched player card metadata
 * (id, name, OVR rating, position, RenderZ link) from a RenderZ program page.
 * Strictly zero image URLs returned or retained.
 */
export function parseRenderzProgramPlayers(
  html: string,
  programName: string,
  programSlug: string,
  limit = 24,
): FcMobilePlayerCard[] {
  const out: FcMobilePlayerCard[] = [];
  const seen = new Set<string>();
  const marker = 'href="/player/';
  let cursor = 0;

  while (cursor < html.length && out.length < limit) {
    const pos = html.indexOf(marker, cursor);
    if (pos === -1) break;
    const hrefStart = pos + 6;
    const hrefEnd = html.indexOf('"', hrefStart);
    if (hrefEnd === -1) break;
    const relPath = html.slice(hrefStart, hrefEnd).split(/[?#]/)[0] ?? '';
    cursor = hrefEnd + 1;

    const idMatch = relPath.match(/^\/player\/(\d{4,12})-[a-z0-9-]+$/i);
    if (!idMatch) continue;
    const id = idMatch[1]!;
    if (seen.has(id)) continue;

    const closeIdx = html.indexOf('</a>', hrefEnd);
    if (closeIdx === -1 || closeIdx - hrefEnd > 14_000) continue;
    const chunk = html.slice(hrefEnd, closeIdx);
    cursor = closeIdx + 4;

    let name = '';
    let rating = 0;
    let position = '';

    const altMarker = 'alt="';
    let altPos = 0;
    while (altPos < chunk.length) {
      const found = chunk.indexOf(altMarker, altPos);
      if (found === -1) break;
      const valStart = found + altMarker.length;
      const valEnd = chunk.indexOf('"', valStart);
      if (valEnd === -1) break;
      const altVal = decodeEntitiesOnce(chunk.slice(valStart, valEnd)).trim();
      altPos = valEnd + 1;
      const m = altVal.match(/^(.+?)\s+(\d{2,3})\s+OVR\s+([A-Z]{2,3})\s+FC Mobile card$/i);
      if (m) {
        name = m[1]!.trim();
        rating = Number.parseInt(m[2]!, 10);
        position = m[3]!.toUpperCase();
        break;
      }
    }

    if (!name || !rating || !position) {
      const rIdx = chunk.indexOf('class="rating');
      if (rIdx !== -1) {
        const sub = chunk.slice(rIdx, rIdx + 160);
        const rm = sub.match(/>(\d{2,3})</);
        if (rm) rating = Number.parseInt(rm[1]!, 10);
      }
      const pIdx = chunk.indexOf('class="position');
      if (pIdx !== -1) {
        const sub = chunk.slice(pIdx, pIdx + 140);
        const pm = sub.match(/>([A-Z]{2,3})</);
        if (pm) position = pm[1]!.toUpperCase();
      }
      const nIdx = chunk.indexOf('class="name');
      if (nIdx !== -1) {
        const sub = chunk.slice(nIdx, nIdx + 220);
        const nm = sub.match(/>([^<]{2,48})</);
        if (nm) name = decodeEntitiesOnce(nm[1]!).trim();
      }
    }

    if (!name || rating < 50 || rating > 160 || !/^[A-Z]{2,3}$/.test(position)) continue;
    const playerUrl = validateHttpsSourceUrl(`https://renderz.app${relPath}`);
    if (!playerUrl) continue;

    seen.add(id);
    out.push({
      id,
      name: sanitizeSummary(name).slice(0, 64),
      rating,
      position,
      program: sanitizeSummary(programName).slice(0, 80),
      programSlug,
      playerUrl,
    });
  }

  return out.sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
}

/**
 * Extracts official EA Sports FC Mobile news articles directly from ea.com (CONFIRMED confidence).
 */
export function parseEaOfficialNews(html: string, limit = 8): FcMobileCandidate[] {
  const out: FcMobileCandidate[] = [];
  const seen = new Set<string>();
  const lower = html.toLowerCase();
  const marker = 'href="/games/ea-sports-fc/fc-mobile/news/';
  let cursor = 0;

  while (cursor < html.length && out.length < limit) {
    const pos = lower.indexOf(marker, cursor);
    if (pos === -1) break;
    const hrefStart = pos + 6;
    const hrefEnd = html.indexOf('"', hrefStart);
    if (hrefEnd === -1) break;
    const path = html.slice(hrefStart, hrefEnd).split(/[?#]/)[0];
    cursor = hrefEnd + 1;

    if (!path || path.length <= '/games/ea-sports-fc/fc-mobile/news/'.length || seen.has(path)) continue;
    const closeAnchor = lower.indexOf('</a>', hrefEnd);
    const chunk = closeAnchor === -1 ? html.slice(hrefEnd, hrefEnd + 1800) : html.slice(hrefEnd, closeAnchor);
    const hMatch = chunk.match(/<h[23][^>]*>([\s\S]*?)<\/h[23]>/i);
    if (!hMatch?.[1]) continue;
    const title = sanitizeSummary(hMatch[1]).replace(/EA SPORTS FC™ Mobile\s*-\s*/i, '').slice(0, 180);
    if (!title || title.length < 8) continue;

    const fullUrl = validateHttpsSourceUrl(`https://www.ea.com${path}`);
    if (!fullUrl) continue;
    seen.add(path);

    const isVoting = /\bvot(e|ing)\b|\bupcoming\b|\bsoon\b/i.test(title);
    out.push({
      title,
      type: isVoting ? 'UPCOMING' : 'LIVE',
      confidence: 'CONFIRMED',
      status: 'PUBLISHED',
      summary: 'Official EA Sports FC Mobile announcement. Open EA News for full patch notes and details.',
      keyRewards: ['Official EA'],
      redeemCode: null,
      startsAt: null,
      endsAt: null,
      sourceLabel: 'EA Sports Official',
      sourceUrl: fullUrl,
      sourceHash: computeSourceHash(fullUrl, title, null),
    });
  }
  return out;
}

/**
 * Zero-dependency parser for public Atom (YouTube) and RSS (Google News) XML feeds.
 * Extracts title, short summary, timestamp and link ONLY — never downloads images/thumbnails.
 */
export function parseAtomOrRssItems(xml: string, sourceLabel: string, limit = 12): ParsedFeedItem[] {
  const blocks = xml.match(/<(?:entry|item)\b[\s\S]*?<\/(?:entry|item)>/gi) ?? [];
  const items: ParsedFeedItem[] = [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const rawSource = readTag(block, 'source') || readTag(block, 'News:Source') || sourceLabel;
    const rawTitle = readTag(block, 'title');
    const title = cleanNewsTitle(rawTitle, rawSource);
    const link = validateHttpsSourceUrl(readAtomLink(block));
    if (!title || !link) continue;
    const rawDesc =
      readTag(block, 'media:description') ||
      readTag(block, 'description') ||
      readTag(block, 'content') ||
      readTag(block, 'summary') ||
      title;
    const cleanedDesc = cleanNewsTitle(rawDesc, rawSource);
    const rawDate = readTag(block, 'published') || readTag(block, 'pubDate') || readTag(block, 'updated');
    const parsedDate = rawDate ? new Date(rawDate) : null;
    items.push({
      title,
      summary: (cleanedDesc && cleanedDesc !== title ? cleanedDesc : `Reported by ${rawSource}. Open source for details.`).slice(0, 280),
      sourceLabel: (rawSource || sourceLabel).slice(0, 80),
      sourceUrl: link,
      publishedAt: parsedDate && !Number.isNaN(parsedDate.getTime()) ? parsedDate : null,
    });
  }
  return items;
}

export function buildCandidateFromFeed(
  item: ParsedFeedItem,
  corroboratingSources = 1,
  allowAutoPublishRumor = true,
  now = new Date(),
): FcMobileCandidate | null {
  const safeUrl = validateHttpsSourceUrl(item.sourceUrl);
  if (!safeUrl) return null;
  if (item.publishedAt && now.getTime() - item.publishedAt.getTime() > 45 * 86_400_000) {
    return null;
  }
  const relevant =
    /\b(fc\s*mobile|eafc|redeem|code|event|toty|tots|ucl|icon|leak|rumor|rumour|shard|gems|ovr|promo|update|livestream|guide)\b/i.test(
      `${item.title} ${item.summary}`,
    );
  if (!relevant) return null;

  const redeemCode = extractRedeemCodeFromText(`${item.title} ${item.summary}`);
  const type = classifyItemType(item.title, item.summary, redeemCode);
  const confidence = classifyConfidence(safeUrl, corroboratingSources);
  const status: FcMobileStatus = confidence === 'RUMOR' && !allowAutoPublishRumor ? 'DRAFT' : 'PUBLISHED';
  return {
    title: item.title.slice(0, 180),
    type,
    confidence,
    status,
    summary: item.summary.slice(0, 280) || item.title.slice(0, 280),
    keyRewards: [],
    redeemCode,
    startsAt: item.publishedAt,
    endsAt: redeemCode && item.publishedAt ? new Date(item.publishedAt.getTime() + 14 * 86_400_000) : null,
    sourceLabel: item.sourceLabel.slice(0, 80),
    sourceUrl: safeUrl,
    sourceHash: computeSourceHash(safeUrl, item.title, redeemCode),
  };
}
