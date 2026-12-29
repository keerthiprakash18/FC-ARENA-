"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { authenticatedRequest, getCurrentUser, type CurrentUser } from "@/lib/auth-client";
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
  officialRedeemUrl: string;
  disclaimer: string;
  lastSync: { startedAt: string; finishedAt: string | null; status: string; publishedCount: number } | null;
  items: FcMobileItemView[];
}

function formatIst(iso: string | null) {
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

export default function FcMobileEventsPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [tab, setTab] = useState<EventsTab>("LIVE");
  const [data, setData] = useState<EventsPayload | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState("");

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
      await load(tab);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusyId(null);
    }
  }

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="FC Mobile Hub"
          icon="sparkle"
          subtitle="Live events, upcoming promos, leaks & active redeem codes synced with trusted sources."
          action={
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <Link href="/arena-talk" className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold">
                Arena Talk
              </Link>
              {user?.role === "SUPER_ADMIN" && (
                <Link href="/admin/events" className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold">
                  Manage
                </Link>
              )}
            </div>
          }
        />

        <div className={styles.topBar}>
          <div className={styles.tabs} role="group" aria-label="FC Mobile Hub sections">
            {(
              [
                ["LIVE", "Live Now"],
                ["UPCOMING", "Upcoming"],
                ["LEAKS", "Leaks & Rumors"],
                ["CODES", "Redeem Codes"],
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
          <a
            href={data?.officialRedeemUrl || "https://redeem.fcm.ea.com/"}
            target="_blank"
            rel="noopener noreferrer"
            className={styles.portalLink}
          >
            Official Redeem Portal ↗
          </a>
        </div>

        {data?.lastSync && (
          <p className={styles.syncMeta}>
            Last source sync: {formatIst(data.lastSync.finishedAt ?? data.lastSync.startedAt) ?? "Recent"} · Auto-refreshes every 6 hours.
          </p>
        )}

        {error && (
          <div role="alert" className={styles.disclaimer} style={{ borderColor: "var(--theme-danger)" }}>
            {error}
          </div>
        )}

        {!data ? (
          <div className={styles.grid} role="status" aria-label="Loading FC Mobile Hub">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} className={styles.skeletonCard} />
            ))}
          </div>
        ) : data.items.length === 0 ? (
          <div className={styles.empty}>
            No {tab === "CODES" ? "active redeem codes" : tab === "LEAKS" ? "leaks or rumors" : tab === "UPCOMING" ? "upcoming events" : "live events"} posted right now. Check back after the next 6-hour sync.
          </div>
        ) : (
          <div className={styles.grid}>
            {data.items.map((item) => {
              const cardClass =
                item.confidence === "CONFIRMED"
                  ? `${styles.card} ${styles.cardConfirmed}`
                  : item.confidence === "LIKELY"
                    ? `${styles.card} ${styles.cardLikely}`
                    : styles.card;
              const badgeClass =
                item.confidence === "CONFIRMED"
                  ? styles.badgeCONFIRMED
                  : item.confidence === "LIKELY"
                    ? styles.badgeLIKELY
                    : styles.badgeRUMOR;
              const startLabel = formatIst(item.startsAt);
              const endLabel = formatIst(item.endsAt);
              return (
                <article key={item.id} className={cardClass}>
                  <div className={styles.badgeRow}>
                    <span className={`${styles.badge} ${badgeClass}`}>
                      {item.confidence === "CONFIRMED" && <span className={styles.liveDot} aria-hidden="true" />}
                      {item.confidence === "RUMOR" ? "Rumor · Unverified" : item.confidence}
                    </span>
                    <span className={styles.badge}>{item.type.replace("_", " ")}</span>
                  </div>
                  <h3>{item.title}</h3>
                  <p className={styles.summary}>{item.summary}</p>
                  {item.redeemCode && (
                    <div className={styles.codeBox}>
                      <code>{item.redeemCode}</code>
                      <button
                        type="button"
                        className={`${styles.btn} ${styles.btnPrimary}`}
                        onClick={() => void copyCode(item.id, item.redeemCode!)}
                      >
                        {copiedId === item.id ? "Copied ✓" : copiedId === `err:${item.id}` ? "Copy failed" : "Copy"}
                      </button>
                    </div>
                  )}
                  {item.keyRewards.length > 0 && (
                    <div className={styles.rewards}>
                      {item.keyRewards.map((reward) => (
                        <span key={reward} className={styles.rewardPill}>
                          {reward}
                        </span>
                      ))}
                    </div>
                  )}
                  <div className={styles.actions}>
                    {tab === "CODES" || tab === "LEAKS" ? (
                      <>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          className={`${styles.btn} ${item.myVote === "WORKED" ? styles.btnActive : ""}`}
                          onClick={() => void vote(item.id, "WORKED")}
                        >
                          Worked ✓ ({item.votesWorked})
                        </button>
                        <button
                          type="button"
                          disabled={busyId === item.id}
                          className={`${styles.btn} ${item.myVote === "EXPIRED" ? styles.btnExpiredActive : ""}`}
                          onClick={() => void vote(item.id, "EXPIRED")}
                        >
                          Expired ✗ ({item.votesExpired})
                        </button>
                      </>
                    ) : null}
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
                    <Link href="/arena-talk" className={styles.btn}>
                      Discuss →
                    </Link>
                  </div>
                  <div className={styles.metaRow}>
                    <span>
                      {startLabel ? `Start: ${startLabel}` : ""}
                      {startLabel && endLabel ? " · " : ""}
                      {endLabel ? `Ends: ${endLabel}` : ""}
                    </span>
                    <a
                      href={item.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className={styles.sourceLink}
                    >
                      Source: {item.sourceLabel} ↗
                    </a>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        <p className={styles.disclaimer}>
          {data?.disclaimer ||
            "Unofficial community hub. Not affiliated with or endorsed by Electronic Arts Inc. All trademarks belong to their respective owners."}
        </p>
      </div>
    </AppShell>
  );
}
