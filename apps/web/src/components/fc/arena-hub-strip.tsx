"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { authenticatedRequest, peekCurrentUser } from "@/lib/auth-client";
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

function isPlayerDropItem(item: HeadlineItem): boolean {
  return /\bplayer\s*drop\b|\bpotm\b|\btoty\b|\btots\b|\bicons?\b|\bheroes?\b|\bsignature\s*series\b|\bballon\s*d'?or\b|\bshapeshifters?\b/i.test(
    item.title,
  );
}

function isGenericGuideItem(item: HeadlineItem): boolean {
  if (item.redeemCode) return false;
  return /\bdeep\s*dive\b|\bpatch\s*notes?\b|\bhandbook\b|\bhow\s+to\s+play\b|\bwalkthrough\b/i.test(
    item.title,
  );
}

function tabForItem(item: HeadlineItem) {
  if (item.redeemCode || item.type === "REDEEM_CODE") return "CODES";
  if (isPlayerDropItem(item)) return "PLAYERS";
  if (item.type === "LEAK" || item.type === "RUMOR") return "LEAKS";
  if (item.type === "UPCOMING") return "UPCOMING";
  return "LIVE";
}

function shortTag(item: HeadlineItem): string {
  if (item.redeemCode) return "REDEEM";
  if (isPlayerDropItem(item)) return "PLAYER DROP";
  if (item.type === "UPCOMING") return "UPCOMING";
  if (item.type === "LEAK" || item.type === "RUMOR") return "LEAK";
  if (item.confidence === "CONFIRMED") return "LIVE EVENT";
  return "EVENT";
}

function headlineMode(item: HeadlineItem | null): "code" | "player" | "upcoming" | "leak" | "event" {
  if (!item) return "code";
  if (item.redeemCode) return "code";
  if (isPlayerDropItem(item)) return "player";
  if (item.type === "UPCOMING") return "upcoming";
  if (item.type === "LEAK" || item.type === "RUMOR") return "leak";
  return "event";
}

// Share one in-flight request + short cache so Ticker & Cards never double-fetch.
const PREVIEW_TTL_MS = 30_000;
let cachedPreview: { userId: string | null; data: EventsPreviewPayload; at: number } | null = null;
let inflightPreview: { userId: string | null; promise: Promise<EventsPreviewPayload | null> } | null = null;

function clearEventsPreviewCache() {
  cachedPreview = null;
  inflightPreview = null;
}

function getPreviewUserId(): string | null {
  return peekCurrentUser()?.id ?? null;
}

function fetchEventsPreview(): Promise<EventsPreviewPayload | null> {
  const userId = getPreviewUserId();
  if (cachedPreview && cachedPreview.userId === userId && Date.now() - cachedPreview.at < PREVIEW_TTL_MS) {
    return Promise.resolve(cachedPreview.data);
  }
  if (cachedPreview && cachedPreview.userId !== userId) {
    clearEventsPreviewCache();
  }
  if (inflightPreview && inflightPreview.userId === userId) {
    return inflightPreview.promise;
  }
  const requestUserId = userId;
  const promise = authenticatedRequest<ApiData<EventsPreviewPayload>>("/fc-mobile/items?tab=ALL")
    .then((res) => {
      if (getPreviewUserId() === requestUserId) {
        cachedPreview = { userId: requestUserId, data: res.data, at: Date.now() };
      }
      return res.data;
    })
    .catch(() => null)
    .finally(() => {
      if (inflightPreview?.promise === promise) {
        inflightPreview = null;
      }
    });
  inflightPreview = { userId: requestUserId, promise };
  return promise;
}

function useEventsPreview() {
  const [hub, setHub] = useState<EventsPreviewPayload | null>(() => {
    const userId = getPreviewUserId();
    return cachedPreview && cachedPreview.userId === userId ? cachedPreview.data : null;
  });
  useEffect(() => {
    let active = true;
    const syncPreview = () => {
      void fetchEventsPreview().then((data) => {
        if (active) setHub(data);
      });
    };
    const handleSignedOut = () => {
      clearEventsPreviewCache();
      if (active) setHub(null);
    };
    const handleSignedIn = () => {
      clearEventsPreviewCache();
      if (active) setHub(null);
      syncPreview();
    };
    window.addEventListener("fc-arena:signed-out", handleSignedOut);
    window.addEventListener("fc-arena:signed-in", handleSignedIn);
    syncPreview();
    return () => {
      active = false;
      window.removeEventListener("fc-arena:signed-out", handleSignedOut);
      window.removeEventListener("fc-arena:signed-in", handleSignedIn);
    };
  }, []);
  return hub;
}

export function ArenaHubTicker() {
  const hub = useEventsPreview();
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  async function copyTickerCode(code: string) {
    let copied = false;
    try {
      await navigator.clipboard.writeText(code);
      copied = true;
    } catch {
      try {
        const area = document.createElement("textarea");
        area.value = code;
        area.style.position = "fixed";
        area.style.opacity = "0";
        document.body.appendChild(area);
        area.select();
        copied = document.execCommand("copy");
        document.body.removeChild(area);
      } catch {
        copied = false;
      }
    }
    if (copied) {
      setCopiedCode(code);
      window.setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2000);
    }
  }

  const headlines = useMemo(() => {
    const all = [...(hub?.items ?? [])];
    // Skip generic EA Deep Dive / Patch Notes / Handbook items whenever real
    // redeem codes, player drops, upcoming events, leaks, or promos exist.
    const exciting = all.filter((item) => !isGenericGuideItem(item));
    const pool = exciting.length > 0 ? exciting : all;

    const score = (x: HeadlineItem) => {
      if (x.type === "REDEEM_CODE" && x.redeemCode) return x.confidence === "CONFIRMED" ? 110 : 100;
      if (x.redeemCode) return 95;
      if (isPlayerDropItem(x)) return x.confidence === "CONFIRMED" ? 85 : 80;
      if (x.type === "UPCOMING") return 65;
      if (x.type === "LEAK" || x.type === "RUMOR") return 45;
      if (x.confidence === "CONFIRMED") return 30;
      return 20;
    };

    return pool.sort((a, b) => score(b) - score(a));
  }, [hub?.items]);

  useEffect(() => {
    if (paused || headlines.length <= 1) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      setIdx((prev) => (prev + 1) % headlines.length);
    }, 3600);
    return () => window.clearInterval(timer);
  }, [paused, headlines.length]);

  const activeIndex = headlines.length > 0 ? idx % headlines.length : 0;
  const activeHeadline = headlines.length > 0 ? headlines[activeIndex] : null;
  const mode = headlineMode(activeHeadline);
  const isCode = mode === "code";
  const isPlayer = mode === "player";
  const badgeText =
    mode === "code" ? "CODE" : mode === "player" ? "NEW" : mode === "upcoming" ? "SOON" : mode === "leak" ? "LEAK" : "LIVE";
  const tickerToneClass =
    mode === "code"
      ? styles.tickerCodeMode
      : mode === "player"
        ? styles.tickerPlayerMode
        : mode === "upcoming"
          ? styles.tickerUpcomingMode
          : mode === "leak"
            ? styles.tickerLeakMode
            : "";
  const badgeToneClass =
    mode === "code"
      ? styles.tickerBadgeCode
      : mode === "player"
        ? styles.tickerBadgePlayer
        : mode === "upcoming"
          ? styles.tickerBadgeUpcoming
          : mode === "leak"
            ? styles.tickerBadgeLeak
            : "";
  const tagToneClass =
    mode === "code"
      ? styles.tickerTagCode
      : mode === "player"
        ? styles.tickerTagPlayer
        : mode === "leak"
          ? styles.tickerTagLeak
          : "";

  return (
    <section
      className={`${styles.ticker} ${tickerToneClass}`}
      aria-label="FC Mobile Live Headlines and Redeem Codes"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onTouchStart={() => setPaused(true)}
      onTouchEnd={() => setPaused(false)}
    >
      <span className={`${styles.tickerBadge} ${badgeToneClass}`}>
        <span className={styles.pulseDot} aria-hidden="true" />
        {badgeText}
      </span>
      {activeHeadline ? (
        <div key={activeHeadline.id} className={styles.tickerLink}>
          <span className={styles.tickerTopRow}>
            <span className={`${styles.tickerTag} ${tagToneClass}`}>
              {shortTag(activeHeadline)}
            </span>
            {activeHeadline.redeemCode && (
              <button
                type="button"
                className={styles.tickerCodeBtn}
                aria-label={`Copy redeem code ${activeHeadline.redeemCode}`}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  void copyTickerCode(activeHeadline.redeemCode!);
                }}
              >
                <code>{copiedCode === activeHeadline.redeemCode ? "COPIED!" : activeHeadline.redeemCode}</code>
              </button>
            )}
            <span className={styles.tickerMeta}>
              {isCode
                ? copiedCode === activeHeadline.redeemCode
                  ? "Ready"
                  : "Tap to copy"
                : isPlayer
                  ? "Cards"
                  : activeHeadline.confidence === "CONFIRMED"
                    ? "EA"
                    : activeHeadline.sourceLabel}
              {headlines.length > 1 ? ` · ${activeIndex + 1}/${headlines.length}` : ""}
            </span>
          </span>
          <Link href={`/events?tab=${tabForItem(activeHeadline)}`} className={styles.tickerTitle}>
            {activeHeadline.title}
          </Link>
        </div>
      ) : (
        <Link href="/events?tab=CODES" className={styles.tickerLink}>
          <span className={styles.tickerTopRow}>
            <span className={`${styles.tickerTag} ${styles.tickerTagCode}`}>REDEEM CODES</span>
            <span className={styles.tickerMeta}>Player Drops · Live Events</span>
          </span>
          <span className={styles.tickerTitle}>
            Active redeem codes &amp; new player drops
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
    const loadRewards = () => {
      authenticatedRequest<ApiData<DailyRewardsData>>("/experience/me/check-in")
        .then((res) => {
          if (active) setRewards(res.data);
        })
        .catch(() => {});
    };
    const handleSignedOut = () => {
      if (active) setRewards(null);
    };
    const handleSignedIn = () => {
      if (active) setRewards(null);
      loadRewards();
    };
    window.addEventListener("fc-arena:signed-out", handleSignedOut);
    window.addEventListener("fc-arena:signed-in", handleSignedIn);
    loadRewards();
    return () => {
      active = false;
      window.removeEventListener("fc-arena:signed-out", handleSignedOut);
      window.removeEventListener("fc-arena:signed-in", handleSignedIn);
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
          Card foils, badges, titles, story cards, chat flair &amp; Freeze ({rewards ? `${rewards.streakFreezes}/${rewards.maxStreakFreezes}` : "—"}).
        </p>
        <span className={styles.ctaPlatinum}>Open Store →</span>
      </Link>

      <div className={`${styles.card} ${styles.cardEvents}`}>
        <div className={styles.cardTop}>
          <span className={styles.eyebrowCyan}>FC Mobile</span>
          <span className={styles.pillCyan}>
            {counts && counts.codes > 0 ? `${counts.codes} Active` : "Live Hub"}
          </span>
        </div>
        <h2 className={styles.title}>Codes &amp; Players</h2>
        <div className={styles.chipRow}>
          <Link href="/events?tab=CODES" className={`${styles.chipLink} ${counts && counts.codes > 0 ? styles.chipLinkEmerald : ""}`}>
            Codes{counts && counts.codes > 0 ? ` (${counts.codes})` : ""}
          </Link>
          <Link href="/events?tab=PLAYERS" className={`${styles.chipLink} ${styles.chipLinkSapphire}`}>
            Players
          </Link>
          <Link href="/events?tab=LEAKS" className={styles.chipLink}>
            Leaks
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
