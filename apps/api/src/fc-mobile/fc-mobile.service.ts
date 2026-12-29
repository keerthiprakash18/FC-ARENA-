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

export type EventsTab = 'LIVE' | 'UPCOMING' | 'LEAKS' | 'CODES';

@Injectable()
export class FcMobileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly sync: FcMobileSyncService,
  ) {}

  async listPublic(userId: string | null, tab: EventsTab = 'LIVE') {
    const typeFilter: FcMobileItemType[] =
      tab === 'UPCOMING'
        ? ['UPCOMING']
        : tab === 'LEAKS'
          ? ['LEAK', 'RUMOR']
          : tab === 'CODES'
            ? ['REDEEM_CODE']
            : ['LIVE', 'GUIDE'];

    const items = await this.prisma.fcMobileItem.findMany({
      where: {
        status: 'PUBLISHED',
        type: { in: typeFilter },
      },
      orderBy: [{ confidence: 'asc' }, { createdAt: 'desc' }],
      take: 40,
      include: userId
        ? {
            votes: { where: { userId }, select: { vote: true } },
            reminders: { where: { userId }, select: { itemId: true } },
          }
        : undefined,
    });

    const lastSync = await this.prisma.fcMobileSyncRun.findFirst({
      orderBy: { startedAt: 'desc' },
      select: { startedAt: true, finishedAt: true, status: true, publishedCount: true },
    });

    return {
      success: true,
      data: {
        tab,
        officialRedeemUrl: OFFICIAL_REDEEM_PORTAL_URL,
        disclaimer: FC_MOBILE_DISCLAIMER,
        lastSync,
        items: items.map((item) => ({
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
          myVote: (item as { votes?: Array<{ vote: string }> }).votes?.[0]?.vote ?? null,
          reminded: Boolean((item as { reminders?: Array<{ itemId: string }> }).reminders?.length),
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
    return { success: true, data: item, error: null };
  }

  async adminUpdateStatus(id: string, status: FcMobileStatus) {
    const item = await this.prisma.fcMobileItem.findUnique({ where: { id }, select: { id: true } });
    if (!item) throw new NotFoundException('Item not found.');
    const updated = await this.prisma.fcMobileItem.update({ where: { id }, data: { status } });
    return { success: true, data: updated, error: null };
  }

  async adminTriggerSync() {
    const result = await this.sync.runSync('MANUAL');
    return { success: true, data: result, error: null };
  }
}
