import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';
import { fetchWithTimeout } from '../security/external-request.js';
import {
  buildCandidateFromFeed,
  classifyConfidence,
  computeSourceHash,
  normalizeRedeemCode,
  parseAtomOrRssItems,
  sanitizeSummary,
  validateHttpsSourceUrl,
  type FcMobileCandidate,
  type FcMobileItemType,
} from './fc-mobile-policy.js';

const SIX_HOURS_MS = 6 * 60 * 60 * 1000;
const FEED_TIMEOUT_MS = 10_000;
const AI_TIMEOUT_MS = 15_000;

interface ConfiguredFeed {
  label: string;
  url: string;
}

@Injectable()
export class FcMobileSyncService implements OnModuleInit, OnModuleDestroy {
  private timer?: ReturnType<typeof setInterval>;
  private running = false;
  private readonly logger = new Logger(FcMobileSyncService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test' || process.env.FC_MOBILE_SYNC_ENABLED !== 'true') {
      return;
    }
    this.timer = setInterval(() => {
      void this.runSync('SCHEDULED');
    }, SIX_HOURS_MS);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private configuredFeeds(): ConfiguredFeed[] {
    const feeds: ConfiguredFeed[] = [
      {
        label: 'Google News',
        url: 'https://news.google.com/rss/search?q=EA+FC+Mobile&hl=en-IN&gl=IN&ceid=IN:en',
      },
      {
        label: 'Bing News',
        url: 'https://www.bing.com/news/search?q=EA+FC+Mobile&format=rss',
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
      const type: FcMobileItemType = validTypes.has(typeRaw as FcMobileItemType) ? (typeRaw as FcMobileItemType) : 'LIVE';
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

  private async expireAndNotify(now: Date) {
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
      const dedupeKey = `fc-mobile-reminder:${reminder.itemId}:${reminder.userId}`;
      await this.prisma.notification.upsert({
        where: { dedupeKey },
        create: {
          userId: reminder.userId,
          type: 'ANNOUNCEMENT_PUBLISHED',
          title: 'FC Mobile event starting',
          message: `${reminder.item.title} is live now. Open FC Mobile Hub for details and source link.`,
          href: '/events',
          entityType: 'FcMobileItem',
          entityId: reminder.item.id,
          dedupeKey,
          eventAt: now,
        },
        update: {},
      });
      await this.prisma.fcMobileReminder.update({
        where: { itemId_userId: { itemId: reminder.itemId, userId: reminder.userId } },
        data: { notifiedAt: now },
      });
    }
  }

  async runSync(trigger: 'SCHEDULED' | 'MANUAL' = 'MANUAL') {
    if (this.running) {
      return { skipped: true, reason: 'Sync already running.' };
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

    try {
      const allowAutoRumor = process.env.FC_MOBILE_AUTO_PUBLISH_RUMORS !== 'false';
      const candidates: FcMobileCandidate[] = [];

      for (const feed of this.configuredFeeds()) {
        try {
          const response = await fetchWithTimeout(
            feed.url,
            { headers: { 'User-Agent': 'FC-ARENA-EventsHub/1.0 (+https://fcarena.in/events)' } },
            FEED_TIMEOUT_MS,
          );
          if (!response.ok) {
            errors.push(`${feed.label}: HTTP ${response.status}`);
            continue;
          }
          const xml = await response.text();
          const parsed = parseAtomOrRssItems(xml, feed.label, 12);
          fetchedCount += parsed.length;
          for (const item of parsed) {
            const candidate = buildCandidateFromFeed(item, 1, allowAutoRumor);
            if (candidate) candidates.push(candidate);
            else rejectedCount += 1;
          }
        } catch (err) {
          errors.push(`${feed.label}: ${err instanceof Error ? err.message.slice(0, 80) : 'fetch failed'}`);
        }
      }

      if (this.aiConfigured()) {
        try {
          const aiItems = await this.fetchAiCandidates(startedAt);
          fetchedCount += aiItems.length;
          candidates.push(...aiItems);
        } catch (err) {
          errors.push(`AI search: ${err instanceof Error ? err.message.slice(0, 80) : 'failed'}`);
        }
      }

      for (const candidate of candidates) {
        const existing = await this.prisma.fcMobileItem.findUnique({
          where: { sourceHash: candidate.sourceHash },
          select: { id: true },
        });
        if (existing) continue;
        await this.prisma.fcMobileItem.create({ data: candidate });
        publishedCount += 1;
      }

      await this.expireAndNotify(startedAt);
      const finishedAt = new Date();
      await this.prisma.fcMobileSyncRun.update({
        where: { id: run.id },
        data: {
          finishedAt,
          status: errors.length && publishedCount === 0 ? 'PARTIAL' : 'PASS',
          fetchedCount,
          publishedCount,
          rejectedCount,
          errorSummary: errors.length ? errors.join('; ').slice(0, 500) : null,
        },
      });
      this.logger.log(`FC Mobile sync (${trigger}): fetched=${fetchedCount} published=${publishedCount} rejected=${rejectedCount}`);
      return { skipped: false, fetchedCount, publishedCount, rejectedCount, errors };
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
}
