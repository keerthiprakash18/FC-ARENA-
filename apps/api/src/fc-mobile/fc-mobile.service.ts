import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import {
  computeSourceHash,
  FC_MOBILE_DISCLAIMER,
  normalizeRedeemCode,
  OFFICIAL_REDEEM_PORTAL_URL,
  parseRenderzProgramList,
  parseRenderzProgramPlayers,
  RENDERZ_PROGRAMS_URL,
  sanitizeSummary,
  shouldAutoHideByVotes,
  validateHttpsSourceUrl,
  type FcMobileConfidence,
  type FcMobileItemType,
  type FcMobilePlayerCard,
  type FcMobileStatus,
} from './fc-mobile-policy.js';
import { fetchWithTimeout } from '../security/external-request.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { FcMobileSyncService } from './fc-mobile-sync.service.js';

function isOfficialEaUrl(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === 'ea.com' || host.endsWith('.ea.com');
  } catch {
    return false;
  }
}

export type EventsTab = 'ALL' | 'LIVE' | 'UPCOMING' | 'LEAKS' | 'CODES';

const PUBLIC_CACHE_TTL_MS = 60_000;
const PLAYERS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const PLAYERS_FETCH_TIMEOUT_MS = 10_000;
const PLAYERS_USER_AGENT = 'Mozilla/5.0 (compatible; FC-ARENA-EventsHub/1.0; +https://fcarena.in/events)';

interface PlayersCacheEntry {
  expiresAt: number;
  updatedAt: string;
  programs: Array<{ name: string; slug: string; count: number }>;
  players: FcMobilePlayerCard[];
}

interface PublicListCacheEntry {
  expiresAt: number;
  counts: { live: number; upcoming: number; leaks: number; codes: number };
  lastSync: { startedAt: Date; finishedAt: Date | null; status: string; publishedCount: number } | null;
  items: Array<{
    id: string;
    title: string;
    type: string;
    confidence: string;
    status: string;
    summary: string;
    keyRewards: unknown;
    redeemCode: string | null;
    startsAt: Date | null;
    endsAt: Date | null;
    sourceLabel: string;
    sourceUrl: string;
    votesWorked: number;
    votesExpired: number;
    createdAt: Date;
  }>;
}

@Injectable()
export class FcMobileService {
  private readonly publicCache = new Map<EventsTab, PublicListCacheEntry>();
  private playersCache: PlayersCacheEntry | null = null;
  private playersRefreshPromise: Promise<PlayersCacheEntry> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: FcMobileSyncService,
    private readonly notifications: NotificationsService,
  ) {
    this.sync.setCacheInvalidator?.(() => this.invalidatePublicCache());
  }

  private invalidatePublicCache() {
    this.publicCache.clear();
  }

  private async fetchPlayersText(url: string): Promise<string | null> {
    try {
      const response = await fetchWithTimeout(
        url,
        { headers: { 'User-Agent': PLAYERS_USER_AGENT } },
        PLAYERS_FETCH_TIMEOUT_MS,
      );
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  }

  private async refreshPlayersCache(): Promise<PlayersCacheEntry> {
    const programsHtml = await this.fetchPlayersText(RENDERZ_PROGRAMS_URL);
    if (!programsHtml) {
      if (this.playersCache) return this.playersCache;
      return { expiresAt: Date.now() + 5 * 60 * 1000, updatedAt: new Date().toISOString(), programs: [], players: [] };
    }
    const programRefs = parseRenderzProgramList(programsHtml, 12);
    const results: Array<{ prog: typeof programRefs[number]; cards: FcMobilePlayerCard[] }> = [];
    for (let i = 0; i < programRefs.length; i += 4) {
      const batch = programRefs.slice(i, i + 4);
      const batchResults = await Promise.all(
        batch.map(async (prog) => {
          const collected: FcMobilePlayerCard[] = [];
          const seenIds = new Set<string>();
          for (let page = 1; page <= 6; page += 1) {
            const pageUrl = page === 1 ? prog.url : `${prog.url}${prog.url.includes('?') ? '&' : '?'}page=${page}`;
            const html = await this.fetchPlayersText(pageUrl);
            if (!html) break;
            const pageCards = parseRenderzProgramPlayers(html, prog.name, prog.slug, 30);
            let added = 0;
            for (const card of pageCards) {
              if (seenIds.has(card.id)) continue;
              seenIds.add(card.id);
              collected.push(card);
              added += 1;
            }
            if (pageCards.length < 24 || added === 0) break;
          }
          return { prog, cards: collected };
        }),
      );
      results.push(...batchResults);
    }

    const programs: Array<{ name: string; slug: string; count: number }> = [];
    const players: FcMobilePlayerCard[] = [];
    const seen = new Set<string>();
    for (const { prog, cards } of results) {
      if (cards.length > 0) programs.push({ name: prog.name, slug: prog.slug, count: cards.length });
      for (const card of cards) {
        const key = `${card.id}:${card.programSlug}`;
        if (seen.has(key)) continue;
        seen.add(key);
        players.push(card);
      }
    }
    if (players.length === 0 && this.playersCache && this.playersCache.players.length > 0) {
      return { ...this.playersCache, expiresAt: Date.now() + 10 * 60 * 1000 };
    }
    players.sort((a, b) => b.rating - a.rating || a.name.localeCompare(b.name));
    const entry: PlayersCacheEntry = {
      expiresAt: Date.now() + PLAYERS_CACHE_TTL_MS,
      updatedAt: new Date().toISOString(),
      programs,
      players,
    };
    this.playersCache = entry;
    return entry;
  }

  async listPlayers(filters: { q?: string; program?: string; position?: string; sort?: 'ovr' | 'name' } = {}) {
    const now = Date.now();
    const isStale = !this.playersCache || this.playersCache.expiresAt <= now;
    if (isStale) {
      if (!this.playersRefreshPromise) {
        this.playersRefreshPromise = this.refreshPlayersCache().finally(() => {
          this.playersRefreshPromise = null;
        });
      }
      if (!this.playersCache) {
        await this.playersRefreshPromise;
      } else {
        void this.playersRefreshPromise.catch(() => {});
      }
    }
    const cache = this.playersCache ?? {
      expiresAt: now,
      updatedAt: new Date().toISOString(),
      programs: [],
      players: [],
    };
    const q = (filters.q ?? '').trim().toLowerCase();
    const program = (filters.program ?? '').trim();
    const position = (filters.position ?? '').trim().toUpperCase();
    const positions = [...new Set(cache.players.map((p) => p.position))].sort();

    let filtered = cache.players;
    if (program && program !== 'ALL') {
      filtered = filtered.filter((p) => p.programSlug === program);
    }
    if (position && position !== 'ALL') {
      filtered = filtered.filter((p) => p.position === position);
    }
    if (q) {
      filtered = filtered.filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          p.position.toLowerCase().includes(q) ||
          p.program.toLowerCase().includes(q) ||
          String(p.rating).includes(q),
      );
    }
    if (filters.sort === 'name') {
      filtered = [...filtered].sort((a, b) => a.name.localeCompare(b.name) || b.rating - a.rating);
    }

    return {
      success: true,
      data: {
        programs: cache.programs,
        positions,
        total: cache.players.length,
        filteredCount: filtered.length,
        updatedAt: cache.updatedAt,
        sourceUrl: RENDERZ_PROGRAMS_URL,
        disclaimer: FC_MOBILE_DISCLAIMER,
        players: filtered.slice(0, 400),
      },
      error: null,
    };
  }

  async listPublic(userId: string | null, tab: EventsTab = 'LIVE') {
    const now = Date.now();
    let cached = this.publicCache.get(tab);
    if (!cached || cached.expiresAt <= now) {
      const typeFilter: FcMobileItemType[] | null =
        tab === 'ALL'
          ? null
          : tab === 'UPCOMING'
            ? ['UPCOMING']
            : tab === 'LEAKS'
              ? ['LEAK', 'RUMOR']
              : tab === 'CODES'
                ? ['REDEEM_CODE']
                : ['LIVE', 'GUIDE'];

      const whereClause =
        tab === 'ALL'
          ? {
              status: 'PUBLISHED' as const,
              OR: [{ type: { not: 'REDEEM_CODE' as const } }, { redeemCode: { not: null } }],
            }
          : tab === 'CODES'
            ? {
                status: 'PUBLISHED' as const,
                type: 'REDEEM_CODE' as const,
                redeemCode: { not: null },
              }
            : {
                status: 'PUBLISHED' as const,
                ...(typeFilter ? { type: { in: typeFilter } } : {}),
              };

      const selectFields = {
        id: true,
        title: true,
        type: true,
        confidence: true,
        status: true,
        summary: true,
        keyRewards: true,
        redeemCode: true,
        startsAt: true,
        endsAt: true,
        sourceLabel: true,
        sourceUrl: true,
        votesWorked: true,
        votesExpired: true,
        createdAt: true,
      };

      const [items, lastSync, grouped, validCodesCount] = await Promise.all([
        tab === 'ALL'
          ? Promise.all([
              // Always guarantee every active Redeem Code reaches the Home ticker first!
              this.prisma.fcMobileItem.findMany({
                where: {
                  status: 'PUBLISHED',
                  type: 'REDEEM_CODE',
                  redeemCode: { not: null },
                },
                orderBy: [{ startsAt: 'desc' }, { createdAt: 'desc' }],
                take: 10,
                select: selectFields,
              }),
              // Follow with freshest player drops, upcoming promos, leaks & live events.
              this.prisma.fcMobileItem.findMany({
                where: {
                  status: 'PUBLISHED',
                  type: { not: 'REDEEM_CODE' },
                },
                orderBy: [{ createdAt: 'desc' }],
                take: 25,
                select: selectFields,
              }),
            ]).then(([codes, others]) => [...codes, ...others])
          : this.prisma.fcMobileItem.findMany({
              where: whereClause,
              orderBy:
                tab === 'CODES'
                  ? [{ startsAt: 'desc' }, { createdAt: 'desc' }]
                  : [{ confidence: 'asc' }, { startsAt: 'desc' }, { createdAt: 'desc' }],
              take: 40,
              select: selectFields,
            }),
        this.prisma.fcMobileSyncRun.findFirst({
          orderBy: { startedAt: 'desc' },
          select: { startedAt: true, finishedAt: true, status: true, publishedCount: true },
        }),
        this.prisma.fcMobileItem.groupBy({
          by: ['type'],
          where: { status: 'PUBLISHED' },
          _count: { _all: true },
        }),
        this.prisma.fcMobileItem.count({
          where: {
            status: 'PUBLISHED',
            type: 'REDEEM_CODE',
            redeemCode: { not: null },
          },
        }),
      ]);

      const byType = new Map(grouped.map((g) => [g.type, g._count._all]));
      cached = {
        expiresAt: now + PUBLIC_CACHE_TTL_MS,
        lastSync,
        items,
        counts: {
          live: (byType.get('LIVE') ?? 0) + (byType.get('GUIDE') ?? 0),
          upcoming: byType.get('UPCOMING') ?? 0,
          leaks: (byType.get('LEAK') ?? 0) + (byType.get('RUMOR') ?? 0),
          codes: validCodesCount,
        },
      };
      this.publicCache.set(tab, cached);
    }

    const itemIds = cached.items.map((i) => i.id);
    const [myVotes, myReminders] =
      userId && itemIds.length > 0
        ? await Promise.all([
            this.prisma.fcMobileItemVote.findMany({
              where: { userId, itemId: { in: itemIds } },
              select: { itemId: true, vote: true },
            }),
            this.prisma.fcMobileReminder.findMany({
              where: { userId, itemId: { in: itemIds } },
              select: { itemId: true },
            }),
          ])
        : [[], []];
    const voteMap = new Map(myVotes.map((v) => [v.itemId, v.vote]));
    const reminderSet = new Set(myReminders.map((r) => r.itemId));

    return {
      success: true,
      data: {
        tab,
        counts: cached.counts,
        syncIntervalMinutes: 15,
        officialRedeemUrl: OFFICIAL_REDEEM_PORTAL_URL,
        disclaimer: FC_MOBILE_DISCLAIMER,
        lastSync: cached.lastSync,
        items: cached.items.map((item) => ({
          id: item.id,
          title: item.title,
          type: item.type,
          confidence: item.confidence,
          status: item.status,
          summary: item.summary,
          keyRewards: Array.isArray(item.keyRewards) ? item.keyRewards : [],
          redeemCode: item.redeemCode,
          startsAt: item.startsAt?.toISOString() ?? null,
          endsAt: item.endsAt?.toISOString() ?? null,
          sourceLabel: item.sourceLabel,
          sourceUrl: item.sourceUrl,
          votesWorked: item.votesWorked,
          votesExpired: item.votesExpired,
          myVote: voteMap.get(item.id) ?? null,
          reminded: reminderSet.has(item.id),
          createdAt: item.createdAt.toISOString(),
        })),
      },
      error: null,
    };
  }

  async vote(userId: string, itemId: string, vote: 'WORKED' | 'EXPIRED') {
    const response = await this.prisma.$transactionWithRetry(
      async (tx) => {
        const item = await tx.fcMobileItem.findUnique({ where: { id: itemId } });
        if (!item || item.status !== 'PUBLISHED') {
          throw new NotFoundException('FC Mobile item could not be found.');
        }
        const existing = await tx.fcMobileItemVote.findUnique({
          where: { itemId_userId: { itemId, userId } },
        });
        if (existing?.vote === vote) {
          return {
            success: true,
            data: {
              itemId,
              myVote: vote,
              votesWorked: item.votesWorked,
              votesExpired: item.votesExpired,
              hidden: false,
            },
            error: null,
          };
        }

        let workedDelta = 0;
        let expiredDelta = 0;
        if (existing) {
          await tx.fcMobileItemVote.update({
            where: { itemId_userId: { itemId, userId } },
            data: { vote },
          });
          if (existing.vote === 'WORKED' && item.votesWorked > 0) workedDelta -= 1;
          else if (existing.vote === 'EXPIRED' && item.votesExpired > 0) expiredDelta -= 1;
        } else {
          await tx.fcMobileItemVote.create({ data: { itemId, userId, vote } });
        }
        if (vote === 'WORKED') workedDelta += 1;
        else expiredDelta += 1;

        const updated = await tx.fcMobileItem.update({
          where: { id: itemId },
          data: {
            ...(workedDelta !== 0
              ? { votesWorked: workedDelta > 0 ? { increment: workedDelta } : { decrement: -workedDelta } }
              : {}),
            ...(expiredDelta !== 0
              ? { votesExpired: expiredDelta > 0 ? { increment: expiredDelta } : { decrement: -expiredDelta } }
              : {}),
          },
          select: { votesWorked: true, votesExpired: true },
        });
        const shouldHide =
          item.type === 'REDEEM_CODE' &&
          shouldAutoHideByVotes(updated.votesWorked, updated.votesExpired);
        if (shouldHide) {
          await tx.fcMobileItem.update({
            where: { id: itemId },
            data: { status: 'EXPIRED' },
          });
        }
        return {
          success: true,
          data: {
            itemId,
            myVote: vote,
            votesWorked: updated.votesWorked,
            votesExpired: updated.votesExpired,
            hidden: shouldHide,
          },
          error: null,
        };
      },
      { isolationLevel: 'Serializable' },
    );
    this.invalidatePublicCache();
    return response;
  }

  async toggleReminder(userId: string, itemId: string) {
    const item = await this.prisma.fcMobileItem.findUnique({
      where: { id: itemId },
      select: { id: true, status: true },
    });
    if (!item || item.status !== 'PUBLISHED') {
      throw new NotFoundException('Event could not be found.');
    }
    const existing = await this.prisma.fcMobileReminder.findUnique({
      where: { itemId_userId: { itemId, userId } },
    });
    if (existing) {
      await this.prisma.fcMobileReminder.delete({ where: { itemId_userId: { itemId, userId } } });
      return { success: true, data: { itemId, reminded: false }, error: null };
    }
    try {
      await this.prisma.fcMobileReminder.create({ data: { itemId, userId } });
    } catch (error) {
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        return { success: true, data: { itemId, reminded: true }, error: null };
      }
      throw error;
    }
    return { success: true, data: { itemId, reminded: true }, error: null };
  }

  async suggest(
    userId: string,
    input: {
      title: string;
      type: FcMobileItemType;
      summary: string;
      redeemCode?: string | null;
      sourceUrl?: string | null;
    },
    role?: string,
  ) {
    const rawTitle = sanitizeSummary(input.title).slice(0, 180);
    const rawSummary = sanitizeSummary(input.summary).slice(0, 280);
    if (!rawTitle || !rawSummary) {
      throw new BadRequestException('Title and short description are required.');
    }
    const redeemCode = input.redeemCode?.trim() ? normalizeRedeemCode(input.redeemCode) : null;
    if (input.redeemCode?.trim() && !redeemCode) {
      throw new BadRequestException('Redeem code must be 5–24 letters or numbers.');
    }
    const effectiveType: FcMobileItemType =
      redeemCode && input.type !== 'REDEEM_CODE' ? 'REDEEM_CODE' : input.type;
    const isCode = effectiveType === 'REDEEM_CODE' && Boolean(redeemCode);
    const title = isCode && redeemCode ? redeemCode : rawTitle;
    const summary =
      isCode &&
      redeemCode &&
      rawTitle.toUpperCase() !== redeemCode &&
      !rawSummary.toLowerCase().includes(rawTitle.toLowerCase())
        ? `${rawTitle} — ${rawSummary}`.slice(0, 280)
        : rawSummary;
    const safeUrl = input.sourceUrl?.trim()
      ? validateHttpsSourceUrl(input.sourceUrl)
      : isCode
        ? OFFICIAL_REDEEM_PORTAL_URL
        : 'https://fcarena.in/events';
    if (!safeUrl) {
      throw new BadRequestException('Source link must be a valid public https:// URL.');
    }
    const isAdmin = role === 'SUPER_ADMIN';
    const now = new Date();
    const sourceHash = computeSourceHash(safeUrl, `${title}:${userId.slice(0, 8)}`, redeemCode);
    const existing = await this.prisma.fcMobileItem.findUnique({
      where: { sourceHash },
      select: { id: true, status: true, title: true, type: true, redeemCode: true, startsAt: true, sourceLabel: true },
    });
    if (existing) {
      if (isAdmin && existing.status === 'DRAFT') {
        const promoted = await this.prisma.fcMobileItem.update({
          where: { id: existing.id },
          data: {
            title,
            type: effectiveType,
            confidence: 'CONFIRMED',
            status: 'PUBLISHED',
            summary,
            redeemCode,
            startsAt: existing.startsAt ?? now,
            sourceLabel: isOfficialEaUrl(safeUrl) ? 'Official EA' : 'FC ARENA Admin',
            sourceUrl: safeUrl,
          },
          select: { id: true, status: true, title: true, type: true, redeemCode: true },
        });
        this.invalidatePublicCache();
        const notifiedCount =
          promoted.type === 'REDEEM_CODE' && promoted.redeemCode
            ? await this.broadcastItemAlert(promoted)
            : 0;
        return {
          success: true,
          data: { ...promoted, duplicate: false, promoted: true, notifiedCount },
          error: null,
        };
      }
      return {
        success: true,
        data: { id: existing.id, status: existing.status, duplicate: true, notifiedCount: 0 },
        error: null,
      };
    }
    let created: { id: string; status: string; title: string; type: string; redeemCode: string | null };
    try {
      created = await this.prisma.fcMobileItem.create({
        data: {
          sourceHash,
          title,
          type: effectiveType,
          confidence: isAdmin ? 'CONFIRMED' : 'RUMOR',
          status: isAdmin ? 'PUBLISHED' : 'DRAFT',
          summary,
          keyRewards: [],
          redeemCode,
          ...(isAdmin ? { startsAt: now } : {}),
          sourceLabel: isAdmin
            ? isOfficialEaUrl(safeUrl)
              ? 'Official EA'
              : 'FC ARENA Admin'
            : 'Community Tip',
          sourceUrl: safeUrl,
        },
        select: { id: true, status: true, title: true, type: true, redeemCode: true },
      });
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002') {
        throw new ConflictException('This FC Mobile tip has already been submitted.');
      }
      throw error;
    }
    let notifiedCount = 0;
    if (isAdmin) {
      this.invalidatePublicCache();
      if (created.type === 'REDEEM_CODE' && created.redeemCode) {
        notifiedCount = await this.broadcastItemAlert(created);
      }
    }
    return { success: true, data: { ...created, duplicate: false, notifiedCount }, error: null };
  }

  async adminList() {
    const [drafts, rest, runs] = await Promise.all([
      this.prisma.fcMobileItem.findMany({
        where: { status: 'DRAFT' },
        orderBy: { createdAt: 'desc' },
        take: 40,
      }),
      this.prisma.fcMobileItem.findMany({
        where: { status: { not: 'DRAFT' } },
        orderBy: { createdAt: 'desc' },
        take: 80,
      }),
      this.prisma.fcMobileSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 10 }),
    ]);
    return { success: true, data: { items: [...drafts, ...rest], pendingCount: drafts.length, runs }, error: null };
  }

  async adminCreate(input: {
    title: string;
    type: FcMobileItemType;
    confidence: FcMobileConfidence;
    summary: string;
    keyRewards?: string[];
    redeemCode?: string | null;
    startsAt?: string | null;
    endsAt?: string | null;
    sourceLabel: string;
    sourceUrl: string;
    notifyAll?: boolean;
  }) {
    const safeUrl = validateHttpsSourceUrl(input.sourceUrl);
    if (!safeUrl) throw new BadRequestException('Provide a valid public https:// source URL.');
    const redeemCode = input.redeemCode ? normalizeRedeemCode(input.redeemCode) : null;
    if (input.redeemCode && !redeemCode) {
      throw new BadRequestException('Redeem code must be 5–24 alphanumeric characters.');
    }
    const rawTitle = sanitizeSummary(input.title).slice(0, 180);
    const rawSummary = sanitizeSummary(input.summary).slice(0, 280);
    if (!rawTitle || !rawSummary) throw new BadRequestException('Title and short summary are required.');
    const isCode = input.type === 'REDEEM_CODE' && Boolean(redeemCode);
    const title = isCode && redeemCode ? redeemCode : rawTitle;
    const summary =
      isCode &&
      redeemCode &&
      rawTitle.toUpperCase() !== redeemCode &&
      !rawSummary.toLowerCase().includes(rawTitle.toLowerCase())
        ? `${rawTitle} — ${rawSummary}`.slice(0, 280)
        : rawSummary;
    const parseDate = (raw?: string | null, label = 'Date') => {
      if (raw === undefined || raw === null || raw === '') return null;
      const d = new Date(raw);
      if (Number.isNaN(d.getTime())) {
        throw new BadRequestException(`${label} must be a valid ISO date string.`);
      }
      return d;
    };
    const parsedStartsAt = parseDate(input.startsAt, 'Start date');
    const parsedEndsAt = parseDate(input.endsAt, 'End date');
    if (parsedStartsAt && parsedEndsAt && parsedStartsAt.getTime() > parsedEndsAt.getTime()) {
      throw new BadRequestException('Start date must be on or before end date.');
    }
    const sourceHash = computeSourceHash(safeUrl, title, redeemCode);
    const keyRewards = (input.keyRewards ?? []).map((r) => sanitizeSummary(r).slice(0, 60)).filter(Boolean).slice(0, 5);
    const now = new Date();
    const existing = await this.prisma.fcMobileItem.findUnique({
      where: { sourceHash },
      select: { id: true, status: true, startsAt: true },
    });
    let item;
    if (existing && existing.status === 'DRAFT') {
      item = await this.prisma.fcMobileItem.update({
        where: { id: existing.id },
        data: {
          title,
          type: input.type,
          confidence: input.confidence,
          status: 'PUBLISHED',
          summary,
          keyRewards,
          redeemCode,
          startsAt: parsedStartsAt ?? existing.startsAt ?? now,
          endsAt: parsedEndsAt,
          sourceLabel: sanitizeSummary(input.sourceLabel).slice(0, 80) || 'Official Source',
          sourceUrl: safeUrl,
        },
      });
    } else {
      try {
        item = await this.prisma.fcMobileItem.create({
          data: {
            sourceHash,
            title,
            type: input.type,
            confidence: input.confidence,
            status: 'PUBLISHED',
            summary,
            keyRewards,
            redeemCode,
            startsAt: parsedStartsAt ?? now,
            endsAt: parsedEndsAt,
            sourceLabel: sanitizeSummary(input.sourceLabel).slice(0, 80) || 'Official Source',
            sourceUrl: safeUrl,
          },
        });
      } catch (error) {
        if ((error as { code?: string }).code === 'P2002') {
          throw new ConflictException('An FC Mobile item with this source URL, title, or code already exists.');
        }
        throw error;
      }
    }
    this.invalidatePublicCache();
    let notifiedCount = 0;
    if (input.notifyAll || (item.type === 'REDEEM_CODE' && item.redeemCode && input.notifyAll !== false)) {
      notifiedCount = await this.broadcastItemAlert(item);
    }
    return { success: true, data: { ...item, notifiedCount }, error: null };
  }

  private async broadcastItemAlert(item: { id: string; title: string; type: string; redeemCode: string | null }): Promise<number> {
    try {
      const isCode = Boolean(item.redeemCode);
      const alertTitle = isCode ? `New Redeem Code: ${item.redeemCode}` : `FC Mobile Update: ${item.title.slice(0, 70)}`;
      const alertMessage = isCode
        ? `Tap to copy ${item.redeemCode} and claim your reward on the official EA portal.`
        : item.title.slice(0, 140);
      const href = isCode ? '/events?tab=CODES' : item.type === 'LEAK' || item.type === 'RUMOR' ? '/events?tab=LEAKS' : '/events?tab=LIVE';
      const now = new Date();
      let sent = 0;
      let cursor: string | undefined;
      const pageSize = 200;
      while (true) {
        const users = await this.prisma.user.findMany({
          where: { status: 'ACTIVE' },
          select: { id: true },
          orderBy: { id: 'asc' },
          take: pageSize,
          ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (users.length === 0) break;
        for (let i = 0; i < users.length; i += 20) {
          const batch = users.slice(i, i + 20);
          await Promise.all(
            batch.map((u) =>
              this.notifications
                .createForUser(u.id, {
                  type: 'ANNOUNCEMENT_PUBLISHED',
                  title: alertTitle,
                  message: alertMessage,
                  href,
                  entityType: 'FC_MOBILE_ITEM',
                  entityId: item.id,
                  dedupeKey: `fc-mobile-code:${item.id}`,
                  eventAt: now,
                })
                .then(() => {
                  sent += 1;
                })
                .catch(() => {}),
            ),
          );
        }
        if (users.length < pageSize) break;
        cursor = users[users.length - 1].id;
      }
      return sent;
    } catch {
      return 0;
    }
  }

  async adminUpdateStatus(id: string, status: FcMobileStatus) {
    const item = await this.prisma.fcMobileItem.findUnique({
      where: { id },
      select: { id: true, status: true, type: true, title: true, redeemCode: true, startsAt: true },
    });
    if (!item) throw new NotFoundException('Item not found.');
    const wasDraftOrHidden = item.status !== 'PUBLISHED';
    const publishing = status === 'PUBLISHED' && wasDraftOrHidden;
    const updated = await this.prisma.fcMobileItem.update({
      where: { id },
      data: {
        status,
        ...(publishing && !item.startsAt ? { startsAt: new Date() } : {}),
        ...(publishing && item.type === 'REDEEM_CODE' && item.redeemCode ? { title: item.redeemCode } : {}),
      },
    });
    this.invalidatePublicCache();
    let notifiedCount = 0;
    if (publishing && updated.type === 'REDEEM_CODE' && updated.redeemCode) {
      notifiedCount = await this.broadcastItemAlert(updated);
    }
    return { success: true, data: { ...updated, notifiedCount }, error: null };
  }

  async adminTriggerSync() {
    const result = await this.sync.runSync('MANUAL', 'FULL');
    this.invalidatePublicCache();
    return { success: true, data: result, error: null };
  }
}
