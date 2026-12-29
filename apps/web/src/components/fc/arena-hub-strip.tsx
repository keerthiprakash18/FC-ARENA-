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
  if (item.redeemCode) return "CODE";
  if (item.confidence === "CONFIRMED") return "EA NEWS";
  if (item.type === "UPCOMING") return "SOON";
  if (item.type === "LEAK" || item.type === "RUMOR") return "LEAK";
  if (/drop|player/i.test(item.title)) return "DROP";
  return "EVENT";
}

function useEventsPreview() {
  const [hub, setHub] = useState<EventsPreviewPayload | null>(null);
  useEffect(() => {
    let active = true;
    authenticatedRequest<ApiData<EventsPreviewPayload>>("/fc-mobile/items?tab=ALL")
      .then((res) => {
        if (active) setHub(res.data);
      })
      .catch(() => {});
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
        const score = (x: HeadlineItem) => (x.redeemCode ? 3 : x.confidence === "CONFIRMED" ? 2 : 1);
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

  return (
    <section
      className={styles.ticker}
      aria-label="FC Mobile Live Headlines"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
    >
      <span className={styles.tickerBadge}>
        <span className={styles.pulseDot} aria-hidden="true" />
        LIVE
      </span>
      {activeHeadline ? (
        <Link
          key={activeHeadline.id}
          href={`/events?tab=${tabForType(activeHeadline.type)}`}
          className={styles.tickerLink}
        >
          <span className={styles.tickerTopRow}>
            <span className={styles.tickerTag}>{shortTag(activeHeadline)}</span>
            <span className={styles.tickerMeta}>
              {activeHeadline.confidence === "CONFIRMED" ? "Official EA" : activeHeadline.sourceLabel}
              {headlines.length > 1 ? ` · ${activeIndex + 1}/${headlines.length}` : ""}
            </span>
          </span>
          <span className={styles.tickerTitle}>
            {activeHeadline.redeemCode ? `${activeHeadline.redeemCode} — ` : ""}
            {activeHeadline.title}
          </span>
        </Link>
      ) : (
        <Link href="/events?tab=CODES" className={styles.tickerLink}>
          <span className={styles.tickerTopRow}>
            <span className={styles.tickerTag}>FC HUB</span>
            <span className={styles.tickerMeta}>Codes · Drops · Players</span>
          </span>
          <span className={styles.tickerTitle}>
            Live events, active redeem codes &amp; player cards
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
          <span className={styles.eyebrowGold}>Arena Store</span>
          <span className={styles.pillGold}>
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
        <span className={styles.ctaGold}>Open Store →</span>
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
