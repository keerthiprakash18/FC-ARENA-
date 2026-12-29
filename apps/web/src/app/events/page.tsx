"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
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
  counts?: { live: number; upcoming: number; leaks: number; codes: number };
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
  const [tab, setTab] = useState<EventsTab>(() => {
    if (typeof window === "undefined") return "LIVE";
    const param = new URLSearchParams(window.location.search).get("tab")?.toUpperCase();
    return param === "UPCOMING" || param === "LEAKS" || param === "CODES" ? param : "LIVE";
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
      setTipMsg("Thanks! Your suggestion was sent for quick review before publishing.");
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
                ["LIVE", `Live Now${data?.counts ? ` (${data.counts.live})` : ""}`],
                ["UPCOMING", `Upcoming${data?.counts ? ` (${data.counts.upcoming})` : ""}`],
                ["LEAKS", `Leaks & Rumors${data?.counts ? ` (${data.counts.leaks})` : ""}`],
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

        <section id="suggest-tip" className={styles.card} aria-label="Player suggestions and tips">
          <div className={styles.badgeRow}>
            <span className={`${styles.badge} ${styles.badgeLIKELY}`}>Community Tips</span>
          </div>
          <h3>Suggest an Event, Rumor, or Redeem Code</h3>
          <p className={styles.summary}>
            Spotted a new FC Mobile event, teaser, or working code? Send it here — admins review every tip before it goes live.
          </p>
          {tipErr && <div role="alert" className={styles.disclaimer} style={{ borderColor: "var(--theme-danger)" }}>{tipErr}</div>}
          {tipMsg && <div role="status" className={styles.disclaimer} style={{ borderColor: "var(--theme-success)" }}>{tipMsg}</div>}
          <form onSubmit={(e) => void submitTip(e)} style={{ display: "grid", gap: 10 }}>
            <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(210px, 1fr))" }}>
              <input name="title" required maxLength={180} placeholder="Title (e.g. TOTY Reveal Rumor)" className="theme-input min-h-11 rounded-xl border px-3" />
              <select name="type" defaultValue="RUMOR" className="theme-input min-h-11 rounded-xl border px-3">
                <option value="RUMOR">Rumor</option>
                <option value="LEAK">Leak</option>
                <option value="UPCOMING">Upcoming Event</option>
                <option value="REDEEM_CODE">Redeem Code</option>
                <option value="LIVE">Live Event</option>
                <option value="GUIDE">Guide / Tip</option>
              </select>
              <input name="redeemCode" maxLength={24} placeholder="Redeem code (optional)" className="theme-input min-h-11 rounded-xl border px-3" />
              <input name="sourceUrl" type="url" placeholder="https:// source link (optional)" className="theme-input min-h-11 rounded-xl border px-3" />
            </div>
            <textarea name="summary" required maxLength={280} rows={2} placeholder="Short note about the event, leak, or code…" className="theme-input rounded-xl border p-3" />
            <div className={styles.actions}>
              <button type="submit" disabled={tipBusy} className={`${styles.btn} ${styles.btnPrimary}`}>
                {tipBusy ? "Sending…" : "Submit Suggestion"}
              </button>
              <Link href="/support" className={styles.btn}>
                App Feature Feedback →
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
