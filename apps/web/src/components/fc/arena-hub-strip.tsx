"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { authenticatedRequest } from "@/lib/auth-client";
import type { DailyRewardsData } from "@/lib/daily-rewards";
import type { ApiData } from "@/lib/player-experience";
import styles from "./arena-hub-strip.module.css";

interface HeadlineItem {
  id: string;
  title: string;
  type: string;
  confidence: "CONFIRMED" | "LIKELY" | "RUMOR";
  sourceLabel: string;
  redeemCode: string | null;
}

interface EventsPreviewPayload {
  counts?: { live: number; upcoming: number; leaks: number; codes: number };
  items: HeadlineItem[];
}

function tabForType(type: string) {
  if (type === "REDEEM_CODE") return "CODES";
  if (type === "LEAK" || type === "RUMOR") return "LEAKS";
  if (type === "UPCOMING") return "UPCOMING";
  return "LIVE";
}

function shortTag(item: HeadlineItem): string {
  if (item.redeemCode) return "REDEEM CODE";
  if (item.confidence === "CONFIRMED") return "EA NEWS";
  if (item.type === "UPCOMING") return "SOON";
  if (item.type === "LEAK" || item.type === "RUMOR") return "LEAK";
  if (/drop|player/i.test(item.title)) return "DROP";
  return "EVENT";
}

// Share one in-flight request + short cache so Ticker & Cards never double-fetch.
const PREVIEW_TTL_MS = 30_000;
let cachedPreview: { data: EventsPreviewPayload; at: number } | null = null;
let inflightPreview: Promise<EventsPreviewPayload | null> | null = null;

function fetchEventsPreview(): Promise<EventsPreviewPayload | null> {
  if (cachedPreview && Date.now() - cachedPreview.at < PREVIEW_TTL_MS) {
    return Promise.resolve(cachedPreview.data);
  }
  if (inflightPreview) return inflightPreview;
  inflightPreview = authenticatedRequest<ApiData<EventsPreviewPayload>>("/fc-mobile/items?tab=ALL")
    .then((res) => {
      cachedPreview = { data: res.data, at: Date.now() };
      return res.data;
    })
    .catch(() => null)
    .finally(() => {
      inflightPreview = null;
    });
  return inflightPreview;
}

function useEventsPreview() {
  const [hub, setHub] = useState<EventsPreviewPayload | null>(() => cachedPreview?.data ?? null);
  useEffect(() => {
    let active = true;
    void fetchEventsPreview().then((data) => {
      if (active && data) setHub(data);
    });
    return () => {
      active = false;
    };
  }, []);
  return hub;
}

export function ArenaHubTicker() {
  const hub = useEventsPreview();
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  const headlines = useMemo(
    () =>
      [...(hub?.items ?? [])].sort((a, b) => {
        const score = (x: HeadlineItem) => {
          if (x.redeemCode && x.confidence === "CONFIRMED") return 5;
          if (x.redeemCode) return 4;
          if (x.confidence === "CONFIRMED") return 3;
          if (x.type === "UPCOMING") return 2;
          return 1;
        };
        return score(b) - score(a);
      }),
    [hub?.items],
  );

  useEffect(() => {
    if (paused || headlines.length <= 1) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setIdx((prev) => (prev + 1) % headlines.length);
    }, 3200);
    return () => window.clearInterval(timer);
  }, [paused, headlines.length]);

  const activeIndex = headlines.length > 0 ? idx % headlines.length : 0;
  const activeHeadline = headlines.length > 0 ? headlines[activeIndex] : null;
  const isCode = Boolean(activeHeadline?.redeemCode);

  return (
    <section
      className={`${styles.ticker} ${isCode ? styles.tickerCodeMode : ""}`}
      aria-label="FC Mobile Live Headlines and Redeem Codes"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
    >
      <span className={`${styles.tickerBadge} ${isCode ? styles.tickerBadgeCode : ""}`}>
        <span className={styles.pulseDot} aria-hidden="true" />
        {isCode ? "CODE" : "LIVE"}
      </span>
      {activeHeadline ? (
        <Link
          key={activeHeadline.id}
          href={`/events?tab=${tabForType(activeHeadline.type)}`}
          className={styles.tickerLink}
        >
          <span className={styles.tickerTopRow}>
            <span className={`${styles.tickerTag} ${isCode ? styles.tickerTagCode : ""}`}>
              {shortTag(activeHeadline)}
            </span>
            {activeHeadline.redeemCode && (
              <code className={styles.tickerCodeChip}>{activeHeadline.redeemCode}</code>
            )}
            <span className={styles.tickerMeta}>
              {activeHeadline.redeemCode
                ? "Tap to claim"
                : activeHeadline.confidence === "CONFIRMED"
                  ? "Official EA"
                  : activeHeadline.sourceLabel}
              {headlines.length > 1 ? ` · ${activeIndex + 1}/${headlines.length}` : ""}
            </span>
          </span>
          <span className={styles.tickerTitle}>{activeHeadline.title}</span>
        </Link>
      ) : (
        <Link href="/events?tab=CODES" className={styles.tickerLink}>
          <span className={styles.tickerTopRow}>
            <span className={`${styles.tickerTag} ${styles.tickerTagCode}`}>REDEEM CODES</span>
            <span className={styles.tickerMeta}>Live Drops · Player Cards</span>
          </span>
          <span className={styles.tickerTitle}>
            Active redeem codes, drops &amp; live events
          </span>
        </Link>
      )}
      {headlines.length > 1 && (
        <button
          type="button"
          className={styles.tickerArrow}
          aria-label="Next headline"
          onClick={() => setIdx((prev) => (prev + 1) % headlines.length)}
        >
          ›
        </button>
      )}
    </section>
  );
}

export function ArenaHubCards() {
  const [rewards, setRewards] = useState<DailyRewardsData | null>(null);
  const hub = useEventsPreview();

  useEffect(() => {
    let active = true;
    authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in")
      .then((res) => {
        if (active) setRewards(res.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const counts = hub?.counts;
  const dropActive = Boolean(rewards?.weeklyDrop?.active);

  return (
    <section className={styles.cards} aria-label="Arena Store and FC Mobile Hub">
      <Link href="/store" className={`${styles.card} ${styles.cardStore}`}>
        <div className={styles.cardTop}>
          <span className={styles.eyebrowPlatinum}>Arena Store</span>
          <span className={styles.pillPlatinum}>
            {dropActive
              ? "DROP -20%"
              : rewards
                ? `◉ ${rewards.balance.toLocaleString()}`
                : "29 items"}
          </span>
        </div>
        <h2 className={styles.title}>Packs &amp; Styles</h2>
        <p className={styles.sub}>
          Card foils, badges, titles, story cards, chat flair &amp; Freeze ({rewards ? `${rewards.streakFreezes}/${rewards.maxStreakFreezes}` : "0/3"}).
        </p>
        <span className={styles.ctaPlatinum}>Open Store →</span>
      </Link>

      <div className={`${styles.card} ${styles.cardEvents}`}>
        <div className={styles.cardTop}>
          <span className={styles.eyebrowCyan}>FC Mobile</span>
          <span className={styles.pillCyan}>
            {counts ? `${counts.codes} Codes` : "Live Hub"}
          </span>
        </div>
        <h2 className={styles.title}>Drops &amp; Cards</h2>
        <div className={styles.chipRow}>
          <Link href="/events?tab=CODES" className={styles.chipLink}>
            Codes{counts ? ` (${counts.codes})` : ""}
          </Link>
          <Link href="/events?tab=PLAYERS" className={styles.chipLink}>
            Players
          </Link>
          <Link href="/events?tab=LIVE" className={styles.chipLink}>
            Live{counts ? ` (${counts.live})` : ""}
          </Link>
          <Link href="/events#suggest-tip" className={styles.chipLink}>
            + Tip
          </Link>
        </div>
        <Link href="/events" className={styles.ctaCyan}>
          Open Hub →
        </Link>
      </div>
    </section>
  );
}

export function ArenaHubStrip() {
  return (
    <div className={styles.wrap} aria-label="Arena Store and FC Mobile Headlines">
      <ArenaHubTicker />
      <ArenaHubCards />
    </div>
  );
}
