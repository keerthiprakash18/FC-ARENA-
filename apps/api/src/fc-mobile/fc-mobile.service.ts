import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import {
  computeSourceHash,
  FC_MOBILE_DISCLAIMER,
  normalizeRedeemCode,
  OFFICIAL_REDEEM_PORTAL_URL,
  sanitizeSummary,
  shouldAutoHideByVotes,
  validateHttpsSourceUrl,
  type FcMobileConfidence,
  type FcMobileItemType,
  type FcMobileStatus,
} from './fc-mobile-policy.js';
import { FcMobileSyncService } from './fc-mobile-sync.service.js';

export type EventsTab = 'ALL' | 'LIVE' | 'UPCOMING' | 'LEAKS' | 'CODES';

const PUBLIC_CACHE_TTL_MS = 60_000;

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

  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: FcMobileSyncService,
  ) {}

  private invalidatePublicCache() {
    this.publicCache.clear();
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

      const [items, lastSync, grouped, validCodesCount] = await Promise.all([
        this.prisma.fcMobileItem.findMany({
          where: whereClause,
          orderBy:
            tab === 'CODES'
              ? [{ startsAt: 'desc' }, { createdAt: 'desc' }]
              : [{ confidence: 'asc' }, { startsAt: 'desc' }, { createdAt: 'desc' }],
          take: tab === 'ALL' ? 12 : 40,
          select: {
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
          },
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
    return this.prisma.$transactionWithRetry(async (tx) => {
      const item = await tx.fcMobileItem.findUnique({ where: { id: itemId } });
      if (!item || item.status === 'HIDDEN') {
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
      let worked = item.votesWorked;
      let expired = item.votesExpired;
      if (existing) {
        await tx.fcMobileItemVote.update({
          where: { itemId_userId: { itemId, userId } },
          data: { vote },
        });
        if (existing.vote === 'WORKED') worked = Math.max(0, worked - 1);
        else expired = Math.max(0, expired - 1);
      } else {
        await tx.fcMobileItemVote.create({ data: { itemId, userId, vote } });
      }
      if (vote === 'WORKED') worked += 1;
      else expired += 1;
      const shouldHide = shouldAutoHideByVotes(worked, expired);
      await tx.fcMobileItem.update({
        where: { id: itemId },
        data: {
          votesWorked: worked,
          votesExpired: expired,
          ...(shouldHide ? { status: 'EXPIRED' } : {}),
        },
      });
      this.invalidatePublicCache();
      return {
        success: true,
        data: {
          itemId,
          myVote: vote,
          votesWorked: worked,
          votesExpired: expired,
          hidden: shouldHide,
        },
        error: null,
      };
    });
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
    await this.prisma.fcMobileReminder.create({ data: { itemId, userId } });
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
  ) {
    const title = sanitizeSummary(input.title).slice(0, 180);
    const summary = sanitizeSummary(input.summary).slice(0, 280);
    if (!title || !summary) {
      throw new BadRequestException('Title and short description are required.');
    }
    const redeemCode = input.redeemCode?.trim() ? normalizeRedeemCode(input.redeemCode) : null;
    if (input.redeemCode?.trim() && !redeemCode) {
      throw new BadRequestException('Redeem code must be 5–24 letters or numbers.');
    }
    const safeUrl = input.sourceUrl?.trim()
      ? validateHttpsSourceUrl(input.sourceUrl)
      : 'https://fcarena.in/events';
    if (!safeUrl) {
      throw new BadRequestException('Source link must be a valid public https:// URL.');
    }
    const sourceHash = computeSourceHash(safeUrl, `${title}:${userId.slice(0, 8)}`, redeemCode);
    const existing = await this.prisma.fcMobileItem.findUnique({
      where: { sourceHash },
      select: { id: true, status: true },
    });
    if (existing) {
      return {
        success: true,
        data: { id: existing.id, status: existing.status, duplicate: true },
        error: null,
      };
    }
    const created = await this.prisma.fcMobileItem.create({
      data: {
        sourceHash,
        title,
        type: input.type,
        confidence: 'RUMOR',
        status: 'DRAFT',
        summary,
        keyRewards: [],
        redeemCode,
        sourceLabel: 'Community Tip',
        sourceUrl: safeUrl,
      },
      select: { id: true, status: true },
    });
    return { success: true, data: { ...created, duplicate: false }, error: null };
  }

  async adminList() {
    const [items, runs] = await Promise.all([
      this.prisma.fcMobileItem.findMany({ orderBy: { createdAt: 'desc' }, take: 80 }),
      this.prisma.fcMobileSyncRun.findMany({ orderBy: { startedAt: 'desc' }, take: 10 }),
    ]);
    return { success: true, data: { items, runs }, error: null };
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
  }) {
    const safeUrl = validateHttpsSourceUrl(input.sourceUrl);
    if (!safeUrl) throw new BadRequestException('Provide a valid public https:// source URL.');
    const redeemCode = input.redeemCode ? normalizeRedeemCode(input.redeemCode) : null;
    if (input.redeemCode && !redeemCode) {
      throw new BadRequestException('Redeem code must be 5–24 alphanumeric characters.');
    }
    const title = sanitizeSummary(input.title).slice(0, 180);
    const summary = sanitizeSummary(input.summary).slice(0, 280);
    if (!title || !summary) throw new BadRequestException('Title and short summary are required.');
    const parseDate = (raw?: string | null) => {
      if (!raw) return null;
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? null : d;
    };
    const item = await this.prisma.fcMobileItem.create({
      data: {
        sourceHash: computeSourceHash(safeUrl, title, redeemCode),
        title,
        type: input.type,
        confidence: input.confidence,
        status: 'PUBLISHED',
        summary,
        keyRewards: (input.keyRewards ?? []).map((r) => sanitizeSummary(r).slice(0, 60)).filter(Boolean).slice(0, 5),
        redeemCode,
        startsAt: parseDate(input.startsAt),
        endsAt: parseDate(input.endsAt),
        sourceLabel: sanitizeSummary(input.sourceLabel).slice(0, 80) || 'Official Source',
        sourceUrl: safeUrl,
      },
    });
    this.invalidatePublicCache();
    return { success: true, data: item, error: null };
  }

  async adminUpdateStatus(id: string, status: FcMobileStatus) {
    const item = await this.prisma.fcMobileItem.findUnique({ where: { id }, select: { id: true } });
    if (!item) throw new NotFoundException('Item not found.');
    const updated = await this.prisma.fcMobileItem.update({ where: { id }, data: { status } });
    this.invalidatePublicCache();
    return { success: true, data: updated, error: null };
  }

  async adminTriggerSync() {
    const result = await this.sync.runSync('MANUAL');
    this.invalidatePublicCache();
    return { success: true, data: result, error: null };
  }
}
