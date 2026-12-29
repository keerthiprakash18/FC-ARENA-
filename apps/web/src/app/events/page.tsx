"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { authenticatedRequest, getCurrentUser, invalidateSwrCachePrefix, type CurrentUser } from "@/lib/auth-client";
import { errorMessage, type ApiData } from "@/lib/player-experience";
import styles from "./events.module.css";

type EventsTab = "LIVE" | "UPCOMING" | "LEAKS" | "CODES";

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
  if (item.confidence === "CONFIRMED") return "OFFICIAL EA";
  if (item.keyRewards.includes("Player Drop")) return "PLAYER DROP";
  if (item.keyRewards.some((k) => /^draft$/i.test(k))) return "DRAFT";
  if (item.keyRewards.some((k) => /box/i.test(k))) return "BOX DRAW";
  if (item.type === "UPCOMING") return "UPCOMING";
  if (item.type === "LEAK") return "LEAK";
  if (item.type === "RUMOR") return "RUMOR";
  if (item.type === "GUIDE") return "GUIDE";
  return "LIVE EVENT";
}

function EventArtGlyph({ theme }: { theme: BannerTheme }) {
  if (theme === "frost") {
    return (
      <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
        <circle cx="92" cy="36" r="34" fill="currentColor" opacity="0.1" />
        <path d="M92 14v44M70 36h44M77 21l30 30M107 21L77 51" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" opacity="0.55" />
        <circle cx="92" cy="36" r="5" fill="currentColor" opacity="0.85" />
      </svg>
    );
  }
  if (theme === "gold") {
    return (
      <svg className={styles.bannerGlyph} viewBox="0 0 120 72" fill="none" aria-hidden="true">
        <circle cx="92" cy="36" r="34" fill="currentColor" opacity="0.12" />
        <path d="M92 16l5.4 11 12.1 1.8-8.8 8.5 2.1 12-10.8-5.7-10.8 5.7 2.1-12-8.8-8.5 12.1-1.8L92 16z" stroke="currentColor" strokeWidth="2.2" fill="currentColor" fillOpacity="0.22" strokeLinejoin="round" />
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
  const [tab, setTab] = useState<EventsTab>(() => {
    if (typeof window === "undefined") return "LIVE";
    const param = new URLSearchParams(window.location.search).get("tab")?.toUpperCase();
    return param === "LIVE" || param === "UPCOMING" || param === "LEAKS" || param === "CODES" ? param : "LIVE";
  });
  const [data, setData] = useState<EventsPayload | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [tipBusy, setTipBusy] = useState(false);
  const [tipMsg, setTipMsg] = useState("");
  const [tipErr, setTipErr] = useState("");

  const submitTip = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formEl = event.currentTarget;
    const form = new FormData(formEl);
    setTipBusy(true);
    setTipErr("");
    setTipMsg("");
    try {
      await authenticatedRequest("/fc-mobile/suggest", {
        method: "POST",
        body: JSON.stringify({
          title: String(form.get("title") ?? "").trim(),
          type: String(form.get("type") ?? "RUMOR"),
          summary: String(form.get("summary") ?? "").trim(),
          redeemCode: String(form.get("redeemCode") ?? "").trim() || undefined,
          sourceUrl: String(form.get("sourceUrl") ?? "").trim() || undefined,
        }),
      });
      formEl.reset();
      setTipMsg("Thanks! Your tip is queued for admin review before publishing.");
    } catch (err) {
      setTipErr(errorMessage(err));
    } finally {
      setTipBusy(false);
    }
  };

  const load = useCallback(async (activeTab: EventsTab) => {
    setError("");
    try {
      const [u, res] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<ApiData<EventsPayload>>(`/fc-mobile/items?tab=${activeTab}`),
      ]);
      setUser(u);
      setData(res.data);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load(tab);
  }, [load, tab]);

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
  const visibleItems =
    tab === "CODES" ? (data?.items ?? []).filter((item) => Boolean(item.redeemCode)) : (data?.items ?? []);

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="FC Mobile Hub"
          icon="sparkle"
          subtitle="Live drops, weekly player programs, upcoming promos & verified redeem codes."
          action={
            <div className={styles.headerActions}>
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
                : "Updated Every 6 Hours"}
            </h2>
            <p className={styles.heroSub}>
              Synced from Official EA News, RenderZ Calendar &amp; Programs, and Radio Times.
              {data?.lastSync ? ` Last sync: ${formatShortDate(data.lastSync.finishedAt ?? data.lastSync.startedAt) ?? "Today"}.` : ""}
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
              ["UPCOMING", `Upcoming${data?.counts ? ` (${data.counts.upcoming})` : ""}`],
              ["LEAKS", `Leaks${data?.counts ? ` (${data.counts.leaks})` : ""}`],
              ["CODES", `Redeem Codes${data?.counts ? ` (${data.counts.codes})` : ""}`],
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
            <span>Check back after the next 6-hour sync, or submit a tip below.</span>
          </div>
        ) : tab === "CODES" ? (
          <div className={styles.codeGrid}>
            {visibleItems.map((item) => {
              const releasedLabel = formatShortDate(item.startsAt);
              const primaryReward = item.keyRewards[0] || item.summary.replace(/^Reward:\s*/i, "").replace(/\.\s*Redeem.*$/i, "");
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
                    <EventArtGlyph theme={theme} />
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

                    <p className={styles.summary}>{item.summary}</p>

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

        <section id="suggest-tip" className={styles.tipPanel} aria-label="Player suggestions and tips">
          <div className={styles.tipHead}>
            <span className={styles.tipBadge}>Community Tips</span>
            <h3>Spot a New Code or Drop?</h3>
            <p className={styles.summary}>
              Send a working redeem code, weekly drop, or leak — admins verify before it appears live.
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
                {tipBusy ? "Sending…" : "Submit Tip"}
              </button>
              <Link href="/help" className={styles.btn}>
                App Feedback →
              </Link>
            </div>
          </form>
        </section>

        <p className={styles.disclaimer}>
          {data?.disclaimer ||
            "Unofficial community hub. Not affiliated with or endorsed by Electronic Arts Inc. All trademarks belong to their respective owners."}
        </p>
      </div>
    </AppShell>
  );
}
