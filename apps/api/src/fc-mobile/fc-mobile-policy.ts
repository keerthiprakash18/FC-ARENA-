import { createHash } from 'node:crypto';

export type FcMobileItemType = 'LIVE' | 'UPCOMING' | 'LEAK' | 'RUMOR' | 'REDEEM_CODE' | 'GUIDE';
export type FcMobileConfidence = 'CONFIRMED' | 'LIKELY' | 'RUMOR';
export type FcMobileStatus = 'DRAFT' | 'PUBLISHED' | 'ENDED' | 'EXPIRED' | 'HIDDEN';

export const OFFICIAL_REDEEM_PORTAL_URL = 'https://redeem.fcm.ea.com/';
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
  const bannedWords = new Set(['EVENT', 'MOBILE', 'LEAKS', 'RUMOR', 'CODES', 'REDEEM', 'GUIDE', 'UPDATE', 'HTTPS']);
  if (bannedWords.has(code)) return null;
  return code;
}

export function extractRedeemCodeFromText(text: string): string | null {
  const patterns = [
    /(?:redeem\s*code|promo\s*code|gift\s*code|new\s*code|active\s*code|code\s*[:\-–])\s*["'`]?([A-Z0-9]{6,22})["'`]?/i,
  ];
  for (const regex of patterns) {
    const match = text.match(regex);
    if (match?.[1]) {
      const normalized = normalizeRedeemCode(match[1]);
      if (normalized && (/\d/.test(normalized) || normalized.length >= 8)) {
        return normalized;
      }
    }
  }
  return null;
}

export function classifyItemType(title: string, summary: string, redeemCode: string | null): FcMobileItemType {
  if (redeemCode) return 'REDEEM_CODE';
  const combined = `${title} ${summary}`.toLowerCase();
  if (/\b(redeem|promo code|gift code)\b/.test(combined)) return 'REDEEM_CODE';
  if (/\b(leak|leaked|datamine|upcoming card|teaser)\b/.test(combined)) return 'LEAK';
  if (/\b(rumor|rumour|speculation|predicted|possible)\b/.test(combined)) return 'RUMOR';
  if (/\b(guide|tips|f2p|how to get|shard|best formation)\b/.test(combined)) return 'GUIDE';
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
};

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

export function sanitizeSummary(raw: string): string {
  return stripTagsLinear(stripCdata(raw))
    .replace(/&(amp|lt|gt|quot|#39);/g, (entity) => HTML_ENTITIES[entity] ?? entity)
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 280);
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

/**
 * Zero-dependency parser for public Atom (YouTube) and RSS (Reddit / news) XML feeds.
 * Extracts title, short summary, timestamp and link ONLY — never downloads images/thumbnails.
 */
export function parseAtomOrRssItems(xml: string, sourceLabel: string, limit = 12): ParsedFeedItem[] {
  const blocks = xml.match(/<(?:entry|item)\b[\s\S]*?<\/(?:entry|item)>/gi) ?? [];
  const items: ParsedFeedItem[] = [];
  for (const block of blocks) {
    if (items.length >= limit) break;
    const title = readTag(block, 'title').slice(0, 180);
    const link = validateHttpsSourceUrl(readAtomLink(block));
    if (!title || !link) continue;
    const rawDesc =
      readTag(block, 'media:description') ||
      readTag(block, 'description') ||
      readTag(block, 'content') ||
      readTag(block, 'summary') ||
      title;
    const rawSource = readTag(block, 'source') || readTag(block, 'News:Source') || sourceLabel;
    const rawDate = readTag(block, 'published') || readTag(block, 'pubDate') || readTag(block, 'updated');
    const parsedDate = rawDate ? new Date(rawDate) : null;
    items.push({
      title,
      summary: rawDesc.slice(0, 280),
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
): FcMobileCandidate | null {
  const safeUrl = validateHttpsSourceUrl(item.sourceUrl);
  if (!safeUrl) return null;
  const relevant = /\b(fc\s*mobile|eafc|redeem|code|event|toty|tots|ucl|icon|leak|rumor|rumour|shard|gems|ovr|promo|update|livestream|guide)\b/i.test(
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
