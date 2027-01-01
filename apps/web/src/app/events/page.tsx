"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { authenticatedRequest, getCurrentUser, invalidateSwrCachePrefix, type CurrentUser } from "@/lib/auth-client";
import { errorMessage, type ApiData } from "@/lib/player-experience";
import styles from "./events.module.css";

type EventsTab = "LIVE" | "UPCOMING" | "LEAKS" | "CODES" | "PLAYERS";

interface FcMobileItemView {
  id: string;
  title: string;
  type: string;
  confidence: "CONFIRMED" | "LIKELY" | "RUMOR";
  status: string;
  summary: string;
  keyRewards: string[];
  redeemCode: string | null;
  startsAt: string | null;
  endsAt: string | null;
  sourceLabel: string;
  sourceUrl: string;
  votesWorked: number;
  votesExpired: number;
  myVote: "WORKED" | "EXPIRED" | null;
  reminded: boolean;
}

interface EventsPayload {
  tab: EventsTab;
  counts?: { live: number; upcoming: number; leaks: number; codes: number };
  officialRedeemUrl: string;
  disclaimer: string;
  lastSync: { startedAt: string; finishedAt: string | null; status: string; publishedCount: number } | null;
  items: FcMobileItemView[];
}

interface PlayerCardItem {
  id: string;
  name: string;
  rating: number;
  position: string;
  program: string;
  programSlug: string;
  playerUrl: string;
}

interface PlayersPayload {
  programs: Array<{ name: string; slug: string; count: number }>;
  positions: string[];
  total: number;
  filteredCount: number;
  updatedAt: string;
  sourceUrl: string;
  disclaimer: string;
  players: PlayerCardItem[];
}

type BannerTheme = "frost" | "gold" | "emerald" | "violet" | "amber";

function formatShortDate(iso: string | null) {
  if (!iso) return null;
  try {
    return new Date(iso).toLocaleDateString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
    });
  } catch {
    return null;
  }
}

function formatSyncStamp(iso: string | null) {
  if (!iso) return null;
  try {
    const dt = new Date(iso);
    const sameDay =
      dt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" }) ===
      new Date().toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata" });
    return sameDay
      ? dt.toLocaleTimeString("en-IN", { timeZone: "Asia/Kolkata", hour: "numeric", minute: "2-digit" })
      : dt.toLocaleDateString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short" });
  } catch {
    return null;
  }
}

function getEventProgress(startsAt: string | null, endsAt: string | null) {
  if (!startsAt || !endsAt) return null;
  const start = new Date(startsAt).getTime();
  const end = new Date(endsAt).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return null;
  const now = Date.now();
  const totalDays = Math.max(1, Math.round((end - start) / 86_400_000));
  if (now < start) {
    const daysLeft = Math.max(1, Math.ceil((start - now) / 86_400_000));
    return { pct: 0, label: `Starts in ${daysLeft}d` };
  }
  const day = Math.min(totalDays, Math.max(1, Math.ceil((now - start) / 86_400_000)));
  const pct = Math.min(100, Math.max(4, Math.round(((now - start) / (end - start)) * 100)));
  return { pct, label: `Day ${day} of ${totalDays}` };
}

function pickBannerTheme(item: FcMobileItemView): BannerTheme {
  if (item.confidence === "CONFIRMED") return "gold";
  if (item.type === "LEAK" || item.type === "RUMOR") return "amber";
  if (item.type === "UPCOMING") return "violet";
  if (/winter|wonder|frost|ice|holiday|snow/i.test(item.title)) return "frost";
  return "emerald";
}

function pickCategoryTag(item: FcMobileItemView): string {
  if (item.confidence === "CONFIRMED") {
    if (/patch notes|update/i.test(item.title)) return "PATCH NOTES";
    if (/deep dive/i.test(item.title)) return "DEEP DIVE";
    if (/season|event|week|toty|ucl|fc mobile/i.test(item.title)) return "OFFICIAL EA";
    return "OFFICIAL EA";
  }
  if (item.keyRewards.includes("Player Drop")) return "PLAYER DROP";
  if (item.keyRewards.some((k) => /^draft$/i.test(k))) return "DRAFT";
  if (item.keyRewards.some((k) => /box/i.test(k))) return "BOX DRAW";
  if (item.type === "UPCOMING") return "UPCOMING";
  if (item.type === "LEAK") return "LEAK";
  if (item.type === "RUMOR") return "RUMOR";
  if (item.type === "GUIDE") return "GUIDE";
  return "LIVE EVENT";
}

function smartEventSummary(item: FcMobileItemView): string {
  const generic = /official ea sports fc mobile announcement\. open ea news for full patch notes and details\./i;
  if (!generic.test(item.summary.trim())) return item.summary;
  if (/patch notes|update/i.test(item.title)) {
    return "Gameplay tuning, fixes & balance changes — view full patch notes on EA News.";
  }
  if (/deep dive/i.test(item.title)) {
    return "Inside look at features, rewards & mechanics from the EA FC Mobile team.";
  }
  return "Read the official announcement, schedule & reward details on EA News.";
}

type PositionGroup = "gk" | "def" | "mid" | "fwd";

function positionGroup(pos: string): PositionGroup {
  const p = pos.toUpperCase();
  if (p === "GK") return "gk";
  if (["CB", "LB", "RB", "LWB", "RWB"].includes(p)) return "def";
  if (["CDM", "CM", "CAM", "LM", "RM"].includes(p)) return "mid";
  return "fwd";
}

function positionGroupLabel(group: PositionGroup): string {
  if (group === "gk") return "KEEPER";
  if (group === "def") return "DEFENDER";
  if (group === "mid") return "MIDFIELD";
  return "ATTACK";
}

function cardTierLabel(rating: number): string {
  if (rating >= 123) return "PRIME";
  if (rating >= 120) return "ICON";
  if (rating >= 116) return "HERO";
  return "LIVE";
}

function PositionArt({ group, monogram }: { group: PositionGroup; monogram: string }) {
  if (group === "gk") {
    return (
      <div className={styles.futCrest} aria-hidden="true">
        <svg viewBox="0 0 88 80" className={styles.futArtSvg} fill="none">
          <path
            d="M44 4 74 21v34L44 72 14 55V21L44 4Z"
            stroke="currentColor"
            strokeWidth="1.6"
            fill="currentColor"
            fillOpacity="0.1"
          />
          <circle cx="44" cy="39" r="17" stroke="currentColor" strokeWidth="1.4" strokeDasharray="3 3" opacity="0.55" />
          {/* Left glove silhouette */}
          <path
            d="M27 49V34c0-2 3-2 3 0v5h1.5V28c0-2 3-2 3 0v10H36V26.5c0-2 3-2 3 0v12h1.5V31c0-2 3-2 3 0v13c0 5-3.2 8.5-7.8 8.5H31c-2.5 0-4-1.4-4-3.5Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          {/* Right glove silhouette (mirrored) */}
          <path
            d="M61 49V34c0-2-3-2-3 0v5h-1.5V28c0-2-3-2-3 0v10H52V26.5c0-2-3-2-3 0v12h-1.5V31c0-2-3-2-3 0v13c0 5 3.2 8.5 7.8 8.5H57c2.5 0 4-1.4 4-3.5Z"
            fill="currentColor"
            fillOpacity="0.22"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
        </svg>
        <span className={styles.futMonogram}>{monogram}</span>
      </div>
    );
  }
  if (group === "def") {
    return (
      <div className={styles.futCrest} aria-hidden="true">
        <svg viewBox="0 0 88 80" className={styles.futArtSvg} fill="none">
          <path
            d="M44 5 72 15v23c0 17-12 28.5-28 35C28 66.5 16 55 16 38V15L44 5Z"
            stroke="currentColor"
            strokeWidth="1.8"
            fill="currentColor"
            fillOpacity="0.14"
          />
          <path
            d="M44 13 64 20.5v17c0 12.2-8.4 20.6-20 26-11.6-5.4-20-13.8-20-26v-17L44 13Z"
            stroke="currentColor"
            strokeWidth="1.2"
            opacity="0.55"
          />
          <path d="M24 44 64 24" stroke="currentColor" strokeWidth="1.4" opacity="0.4" />
          <path d="M44 13v50.5" stroke="currentColor" strokeWidth="1.2" opacity="0.35" />
        </svg>
        <span className={styles.futMonogram}>{monogram}</span>
      </div>
    );
  }
  if (group === "mid") {
    return (
      <div className={styles.futCrest} aria-hidden="true">
        <svg viewBox="0 0 88 80" className={styles.futArtSvg} fill="none">
          <circle cx="44" cy="40" r="30" stroke="currentColor" strokeWidth="1.6" fill="currentColor" fillOpacity="0.1" />
          <circle cx="44" cy="40" r="21" stroke="currentColor" strokeWidth="1.2" strokeDasharray="4 4" opacity="0.6" />
          {/* Playmaker tactical arrows */}
          <path d="M44 7v9M44 64v9M11 40h9M68 40h9" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" opacity="0.7" />
          <path d="M44 15 51 33 69 40 51 47 44 65 37 47 19 40 37 33 44 15Z" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
        </svg>
        <span className={styles.futMonogram}>{monogram}</span>
      </div>
    );
  }
  return (
    <div className={styles.futCrest} aria-hidden="true">
      <svg viewBox="0 0 88 80" className={styles.futArtSvg} fill="none">
        {/* Winged striker jersey silhouette */}
        <path
          d="M14 26 28 14h9l7 7 7-7h9l14 12-8 12-7-4v32H29V34l-7 4-8-12Z"
          stroke="currentColor"
          strokeWidth="1.8"
          fill="currentColor"
          fillOpacity="0.16"
          strokeLinejoin="round"
        />
        <path d="M37 14c1.8 4.2 12.2 4.2 14 0" stroke="currentColor" strokeWidth="1.4" opacity="0.6" />
        <path d="M32 58h24" stroke="currentColor" strokeWidth="1.4" opacity="0.5" />
        <path d="M44 7 46 11l4.5.6-3.2 3 .8 4.4L44 16.8 39.9 19l.8-4.4-3.2-3 4.5-.6L44 7Z" fill="currentColor" opacity="0.65" />
      </svg>
      <span className={styles.futMonogram}>{monogram}</span>
    </div>
  );
}

function playerMonogram(name: string): string {
  const parts = name
    .replace(/[^A-Za-zÀ-ÿ0-9\s-]/g, "")
    .split(/[\s-]+/)
    .filter(Boolean);
  if (parts.length === 0) return "FC";
  if (parts.length === 1) return parts[0]!.slice(0, 2).toUpperCase();
  return `${parts[0]![0] ?? ""}${parts[parts.length - 1]![0] ?? ""}`.toUpperCase();
}

function EventArtGlyph({ theme, title }: { theme: BannerTheme; title?: string }) {
  if (theme === "gold") {
    const isPatch = Boolean(title && /patch notes|update/i.test(title));
    const isDeepDive = Boolean(title && /deep dive/i.test(title));
    return (
      <span className={styles.bannerIconBox} aria-hidden="true">
        {isPatch ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
            <path d="M14 2v6h6M8 13h8M8 17h5" />
          </svg>
        ) : isDeepDive ? (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <path d="M12 3l7 4v5c0 4.5-3 7.8-7 9-4-1.2-7-4.5-7-9V7l7-4z" />
            <path d="M9.5 12l1.8 1.8 3.7-3.8" />
          </svg>
        )}
      </span>
    );
  }
  if (theme === "frost") {
    return (
      <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
        <circle cx="92" cy="36" r="34" fill="currentColor" opacity="0.1" />
        <path d="M92 14v44M70 36h44M77 21l30 30M107 21L77 51" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.55" />
        <circle cx="92" cy="36" r="5" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  if (theme === "amber") {
    return (
      <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
        <circle cx="92" cy="36" r="10" fill="currentColor" opacity="0.65" />
        <circle cx="92" cy="36" r="20" stroke="currentColor" strokeWidth="2" opacity="0.45" />
        <circle cx="92" cy="36" r="31" stroke="currentColor" strokeWidth="1.5" strokeDasharray="5 5" opacity="0.3" />
      </svg>
    );
  }
  if (theme === "violet") {
    return (
      <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
        <circle cx="92" cy="36" r="24" stroke="currentColor" strokeWidth="2.2" opacity="0.45" />
        <path d="M92 22v15l10 6" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" opacity="0.8" />
        <circle cx="92" cy="36" r="34" fill="currentColor" opacity="0.08" />
      </svg>
    );
  }
  return (
    <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
      <rect x="64" y="14" width="52" height="44" rx="6" stroke="currentColor" strokeWidth="1.8" opacity="0.38" />
      <path d="M90 14v44" stroke="currentColor" strokeWidth="1.6" opacity="0.3" />
      <circle cx="90" cy="36" r="9" stroke="currentColor" strokeWidth="1.8" opacity="0.5" />
      <circle cx="90" cy="36" r="3" fill="currentColor" opacity="0.7" />
    </svg>
  );
}

export default function FcMobileEventsPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tab, setTab] = useState<EventsTab>("LIVE");
  const [tabReady, setTabReady] = useState(false);

  useEffect(() => {
    const param = new URLSearchParams(window.location.search).get("tab")?.toUpperCase();
    if (
      param === "LIVE" ||
      param === "UPCOMING" ||
      param === "LEAKS" ||
      param === "CODES" ||
      param === "PLAYERS"
    ) {
      setTab(param);
    }
    setTabReady(true);
  }, []);
  const [data, setData] = useState<EventsPayload | null>(null);
  const [playersData, setPlayersData] = useState<PlayersPayload | null>(null);
  const [playersError, setPlayersError] = useState("");
  const [playerQuery, setPlayerQuery] = useState("");
  const [programFilter, setProgramFilter] = useState("ALL");
  const [posFilter, setPosFilter] = useState("ALL");
  const [playerSort, setPlayerSort] = useState<"ovr" | "name">("ovr");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tipBusy, setTipBusy] = useState(false);
  const [tipMsg, setTipMsg] = useState("");
  const [tipErr, setTipErr] = useState("");
  const [compareIds, setCompareIds] = useState<string[]>([]);

  const toggleCompare = (playerKey: string) => {
    setCompareIds((prev) => {
      if (prev.includes(playerKey)) return prev.filter((k) => k !== playerKey);
      if (prev.length >= 2) return [prev[1], playerKey];
      return [...prev, playerKey];
    });
  };

  const submitTip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setTipBusy(true);
    setTipErr("");
    setTipMsg("");
    try {
      const res = await authenticatedRequest<ApiData<{ status?: string; promoted?: boolean; duplicate?: boolean; notifiedCount?: number }>>(
        "/fc-mobile/suggest",
        {
          method: "POST",
          body: JSON.stringify({
            title: String(form.get("title") ?? "").trim(),
            type: String(form.get("type") ?? "RUMOR"),
            summary: String(form.get("summary") ?? "").trim(),
            redeemCode: String(form.get("redeemCode") ?? "").trim() || undefined,
            sourceUrl: String(form.get("sourceUrl") ?? "").trim() || undefined,
          }),
        },
      );
      formEl.reset();
      if (res.data?.status === "PUBLISHED") {
        const alerted = res.data?.notifiedCount ?? 0;
        setTipMsg(
          alerted > 0
            ? `Published live & alerted ${alerted} active players!`
            : "Published live to FC Mobile Hub!",
        );
        invalidateSwrCachePrefix("/fc-mobile/items");
        void load(tab);
      } else if (res.data?.duplicate) {
        setTipMsg("This tip is already queued for admin review.");
      } else {
        setTipMsg("Thanks! Your tip is queued for admin review before publishing.");
      }
    } catch (err) {
      setTipErr(errorMessage(err));
    } finally {
      setTipBusy(false);
    }
  };

  const load = useCallback(async (activeTab: EventsTab, signal?: AbortSignal) => {
    if (activeTab === "PLAYERS") {
      setPlayersError("");
      try {
        const [u, res] = await Promise.all([
          getCurrentUser(),
          authenticatedRequest<ApiData<PlayersPayload>>("/fc-mobile/players", { signal }),
        ]);
        if (signal?.aborted) return;
        setUser(u);
        setPlayersData(res.data);
      } catch (err) {
        if (signal?.aborted) return;
        setPlayersError(errorMessage(err));
      }
      return;
    }
    setError("");
    try {
      const [u, res] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<ApiData<EventsPayload>>(`/fc-mobile/items?tab=${activeTab}`, { signal }),
      ]);
      if (signal?.aborted) return;
      setUser(u);
      setData(res.data);
    } catch (err) {
      if (signal?.aborted) return;
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    if (!tabReady) return;
    const controller = new AbortController();
    void load(tab, controller.signal);
    return () => controller.abort();
  }, [load, tab, tabReady]);

  const filteredPlayers = useMemo(() => {
    const all = playersData?.players ?? [];
    const q = playerQuery.trim().toLowerCase();
    let list = all.filter((p) => {
      if (programFilter !== "ALL" && p.programSlug !== programFilter) return false;
      if (posFilter !== "ALL" && p.position !== posFilter) return false;
      if (
        q &&
        !p.name.toLowerCase().includes(q) &&
        !p.program.toLowerCase().includes(q) &&
        !p.position.toLowerCase().includes(q) &&
        !String(p.rating).includes(q)
      ) {
        return false;
      }
      return true;
    });
    if (playerSort === "name") {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name) || b.rating - a.rating);
    }
    return list;
  }, [playersData?.players, playerQuery, programFilter, posFilter, playerSort]);

  async function copyCode(id: string, code: string) {
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(code);
        copied = true;
      }
    } catch {
      copied = false;
    }
    if (!copied) {
      try {
        const helper = document.createElement("textarea");
        helper.value = code;
        helper.setAttribute("readonly", "true");
        helper.style.position = "fixed";
        helper.style.opacity = "0";
        document.body.appendChild(helper);
        helper.select();
        copied = document.execCommand("copy");
        document.body.removeChild(helper);
      } catch {
        copied = false;
      }
    }
    setCopiedId(copied ? id : `err:${id}`);
    window.setTimeout(
      () => setCopiedId((prev) => (prev === id || prev === `err:${id}` ? null : prev)),
      2200,
    );
  }

  async function vote(itemId: string, value: "WORKED" | "EXPIRED") {
    setBusyId(itemId);
    setError("");
    try {
      await authenticatedRequest(`/fc-mobile/items/${encodeURIComponent(itemId)}/vote`, {
        method: "POST",
        body: JSON.stringify({ vote: value }),
      });
      invalidateSwrCachePrefix("/fc-mobile/items");
      await load(tab);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  async function toggleReminder(itemId: string) {
    setBusyId(itemId);
    setError("");
    try {
      await authenticatedRequest(`/fc-mobile/items/${encodeURIComponent(itemId)}/reminder`, {
        method: "POST",
      });
      invalidateSwrCachePrefix("/fc-mobile/items");
      await load(tab);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  const redeemPortalUrl = data?.officialRedeemUrl || "https://redeem.fcm.ea.com/";
  const visibleItems = useMemo(() => {
    const base =
      tab === "CODES" ? (data?.items ?? []).filter((item) => Boolean(item.redeemCode)) : [...(data?.items ?? [])];
    if (tab !== "LIVE") return base;
    const rank = (item: FcMobileItemView) => {
      if (/\bplayer\s*drop\b|\bpotm\b|\btoty\b|\btots\b|\bicons?\b|\bheroes?\b|\bsignature\s*series\b|\bballon\s*d'?or\b/i.test(item.title)) {
        return 4;
      }
      if (/\bdeep\s*dive\b|\bpatch\s*notes?\b|\bhandbook\b/i.test(item.title)) {
        return 0;
      }
      return item.confidence === "CONFIRMED" ? 2 : 3;
    };
    return base.sort((a, b) => rank(b) - rank(a));
  }, [data?.items, tab]);

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="FC Mobile Hub"
          icon="sparkle"
          subtitle="Live drops, launched player cards, upcoming promos & verified redeem codes."
          action={
            <div className={styles.headerActions}>
              <Link
                href="/event-cup"
                className="inline-flex min-h-11 items-center rounded-xl bg-[#0C1722] px-3 text-sm font-bold text-[#D9B977] border border-[#D9B977]/45"
              >
                Official Event Cup →
              </Link>
              <Link
                href="/arena-talk"
                className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold"
              >
                Arena Talk
              </Link>
              {user?.role === "SUPER_ADMIN" && (
                <Link
                  href="/admin/events"
                  className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold"
                >
                  Manage
                </Link>
              )}
            </div>
          }
        />

        <section className={styles.heroBanner} aria-label="FC Mobile live status">
          <div className={styles.heroCopy}>
            <span className={styles.heroEyebrow}>
              <span className={styles.liveDot} aria-hidden="true" />
              Live Companion Feed
            </span>
            <h2 className={styles.heroTitle}>
              {data?.counts
                ? `${data.counts.codes} Active Codes · ${data.counts.live} Live Drops`
                : playersData
                  ? `${playersData.total} Launched Player Cards`
                  : "Auto-Checked Every 15 Min"}
            </h2>
            <p className={styles.heroSub}>
              Auto-synced every 15 min from RenderZ &amp; EA News.
              {data?.lastSync ? ` Last check: ${formatSyncStamp(data.lastSync.finishedAt ?? data.lastSync.startedAt) ?? "Just now"} IST.` : ""}
            </p>
          </div>
          <a
            href={redeemPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.portalLink}
          >
            Redeem at EA ↗
          </a>
        </section>

        <div className={styles.tabs} role="group" aria-label="FC Mobile Hub sections">
          {(
            [
              ["LIVE", `Live & Drops${data?.counts ? ` (${data.counts.live})` : ""}`],
              ["PLAYERS", `Player Cards${playersData ? ` (${playersData.total})` : ""}`],
              ["CODES", `Codes${data?.counts ? ` (${data.counts.codes})` : ""}`],
              ["UPCOMING", `Upcoming${data?.counts ? ` (${data.counts.upcoming})` : ""}`],
              ["LEAKS", `Leaks${data?.counts ? ` (${data.counts.leaks})` : ""}`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={styles.tab}
              aria-pressed={tab === key}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "PLAYERS" ? (
          <section className={styles.playersSection} aria-label="Launched FC Mobile player cards">
            <div className={styles.playerControls}>
              <div className={styles.playerSearchRow}>
                <input
                  type="search"
                  value={playerQuery}
                  onChange={(e) => setPlayerQuery(e.target.value)}
                  placeholder="Search player, OVR, position or program…"
                  aria-label="Search FC Mobile player cards"
                  className={`theme-input min-h-11 rounded-xl border px-3 text-sm ${styles.playerSearch}`}
                />
                <button
                  type="button"
                  className={styles.sortPill}
                  onClick={() => setPlayerSort((prev) => (prev === "ovr" ? "name" : "ovr"))}
                >
                  Sort: {playerSort === "ovr" ? "OVR ↓" : "A–Z"}
                </button>
              </div>

              {playersData && playersData.programs.length > 0 && (
                <div className={styles.filterRail} role="group" aria-label="Filter by program">
                  <button
                    type="button"
                    aria-pressed={programFilter === "ALL"}
                    className={`${styles.filterChip} ${programFilter === "ALL" ? styles.filterChipActive : ""}`}
                    onClick={() => setProgramFilter("ALL")}
                  >
                    All Programs ({playersData.total})
                  </button>
                  {playersData.programs.map((prog) => (
                    <button
                      key={prog.slug}
                      type="button"
                      aria-pressed={programFilter === prog.slug}
                      className={`${styles.filterChip} ${programFilter === prog.slug ? styles.filterChipActive : ""}`}
                      onClick={() => setProgramFilter(prog.slug)}
                    >
                      {prog.name} ({prog.count})
                    </button>
                  ))}
                </div>
              )}

              {playersData && playersData.positions.length > 0 && (
                <div className={styles.filterRail} role="group" aria-label="Filter by position">
                  <button
                    type="button"
                    aria-pressed={posFilter === "ALL"}
                    className={`${styles.filterChip} ${posFilter === "ALL" ? styles.filterChipPosActive : ""}`}
                    onClick={() => setPosFilter("ALL")}
                  >
                    All POS
                  </button>
                  {playersData.positions.map((pos) => (
                    <button
                      key={pos}
                      type="button"
                      aria-pressed={posFilter === pos}
                      className={`${styles.filterChip} ${posFilter === pos ? styles.filterChipPosActive : ""}`}
                      onClick={() => setPosFilter(pos)}
                    >
                      {pos}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {playersError && (
              <div role="alert" className={styles.errorBanner}>
                {playersError}
              </div>
            )}

            {!playersData ? (
              <div className={styles.playerGrid} role="status" aria-label="Loading player cards">
                {[0, 1, 2, 3, 4, 5].map((idx) => (
                  <div key={idx} className={styles.playerSkeleton} />
                ))}
              </div>
            ) : filteredPlayers.length === 0 ? (
              <div className={styles.empty}>
                <strong>No matching player cards found</strong>
                <span>Try clearing your search or selecting another program/position.</span>
              </div>
            ) : (
              <>
                <p className={styles.playerMeta}>
                  Showing {filteredPlayers.length} of {playersData.total} live cards · Original role artwork · Tap <strong>Compare</strong> on any 2 cards.
                </p>
                {compareIds.length > 0 && (() => {
                  const selected = compareIds
                    .map((key) => filteredPlayers.find((p) => `${p.id}:${p.programSlug}` === key) ?? (playersData.players ?? []).find((p) => `${p.id}:${p.programSlug}` === key))
                    .filter((p): p is PlayerCardItem => Boolean(p));
                  const ovrDiff = selected.length === 2 ? selected[0].rating - selected[1].rating : 0;
                  return (
                    <section
                      aria-label="Player comparison"
                      className="mb-3 rounded-2xl border border-sky-400/40 bg-gradient-to-br from-[#0b1c36] to-[#081224] p-3.5 text-slate-100 shadow-lg"
                    >
                      <div className="mb-2.5 flex items-center justify-between gap-2">
                        <strong className="text-xs font-extrabold uppercase tracking-wider text-sky-300">
                          Player Compare ({selected.length}/2)
                        </strong>
                        <button
                          type="button"
                          onClick={() => setCompareIds([])}
                          className="min-h-9 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3 py-1 text-[11px] font-bold text-[var(--theme-text)]"
                        >
                          Clear
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2.5">
                        {[0, 1].map((slot) => {
                          const p = selected[slot];
                          if (!p) {
                            return (
                              <div key={slot} className="grid min-h-[78px] place-items-center rounded-xl border border-dashed border-sky-500/35 bg-[var(--theme-elevated)] p-2 text-center text-[11px] text-[var(--theme-text-secondary)]">
                                Pick player {slot + 1}
                              </div>
                            );
                          }
                          const lead = selected.length === 2 && (slot === 0 ? ovrDiff > 0 : ovrDiff < 0);
                          return (
                            <div key={`${p.id}:${p.programSlug}`} className="rounded-xl border border-sky-500/30 bg-[var(--theme-elevated)] p-2.5">
                              <div className="flex items-baseline justify-between gap-1">
                                <span className={`text-lg font-black ${lead ? "text-emerald-600 dark:text-emerald-300" : "text-[var(--theme-text)]"}`}>{p.rating}</span>
                                <span className="rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-bold text-sky-700 dark:text-sky-200">{p.position}</span>
                              </div>
                              <p className="mt-1 truncate text-xs font-bold text-[var(--theme-text)]">{p.name}</p>
                              <p className="truncate text-[10px] text-[var(--theme-text-secondary)]">{p.program}</p>
                              {lead && <span className="mt-1 inline-block text-[10px] font-extrabold text-emerald-600 dark:text-emerald-300">+{Math.abs(ovrDiff)} OVR</span>}
                            </div>
                          );
                        })}
                      </div>
                    </section>
                  );
                })()}
                <div className={styles.playerGrid}>
                  {filteredPlayers.map((player) => {
                    const cardKey = `${player.id}:${player.programSlug}`;
                    const isPicked = compareIds.includes(cardKey);
                    const group = positionGroup(player.position);
                    const tierLabel = cardTierLabel(player.rating);
                    return (
                      <div key={cardKey} className="flex flex-col gap-1.5">
                        <a
                          href={player.playerUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-pos-group={group}
                          className={`${styles.futCard} ${styles[`pos_${group}`]}`}
                        >
                          <div className={styles.futTop}>
                            <div className={styles.futRatingWrap}>
                              <span className={styles.futOvr}>{player.rating}</span>
                              <span className={styles.futPos}>{player.position}</span>
                            </div>
                            <div className={styles.futTopRight}>
                              <span className={styles.futTierTag}>{tierLabel}</span>
                              <span className={styles.futGroupTag}>{positionGroupLabel(group)}</span>
                            </div>
                          </div>
                          <PositionArt group={group} monogram={playerMonogram(player.name)} />
                          <div className={styles.futFooter}>
                            <strong className={styles.futName}>{player.name}</strong>
                            <span className={styles.futProgram}>{player.program}</span>
                            <span className={styles.futCta}>Real Card &amp; Stats ↗</span>
                          </div>
                        </a>
                        <button
                          type="button"
                          aria-pressed={isPicked}
                          onClick={() => toggleCompare(cardKey)}
                          className={
                            isPicked
                              ? "min-h-10 rounded-lg border border-emerald-500/50 bg-emerald-500/15 px-2 text-[11px] font-extrabold text-emerald-700 dark:text-emerald-200"
                              : "min-h-10 rounded-lg border border-sky-500/35 bg-[var(--theme-elevated)] px-2 text-[11px] font-bold text-[var(--theme-text)]"
                          }
                        >
                          {isPicked ? "✓ Selected" : "+ Compare"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </section>
        ) : (
          <>
            {error && (
              <div role="alert" className={styles.errorBanner}>
                {error}
              </div>
            )}

            {!data ? (
              <div className={styles.grid} role="status" aria-label="Loading FC Mobile Hub">
                {[0, 1, 2, 3].map((idx) => (
                  <div key={idx} className={styles.skeletonCard} />
                ))}
              </div>
            ) : visibleItems.length === 0 ? (
              <div className={styles.empty}>
                <strong>
                  {tab === "CODES"
                    ? "No verified redeem codes active right now"
                    : tab === "LEAKS"
                      ? "No fresh leaks or rumors right now"
                      : tab === "UPCOMING"
                        ? "No upcoming drops scheduled yet"
                        : "No live events posted yet"}
                </strong>
                <span>Check back after the next 15-min sync, or submit a tip below.</span>
              </div>
            ) : tab === "CODES" ? (
              <div className={styles.codeGrid}>
                {visibleItems.map((item) => {
                  const releasedLabel = formatShortDate(item.startsAt);
                  const primaryReward =
                    item.keyRewards[0] ||
                    item.summary.replace(/^Reward:\s*/i, "").replace(/\.\s*Redeem.*$/i, "");
                  const isCopied = copiedId === item.id;
                  const isCopyErr = copiedId === `err:${item.id}`;
                  return (
                    <article key={item.id} className={styles.ticketCard}>
                      <span className={`${styles.notch} ${styles.notchLeft}`} aria-hidden="true" />
                      <span className={`${styles.notch} ${styles.notchRight}`} aria-hidden="true" />
                      <div className={styles.ticketTop}>
                        <span className={styles.ticketBadge}>
                          <span className={styles.liveDot} aria-hidden="true" />
                          {item.confidence === "CONFIRMED"
                            ? "Official EA"
                            : item.confidence === "LIKELY"
                              ? "Multi-Source"
                              : "Active Code"}
                        </span>
                        <span className={styles.ticketDate}>
                          {releasedLabel ? `Added ${releasedLabel}` : "Live"}
                        </span>
                      </div>

                      <div className={styles.ticketCodeRow}>
                        <code className={styles.ticketCode}>{item.redeemCode}</code>
                      </div>

                      {primaryReward && (
                        <div className={styles.ticketReward}>
                          <span className={styles.ticketRewardLabel}>Reward</span>
                          <strong className={styles.ticketRewardValue}>{primaryReward}</strong>
                        </div>
                      )}

                      <div className={styles.ticketCtas}>
                        <button
                          type="button"
                          className={`${styles.btn} ${isCopied ? styles.btnSuccessSolid : styles.btnGoldSolid}`}
                          onClick={() => void copyCode(item.id, item.redeemCode!)}
                        >
                          {isCopied ? "Copied ✓" : isCopyErr ? "Copy Failed" : "Copy Code"}
                        </button>
                        <a
                          href={redeemPortalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`${styles.btn} ${styles.btnDarkOutline}`}
                        >
                          Redeem ↗
                        </a>
                      </div>

                      <div className={styles.ticketFooter}>
                        <div className={styles.voteGroup}>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            className={`${styles.votePill} ${item.myVote === "WORKED" ? styles.voteWorked : ""}`}
                            onClick={() => void vote(item.id, "WORKED")}
                          >
                            Worked ({item.votesWorked})
                          </button>
                          <button
                            type="button"
                            disabled={busyId === item.id}
                            className={`${styles.votePill} ${item.myVote === "EXPIRED" ? styles.voteExpired : ""}`}
                            onClick={() => void vote(item.id, "EXPIRED")}
                          >
                            Expired ({item.votesExpired})
                          </button>
                        </div>
                        <a
                          href={item.sourceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={styles.ticketSource}
                        >
                          {item.sourceLabel} ↗
                        </a>
                      </div>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className={styles.grid}>
                {visibleItems.map((item) => {
                  const theme = pickBannerTheme(item);
                  const tag = pickCategoryTag(item);
                  const startLabel = formatShortDate(item.startsAt);
                  const endLabel = formatShortDate(item.endsAt);
                  const progress = getEventProgress(item.startsAt, item.endsAt);
                  const detailChips = item.keyRewards.filter(
                    (r) => !/^(official ea|player drop|draft|box draw)$/i.test(r),
                  );
                  return (
                    <article key={item.id} className={`${styles.eventCard} ${styles[`theme_${theme}`]}`}>
                      <div className={`${styles.eventBanner} ${styles[`banner_${theme}`]}`}>
                        <EventArtGlyph theme={theme} title={item.title} />
                        <div className={styles.bannerTop}>
                          <span className={styles.bannerTag}>
                            {item.confidence === "CONFIRMED" && <span className={styles.liveDot} aria-hidden="true" />}
                            {tag}
                          </span>
                          {startLabel && (
                            <span className={styles.bannerDate}>
                              {startLabel}
                              {endLabel ? ` – ${endLabel}` : ""}
                            </span>
                          )}
                        </div>
                        <h3 className={styles.bannerTitle}>{item.title}</h3>
                      </div>

                      <div className={styles.eventBody}>
                        {progress && (
                          <div className={styles.progressWrap}>
                            <div className={styles.progressMeta}>
                              <span>{progress.label}</span>
                              {endLabel && <span>Ends {endLabel}</span>}
                            </div>
                            <div className={styles.progressTrack} aria-hidden="true">
                              <div className={styles.progressFill} style={{ width: `${progress.pct}%` }} />
                            </div>
                          </div>
                        )}

                        <p className={styles.summary}>{smartEventSummary(item)}</p>

                        {detailChips.length > 0 && (
                          <div className={styles.rewards}>
                            {detailChips.map((chip) => (
                              <span key={chip} className={styles.rewardPill}>
                                {chip}
                              </span>
                            ))}
                          </div>
                        )}

                        <div className={styles.actions}>
                          {tab === "UPCOMING" && (
                            <button
                              type="button"
                              disabled={busyId === item.id}
                              className={`${styles.btn} ${item.reminded ? styles.btnActive : styles.btnPrimary}`}
                              onClick={() => void toggleReminder(item.id)}
                            >
                              {item.reminded ? "Reminder Set ✓" : "Remind Me"}
                            </button>
                          )}
                          {tab === "LEAKS" && (
                            <>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                className={`${styles.btn} ${item.myVote === "WORKED" ? styles.btnActive : ""}`}
                                onClick={() => void vote(item.id, "WORKED")}
                              >
                                Legit ({item.votesWorked})
                              </button>
                              <button
                                type="button"
                                disabled={busyId === item.id}
                                className={`${styles.btn} ${item.myVote === "EXPIRED" ? styles.btnExpiredActive : ""}`}
                                onClick={() => void vote(item.id, "EXPIRED")}
                              >
                                Fake ({item.votesExpired})
                              </button>
                            </>
                          )}
                          <a
                            href={item.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className={`${styles.btn} ${tab !== "UPCOMING" ? styles.btnPrimary : ""}`}
                          >
                            {item.sourceLabel.includes("RenderZ")
                              ? "View on RenderZ ↗"
                              : item.confidence === "CONFIRMED"
                                ? "Official EA ↗"
                                : "Source ↗"}
                          </a>
                          <Link href="/arena-talk" className={styles.btn}>
                            Discuss
                          </Link>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        <section id="suggest-tip" className={styles.tipPanel} aria-label="Player suggestions and tips">
          <div className={styles.tipHead}>
            <span className={styles.tipBadge}>
              {user?.role === "SUPER_ADMIN" ? "Admin Direct Publish" : "Community Tips"}
            </span>
            <h3>{user?.role === "SUPER_ADMIN" ? "Publish a Code or Drop Live" : "Spot a New Code or Drop?"}</h3>
            <p className={styles.summary}>
              {user?.role === "SUPER_ADMIN"
                ? "Signed in as Admin — entries publish live immediately and alert players for redeem codes."
                : "Send a working redeem code, weekly drop, or leak — admins verify before it appears live."}
            </p>
          </div>
          {tipErr && <div role="alert" className={styles.errorBanner}>{tipErr}</div>}
          {tipMsg && <div role="status" className={styles.okBanner}>{tipMsg}</div>}
          <form onSubmit={(e) => void submitTip(e)} className={styles.tipForm}>
            <div className={styles.tipGrid}>
              <input name="title" required maxLength={180} placeholder="Title (e.g. TOTY Week 1 Drop)" className="theme-input min-h-11 rounded-xl border px-3" />
              <select name="type" defaultValue="REDEEM_CODE" className="theme-input min-h-11 rounded-xl border px-3">
                <option value="REDEEM_CODE">Redeem Code</option>
                <option value="UPCOMING">Upcoming Event</option>
                <option value="LEAK">Leak</option>
                <option value="RUMOR">Rumor</option>
                <option value="LIVE">Live Event</option>
                <option value="GUIDE">Guide / Tip</option>
              </select>
              <input name="redeemCode" maxLength={24} placeholder="Code (optional)" className="theme-input min-h-11 rounded-xl border px-3" />
              <input name="sourceUrl" type="url" placeholder="https:// source link (optional)" className="theme-input min-h-11 rounded-xl border px-3" />
            </div>
            <textarea name="summary" required maxLength={280} rows={2} placeholder="Reward or short note…" className="theme-input rounded-xl border p-3" />
            <div className={styles.actions}>
              <button type="submit" disabled={tipBusy} className={`${styles.btn} ${styles.btnPrimary}`}>
                {tipBusy
                  ? user?.role === "SUPER_ADMIN"
                    ? "Publishing…"
                    : "Sending…"
                  : user?.role === "SUPER_ADMIN"
                    ? "Publish Live Now"
                    : "Submit Tip"}
              </button>
              <Link href="/help" className={styles.btn}>
                App Feedback →
              </Link>
            </div>
          </form>
        </section>

        <p className={styles.disclaimer}>
          {data?.disclaimer ||
            playersData?.disclaimer ||
            "Unofficial community hub. Not affiliated with or endorsed by Electronic Arts Inc. All trademarks belong to their respective owners."}
        </p>
      </div>
    </AppShell>
  );
}
