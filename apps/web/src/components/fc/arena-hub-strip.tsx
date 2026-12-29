"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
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

export function ArenaHubStrip() {
  const [rewards, setRewards] = useState<DailyRewardsData | null>(null);
  const [hub, setHub] = useState<EventsPreviewPayload | null>(null);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    let active = true;
    authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in")
      .then((res) => {
        if (active) setRewards(res.data);
      })
      .catch(() => {});
    authenticatedRequest<ApiData<EventsPreviewPayload>>("/fc-mobile/items?tab=ALL")
      .then((res) => {
        if (active) setHub(res.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const headlines = [...(hub?.items ?? [])].sort((a, b) => {
    const score = (x: HeadlineItem) => (x.redeemCode ? 3 : x.confidence === "CONFIRMED" ? 2 : 1);
    return score(b) - score(a);
  });
  useEffect(() => {
    if (paused || headlines.length <= 1) return;
    const timer = window.setInterval(() => {
      setIdx((prev) => (prev + 1) % headlines.length);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [paused, headlines.length]);

  const activeHeadline = headlines.length > 0 ? headlines[idx % headlines.length] : null;
  const counts = hub?.counts;
  const dropActive = Boolean(rewards?.weeklyDrop?.active);

  return (
    <section className={styles.wrap} aria-label="Arena Store and FC Mobile Headlines">
      <div
        className={styles.ticker}
        onMouseEnter={() => setPaused(true)}
        onMouseLeave={() => setPaused(false)}
      >
        <span className={styles.tickerBadge}>
          <span className={styles.pulseDot} aria-hidden="true" />
          Headlines
        </span>
        {activeHeadline ? (
          <Link
            key={activeHeadline.id}
            href={`/events?tab=${tabForType(activeHeadline.type)}`}
            className={styles.tickerLink}
          >
            <span className={styles.tickerTitle}>
              {activeHeadline.redeemCode ? `Code ${activeHeadline.redeemCode}: ` : ""}
              {activeHeadline.title}
            </span>
            <span className={styles.tickerMeta}>
              {activeHeadline.confidence === "RUMOR" ? "Rumor" : activeHeadline.confidence} · {activeHeadline.sourceLabel}
            </span>
          </Link>
        ) : (
          <Link href="/events?tab=LIVE" className={styles.tickerLink}>
            <span className={styles.tickerTitle}>
              FC Mobile Hub — Live events, upcoming drops, rumors & redeem codes
            </span>
            <span className={styles.tickerMeta}>
              Tap to explore sources or suggest a community tip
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
      </div>

      <div className={styles.cards}>
        <Link href="/store" className={`${styles.card} ${styles.cardStore}`}>
          <div className={styles.cardTop}>
            <span className={styles.eyebrow}>Arena Store</span>
            <span className={styles.pill}>
              {dropActive
                ? "Drop -20%"
                : rewards
                  ? `◉ ${rewards.balance.toLocaleString()} coins`
                  : "29 styles"}
            </span>
          </div>
          <h2 className={styles.title}>Spend Arena Coins</h2>
          <p className={styles.sub}>
            Themes, badges, titles, story cards, chat flair, pitch themes &amp; Streak Freeze (
            {rewards ? `${rewards.streakFreezes}/${rewards.maxStreakFreezes}` : "0/3"}).
          </p>
          <span className={styles.cta}>Open Arena Store →</span>
        </Link>

        <div className={`${styles.card} ${styles.cardEvents}`}>
          <div className={styles.cardTop}>
            <span className={styles.eyebrow}>FC Mobile Hub</span>
            <span className={`${styles.pill} ${styles.pillBlue}`}>Live &amp; Rumors</span>
          </div>
          <h2 className={styles.title}>Events, Leaks &amp; Codes</h2>
          <div className={styles.chipRow}>
            <Link href="/events?tab=LIVE" className={styles.chipLink}>
              Live{counts ? ` (${counts.live})` : ""}
            </Link>
            <Link href="/events?tab=UPCOMING" className={styles.chipLink}>
              Upcoming{counts ? ` (${counts.upcoming})` : ""}
            </Link>
            <Link href="/events?tab=LEAKS" className={styles.chipLink}>
              Rumors{counts ? ` (${counts.leaks})` : ""}
            </Link>
            <Link href="/events?tab=CODES" className={styles.chipLink}>
              Codes{counts ? ` (${counts.codes})` : ""}
            </Link>
            <Link href="/events#suggest-tip" className={styles.chipLink}>
              + Suggest
            </Link>
          </div>
          <Link href="/events" className={styles.cta}>
            Open FC Mobile Hub →
          </Link>
        </div>
      </div>
    </section>
  );
}
