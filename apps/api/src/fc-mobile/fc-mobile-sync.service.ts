import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { fetchWithTimeout } from '../security/external-request.js';
import {
  buildCandidateFromFeed,
  classifyConfidence,
  computeSourceHash,
  EA_OFFICIAL_NEWS_URL,
  normalizeRedeemCode,
  parseAtomOrRssItems,
  parseEaOfficialNews,
  parseRadioTimesRedeemCodes,
  parseRenderzCalendarEvents,
  parseRenderzExpiredRedeemCodes,
  parseRenderzPrograms,
  parseRenderzRedeemCodes,
  RADIOTIMES_CODES_URL,
  RENDERZ_CALENDAR_URL,
  RENDERZ_PROGRAMS_URL,
  RENDERZ_REDEEM_URL,
  sanitizeSummary,
  validateHttpsSourceUrl,
  type FcMobileCandidate,
  type FcMobileItemType,
} from './fc-mobile-policy.js';

const CODES_SYNC_INTERVAL_MS = 15 * 60 * 1000;
const FULL_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
const STARTUP_SYNC_DELAY_MS = 20_000;
const STARTUP_SYNC_MIN_AGE_MS = 10 * 60 * 1000;
const RUNNING_STALE_MS = 3 * 60 * 1000;
const FEED_TIMEOUT_MS = 12_000;
const AI_TIMEOUT_MS = 15_000;
const HUB_USER_AGENT = 'Mozilla/5.0 (compatible; FC-ARENA-EventsHub/1.0; +https://fcarena.in/events)';

export type SyncMode = 'FULL' | 'CODES';

interface ConfiguredFeed {
  label: string;
  url: string;
}

@Injectable()
export class FcMobileSyncService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private startupTimer?: ReturnType<typeof setTimeout>;
  private lastFullSyncAt = 0;
  private running = false;
  private onCacheInvalidate?: () => void;
  private readonly logger = new Logger(FcMobileSyncService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  setCacheInvalidator(callback: () => void) {
    this.onCacheInvalidate = callback;
  }

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.FC_MOBILE_SYNC_ENABLED !== 'true') {
      return;
    }
    this.startupTimer = setTimeout(() => {
      void this.runScheduledIfDue();
    }, STARTUP_SYNC_DELAY_MS);
    this.startupTimer.unref();

    this.timer = setInterval(() => {
      void this.runScheduledIfDue();
    }, CODES_SYNC_INTERVAL_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.startupTimer) clearTimeout(this.startupTimer);
    if (this.timer) clearInterval(this.timer);
  }

  private async runScheduledIfDue() {
    try {
      const latest = await this.prisma.fcMobileSyncRun.findFirst({
        orderBy: { startedAt: 'desc' },
        select: { startedAt: true, status: true },
      });
      const now = Date.now();
      if (latest?.status === 'RUNNING' && now - latest.startedAt.getTime() < RUNNING_STALE_MS) {
        return;
      }
      if (latest && now - latest.startedAt.getTime() < STARTUP_SYNC_MIN_AGE_MS) {
        return;
      }
      const mode: SyncMode =
        this.lastFullSyncAt === 0 || now - this.lastFullSyncAt >= FULL_SYNC_INTERVAL_MS
          ? 'FULL'
          : 'CODES';
      await this.runSync('SCHEDULED', mode);
    } catch (err) {
      this.logger.warn(`Scheduled FC Mobile sync check failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  }

  private configuredRssFeeds(): ConfiguredFeed[] {
    const feeds: ConfiguredFeed[] = [
      {
        label: 'Google News',
        url: 'https://news.google.com/rss/search?q=%22FC+Mobile%22+(leak+OR+rumor+OR+upcoming+OR+reveal+OR+TOTY+OR+TOTS)+when:30d&hl=en-IN&gl=IN&ceid=IN:en',
      },
    ];
    const channelIds = (process.env.FC_MOBILE_YOUTUBE_CHANNEL_IDS ?? '')
      .split(',')
      .map((entry) => entry.trim())
      .filter((entry) => /^[A-Za-z0-9_-]{12,40}$/.test(entry));
    for (const id of channelIds) {
      feeds.push({
        label: 'YouTube FC Mobile',
        url: `https://www.youtube.com/feeds/videos.xml?channel_id=${id}`,
      });
    }
    const extraRss = (process.env.FC_MOBILE_EXTRA_RSS_URLS ?? '')
      .split(',')
      .map((entry) => validateHttpsSourceUrl(entry))
      .filter((entry): entry is string => Boolean(entry));
    for (const url of extraRss) {
      try {
        feeds.push({ label: new URL(url).hostname.replace(/^www\./, ''), url });
      } catch {
        // Ignore invalid extra URLs.
      }
    }
    return feeds;
  }

  private aiConfigured(): boolean {
    return (
      process.env.AI_ASSISTANT_ENABLED === 'true' &&
      Boolean(process.env.AI_PROVIDER_API_KEY?.trim()) &&
      Boolean(process.env.AI_PROVIDER_BASE_URL?.trim()) &&
      Boolean(process.env.AI_PROVIDER_MODEL?.trim())
    );
  }

  private async fetchText(url: string): Promise<string | null> {
    const response = await fetchWithTimeout(
      url,
      { headers: { 'User-Agent': HUB_USER_AGENT } },
      FEED_TIMEOUT_MS,
    );
    if (!response.ok) return null;
    return response.text();
  }

  private async fetchAiCandidates(now: Date): Promise<FcMobileCandidate[]> {
    if (!this.aiConfigured()) return [];
    const baseUrl = process.env.AI_PROVIDER_BASE_URL!.trim().replace(/\/+$/, '');
    const apiKey = process.env.AI_PROVIDER_API_KEY!.trim();
    const model = process.env.AI_PROVIDER_MODEL!.trim();
    const todayIso = now.toISOString().slice(0, 10);

    const response = await fetchWithTimeout(
      `${baseUrl}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            {
              role: 'system',
              content:
                'Return strictly JSON {"items":[...]} with up to 8 current EA FC Mobile events, upcoming promos, leaks, or active redeem codes. Every item MUST include a verified public https sourceUrl and a short original summary (max 240 chars, never copied text). Never invent codes or URLs. Fields: title, type (LIVE|UPCOMING|LEAK|RUMOR|REDEEM_CODE|GUIDE), summary, keyRewards (string[]), redeemCode (string|null), startsAt (ISO|null), endsAt (ISO|null), sourceLabel, sourceUrl.',
            },
            {
              role: 'user',
              content: `Date: ${todayIso}. List current verified FC Mobile events, upcoming teasers, leaks, and active redeem codes with https source URLs.`,
            },
          ],
        }),
      },
      AI_TIMEOUT_MS,
    );
    if (!response.ok) return [];
    const payload = (await response.json()) as { choices?: Array<{ message?: { content?: string } }> };
    const rawContent = payload.choices?.[0]?.message?.content;
    if (!rawContent) return [];
    let parsed: { items?: Array<Record<string, unknown>> };
    try {
      parsed = JSON.parse(rawContent) as { items?: Array<Record<string, unknown>> };
    } catch {
      return [];
    }
    if (!Array.isArray(parsed.items)) return [];

    const allowAutoRumor = process.env.FC_MOBILE_AUTO_PUBLISH_RUMORS !== 'false';
    const validTypes = new Set<FcMobileItemType>(['LIVE', 'UPCOMING', 'LEAK', 'RUMOR', 'REDEEM_CODE', 'GUIDE']);
    const results: FcMobileCandidate[] = [];

    for (const raw of parsed.items.slice(0, 10)) {
      const sourceUrl = validateHttpsSourceUrl(typeof raw.sourceUrl === 'string' ? raw.sourceUrl : null);
      const title = typeof raw.title === 'string' ? sanitizeSummary(raw.title).slice(0, 180) : '';
      const summary = typeof raw.summary === 'string' ? sanitizeSummary(raw.summary).slice(0, 280) : '';
      if (!sourceUrl || !title || !summary) continue;

      const redeemCode = normalizeRedeemCode(typeof raw.redeemCode === 'string' ? raw.redeemCode : null);
      const typeRaw = typeof raw.type === 'string' ? raw.type.toUpperCase() : 'LIVE';
      const parsedType: FcMobileItemType = validTypes.has(typeRaw as FcMobileItemType) ? (typeRaw as FcMobileItemType) : 'LIVE';
      const type: FcMobileItemType = parsedType === 'REDEEM_CODE' && !redeemCode ? 'GUIDE' : parsedType;
      const confidence = classifyConfidence(sourceUrl, 1);
      const status = confidence === 'RUMOR' && !allowAutoRumor ? 'DRAFT' : 'PUBLISHED';
      const keyRewards = Array.isArray(raw.keyRewards)
        ? raw.keyRewards.filter((r): r is string => typeof r === 'string').map((r) => sanitizeSummary(r).slice(0, 60)).slice(0, 5)
        : [];
      const parseIso = (value: unknown) => {
        if (typeof value !== 'string') return null;
        const d = new Date(value);
        return Number.isNaN(d.getTime()) ? null : d;
      };
      results.push({
        title,
        type,
        confidence,
        status,
        summary,
        keyRewards,
        redeemCode,
        startsAt: parseIso(raw.startsAt),
        endsAt: parseIso(raw.endsAt),
        sourceLabel: sanitizeSummary(typeof raw.sourceLabel === 'string' ? raw.sourceLabel : 'Web Source').slice(0, 80) || 'Web Source',
        sourceUrl,
        sourceHash: computeSourceHash(sourceUrl, title, redeemCode),
      });
    }
    return results;
  }

  private async expireAndNotify(now: Date, expiredCodes: string[]) {
    // Hide legacy article-only REDEEM_CODE rows that have no copyable code.
    await this.prisma.fcMobileItem.updateMany({
      where: {
        status: 'PUBLISHED',
        type: 'REDEEM_CODE',
        redeemCode: null,
      },
      data: { status: 'HIDDEN' },
    });

    if (expiredCodes.length > 0) {
      await this.prisma.fcMobileItem.updateMany({
        where: {
          status: 'PUBLISHED',
          type: 'REDEEM_CODE',
          redeemCode: { in: expiredCodes },
        },
        data: { status: 'EXPIRED' },
      });
    }

    // Retire legacy unverified Radio Times code entries superseded by RenderZ's live feed.
    await this.prisma.fcMobileItem.updateMany({
      where: {
        status: 'PUBLISHED',
        type: 'REDEEM_CODE',
        sourceLabel: 'Radio Times',
      },
      data: { status: 'EXPIRED' },
    });

    await this.prisma.fcMobileItem.updateMany({
      where: {
        status: 'PUBLISHED',
        endsAt: { lt: now },
        type: { in: ['LIVE', 'UPCOMING'] },
      },
      data: { status: 'ENDED' },
    });
    await this.prisma.fcMobileItem.updateMany({
      where: {
        status: 'PUBLISHED',
        endsAt: { lt: now },
        type: 'REDEEM_CODE',
      },
      data: { status: 'EXPIRED' },
    });

    const dueReminders = await this.prisma.fcMobileReminder.findMany({
      where: {
        notifiedAt: null,
        item: { status: 'PUBLISHED', startsAt: { lte: now } },
      },
      include: { item: { select: { id: true, title: true, type: true } } },
      take: 50,
    });
    for (const reminder of dueReminders) {
      await this.notifications
        .createForUser(reminder.userId, {
          type: 'ANNOUNCEMENT_PUBLISHED',
          title: 'FC Mobile event starting',
          message: `${reminder.item.title} is live now. Open FC Mobile Hub for details and source link.`,
          href: '/events',
          entityType: 'FcMobileItem',
          entityId: reminder.item.id,
          dedupeKey: `fc-mobile-reminder:${reminder.itemId}`,
          eventAt: now,
        })
        .catch(() => {});
      await this.prisma.fcMobileReminder.update({
        where: { itemId_userId: { itemId: reminder.itemId, userId: reminder.userId } },
        data: { notifiedAt: now },
      });
    }
  }

  async runSync(trigger: 'SCHEDULED' | 'MANUAL' = 'MANUAL', mode: SyncMode = 'FULL') {
    if (this.running) {
      return { skipped: true, reason: 'Sync already running.' };
    }
    if (trigger === 'SCHEDULED') {
      const activeRun = await this.prisma.fcMobileSyncRun.findFirst({
        where: {
          status: 'RUNNING',
          startedAt: { gt: new Date(Date.now() - RUNNING_STALE_MS) },
        },
        select: { id: true },
      });
      if (activeRun) {
        return { skipped: true, reason: 'Another instance is syncing.' };
      }
    }
    this.running = true;
    const startedAt = new Date();
    const run = await this.prisma.fcMobileSyncRun.create({
      data: { startedAt, status: 'RUNNING' },
    });
    let fetchedCount = 0;
    let publishedCount = 0;
    let rejectedCount = 0;
    const errors: string[] = [];
    const expiredCodesSet = new Set<string>();

    try {
      const allowAutoRumor = process.env.FC_MOBILE_AUTO_PUBLISH_RUMORS !== 'false';
      const candidatesByHash = new Map<string, FcMobileCandidate>();
      const codeSourceCount = new Map<string, Set<string>>();

      const addCandidate = (candidate: FcMobileCandidate) => {
        if (candidate.redeemCode) {
          const seenSources = codeSourceCount.get(candidate.redeemCode) ?? new Set<string>();
          seenSources.add(candidate.sourceLabel);
          codeSourceCount.set(candidate.redeemCode, seenSources);
          if (seenSources.size >= 2 && candidate.confidence === 'RUMOR') {
            candidate.confidence = 'LIKELY';
          }
        }
        const existing = candidatesByHash.get(candidate.sourceHash);
        if (!existing) {
          candidatesByHash.set(candidate.sourceHash, candidate);
        } else if (existing.confidence === 'RUMOR' && candidate.confidence !== 'RUMOR') {
          candidatesByHash.set(candidate.sourceHash, candidate);
        }
      };

      // 1. RenderZ Redeem Codes (authoritative active + expired lists)
      try {
        const html = await this.fetchText(RENDERZ_REDEEM_URL);
        if (html) {
          const codes = parseRenderzRedeemCodes(html, startedAt);
          fetchedCount += codes.length;
          codes.forEach(addCandidate);
          parseRenderzExpiredRedeemCodes(html).forEach((c) => expiredCodesSet.add(c));
        } else {
          errors.push('RenderZ Codes: unavailable');
        }
      } catch (err) {
        errors.push(`RenderZ Codes: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
      }

      // 2. Radio Times expired list only (prevents stale articles from re-listing expired codes)
      try {
        const html = await this.fetchText(RADIOTIMES_CODES_URL);
        if (html) {
          const parsed = parseRadioTimesRedeemCodes(html, startedAt);
          parsed.expiredCodes.forEach((c) => expiredCodesSet.add(c));
        }
      } catch (err) {
        errors.push(`Radio Times Codes: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
      }

      if (mode === 'FULL') {
        // 3. RenderZ Live & Upcoming Events Calendar (real dates & progress)
        try {
          const html = await this.fetchText(RENDERZ_CALENDAR_URL);
          if (html) {
            const events = parseRenderzCalendarEvents(html, startedAt);
            fetchedCount += events.length;
            events.forEach(addCandidate);
          } else {
            errors.push('RenderZ Calendar: unavailable');
          }
        } catch (err) {
          errors.push(`RenderZ Calendar: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
        }

        // 4. RenderZ Weekly Player Drop Programs (names, counts, featured stars)
        try {
          const html = await this.fetchText(RENDERZ_PROGRAMS_URL);
          if (html) {
            const programs = parseRenderzPrograms(html, startedAt);
            fetchedCount += programs.length;
            programs.forEach(addCandidate);
          } else {
            errors.push('RenderZ Programs: unavailable');
          }
        } catch (err) {
          errors.push(`RenderZ Programs: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
        }

        // 5. Official EA Sports FC Mobile News (CONFIRMED badge)
        try {
          const html = await this.fetchText(EA_OFFICIAL_NEWS_URL);
          if (html) {
            const official = parseEaOfficialNews(html, 8);
            fetchedCount += official.length;
            official.forEach(addCandidate);
          } else {
            errors.push('EA Official News: unavailable');
          }
        } catch (err) {
          errors.push(`EA Official News: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
        }

        // 6. Fresh community RSS for leaks/rumors/upcoming buzz (when:30d)
        for (const feed of this.configuredRssFeeds()) {
          try {
            const xml = await this.fetchText(feed.url);
            if (!xml) {
              errors.push(`${feed.label}: unavailable`);
              continue;
            }
            const parsed = parseAtomOrRssItems(xml, feed.label, 8);
            fetchedCount += parsed.length;
            for (const item of parsed) {
              const candidate = buildCandidateFromFeed(item, 1, allowAutoRumor, startedAt);
              if (candidate && (candidate.type === 'LEAK' || candidate.type === 'RUMOR' || candidate.type === 'UPCOMING')) {
                addCandidate(candidate);
              } else {
                rejectedCount += 1;
              }
            }
          } catch (err) {
            errors.push(`${feed.label}: ${err instanceof Error ? err.message.slice(0, 60) : 'fetch failed'}`);
          }
        }

        // 7. Optional AI discovery (only when AI_PROVIDER_* env is configured)
        if (this.aiConfigured()) {
          try {
            const aiItems = await this.fetchAiCandidates(startedAt);
            fetchedCount += aiItems.length;
            aiItems.forEach(addCandidate);
          } catch (err) {
            errors.push(`AI search: ${err instanceof Error ? err.message.slice(0, 60) : 'failed'}`);
          }
        }
      }

      for (const candidate of candidatesByHash.values()) {
        if (candidate.redeemCode && expiredCodesSet.has(candidate.redeemCode)) {
          rejectedCount += 1;
          continue;
        }
        const existing = await this.prisma.fcMobileItem.findUnique({
          where: { sourceHash: candidate.sourceHash },
          select: {
            id: true,
            status: true,
            confidence: true,
            keyRewards: true,
            startsAt: true,
            sourceLabel: true,
          },
        });
        if (existing) {
          if (existing.status === 'DRAFT' && candidate.type === 'REDEEM_CODE' && candidate.redeemCode) {
            // Auto-promote unreviewed tips/drafts once verified active on RenderZ.
            const promoted = await this.prisma.fcMobileItem.update({
              where: { id: existing.id },
              data: {
                title: candidate.title,
                summary: candidate.summary,
                keyRewards: candidate.keyRewards,
                startsAt: candidate.startsAt ?? existing.startsAt ?? startedAt,
                sourceLabel: candidate.sourceLabel,
                sourceUrl: candidate.sourceUrl,
                confidence: candidate.confidence,
                status: 'PUBLISHED',
              },
            });
            publishedCount += 1;
            if (promoted.redeemCode) {
              void this.notifyNewRedeemCode(promoted.id, promoted.redeemCode);
            }
            continue;
          }
          if (existing.status === 'PUBLISHED') {
            const existingRewards = Array.isArray(existing.keyRewards) ? existing.keyRewards : [];
            const enrichRewards =
              candidate.type === 'REDEEM_CODE' &&
              existingRewards.length === 0 &&
              candidate.keyRewards.length > 0;
            const enrichDate =
              candidate.type === 'REDEEM_CODE' && !existing.startsAt && Boolean(candidate.startsAt);
            const upgradeConfidence = existing.confidence === 'RUMOR' && candidate.confidence !== 'RUMOR';
            if (upgradeConfidence || enrichRewards || enrichDate) {
              await this.prisma.fcMobileItem.update({
                where: { id: existing.id },
                data: {
                  ...(upgradeConfidence ? { confidence: candidate.confidence } : {}),
                  ...(enrichRewards ? { keyRewards: candidate.keyRewards } : {}),
                  ...(enrichDate ? { startsAt: candidate.startsAt } : {}),
                },
              });
            }
          }
          continue;
        }
        let created;
        try {
          created = await this.prisma.fcMobileItem.create({ data: candidate });
        } catch (err) {
          if ((err as { code?: string }).code === 'P2002') {
            continue;
          }
          throw err;
        }
        publishedCount += 1;
        if (created.type === 'REDEEM_CODE' && created.redeemCode) {
          void this.notifyNewRedeemCode(created.id, created.redeemCode);
        }
      }

      if (mode === 'FULL') {
        this.lastFullSyncAt = startedAt.getTime();
      }
      await this.expireAndNotify(startedAt, [...expiredCodesSet]);
      const finishedAt = new Date();
      const status =
        errors.length === 0
          ? 'PASS'
          : candidatesByHash.size === 0 && publishedCount === 0
            ? 'FAILED'
            : 'PARTIAL';
      await this.prisma.fcMobileSyncRun.update({
        where: { id: run.id },
        data: {
          finishedAt,
          status,
          fetchedCount,
          publishedCount,
          rejectedCount,
          errorSummary: errors.length ? errors.join('; ').slice(0, 500) : null,
        },
      });
      this.onCacheInvalidate?.();
      this.logger.log(`FC Mobile sync (${trigger}/${mode}): status=${status} fetched=${fetchedCount} published=${publishedCount} rejected=${rejectedCount} expired=${expiredCodesSet.size}`);
      return { skipped: false, mode, status, fetchedCount, publishedCount, rejectedCount, expiredSeen: expiredCodesSet.size, errors };
    } catch (err) {
      const msg = err instanceof Error ? err.message.slice(0, 480) : 'Unknown sync error';
      await this.prisma.fcMobileSyncRun.update({
        where: { id: run.id },
        data: { finishedAt: new Date(), status: 'FAILED', fetchedCount, publishedCount, rejectedCount, errorSummary: msg },
      });
      this.logger.warn(`FC Mobile sync failed: ${msg}`);
      return { skipped: false, fetchedCount, publishedCount, rejectedCount, errors: [msg] };
    } finally {
      this.running = false;
    }
  }

  private async notifyNewRedeemCode(itemId: string, code: string) {
    try {
      const now = new Date();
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
                  title: `New Redeem Code: ${code}`,
                  message: `Claim ${code} before it expires — tap to copy and redeem at EA.`,
                  href: '/events?tab=CODES',
                  entityType: 'FC_MOBILE_ITEM',
                  entityId: itemId,
                  dedupeKey: `fc-mobile-code:${itemId}`,
                  eventAt: now,
                })
                .catch(() => {}),
            ),
          );
        }
        if (users.length < pageSize) break;
        cursor = users[users.length - 1].id;
      }
    } catch (err) {
      this.logger.warn(`Redeem code alert skipped: ${err instanceof Error ? err.message : 'error'}`);
    }
  }
}
