"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { AppShell } from "@/components/app/app-shell";
import { FcPageHeader } from "@/components/fc/fc-ui";
import { authenticatedRequest, getCurrentUser, type CurrentUser } from "@/lib/auth-client";
import { errorMessage, type ApiData } from "@/lib/player-experience";
import styles from "@/app/events/events.module.css";

interface AdminItem {
  id: string;
  title: string;
  type: string;
  confidence: string;
  status: string;
  summary?: string;
  redeemCode: string | null;
  sourceLabel: string;
  votesWorked: number;
  votesExpired: number;
}

interface SyncRun {
  id: string;
  startedAt: string;
  status: string;
  fetchedCount: number;
  publishedCount: number;
  rejectedCount: number;
  errorSummary: string | null;
}

export default function AdminFcMobileEventsPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [items, setItems] = useState<AdminItem[]>([]);
  const [runs, setRuns] = useState<SyncRun[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [presetType, setPresetType] = useState("REDEEM_CODE");
  const [presetSourceLabel, setPresetSourceLabel] = useState("Official EA");
  const [presetSourceUrl, setPresetSourceUrl] = useState("https://redeem.fcm.ea.com/");
  const [notifyAll, setNotifyAll] = useState(true);

  const load = useCallback(async () => {
    setError("");
    try {
      const [u, res] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<ApiData<{ items: AdminItem[]; runs: SyncRun[] }>>("/fc-mobile/admin/items"),
      ]);
      setUser(u);
      setItems(res.data.items);
      setRuns(res.data.runs);
    } catch (err) {
      setError(errorMessage(err));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function syncNow() {
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const res = await authenticatedRequest<
        ApiData<{ skipped?: boolean; reason?: string; status?: string; fetchedCount?: number; publishedCount?: number }>
      >(
        "/fc-mobile/admin/sync",
        { method: "POST" },
      );
      if (res.data.skipped) {
        setMessage(res.data.reason || "Sync is already running — try again in a moment.");
      } else {
        setMessage(
          `Sync ${res.data.status ?? "done"} — fetched ${res.data.fetchedCount ?? 0}, added/promoted ${res.data.publishedCount ?? 0}.`,
        );
      }
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function setStatus(id: string, status: string) {
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await authenticatedRequest<ApiData<{ notifiedCount?: number }>>(
        `/fc-mobile/admin/items/${encodeURIComponent(id)}/status`,
        {
          method: "PATCH",
          body: JSON.stringify({ status }),
        },
      );
      const alerted = res.data?.notifiedCount ?? 0;
      if (status === "PUBLISHED") {
        setMessage(
          alerted > 0
            ? `Approved & published live! Alerted ${alerted} active players.`
            : "Approved & published live!",
        );
      } else if (status === "EXPIRED") {
        setMessage("Marked expired.");
      } else {
        setMessage("Hidden from public hub.");
      }
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const res = await authenticatedRequest<ApiData<{ notifiedCount?: number }>>("/fc-mobile/admin/items", {
        method: "POST",
        body: JSON.stringify({
          title: String(form.get("title") ?? ""),
          type: String(form.get("type") ?? "LIVE"),
          confidence: String(form.get("confidence") ?? "CONFIRMED"),
          summary: String(form.get("summary") ?? ""),
          redeemCode: String(form.get("redeemCode") ?? "").trim() || undefined,
          sourceLabel: String(form.get("sourceLabel") ?? ""),
          sourceUrl: String(form.get("sourceUrl") ?? ""),
          notifyAll,
        }),
      });
      formElement.reset();
      const alerted = res.data?.notifiedCount ?? 0;
      setMessage(alerted > 0 ? `Published & alerted ${alerted} active players.` : "Published to FC Mobile Hub.");
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const pendingDrafts = items.filter((item) => item.status === "DRAFT");
  const otherItems = items.filter((item) => item.status !== "DRAFT");

  return (
    <AppShell currentUser={user || undefined}>
      <div className={styles.page}>
        <FcPageHeader
          title="Manage FC Mobile Hub"
          icon="settings"
          subtitle="Auto-syncs active redeem codes every 15 min & full hub every 6 hrs. Approve drafts, publish instantly, or hide expired codes."
          action={
            <div style={{ display: "flex", gap: 8 }}>
              <Link href="/events" className="theme-secondary-button inline-flex min-h-11 items-center border px-3 text-sm font-semibold">
                View Hub
              </Link>
              <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy} onClick={() => void syncNow()}>
                Sync Now
              </button>
            </div>
          }
        />

        {error && <div role="alert" className={styles.disclaimer} style={{ borderColor: "var(--theme-danger)" }}>{error}</div>}
        {message && <div role="status" className={styles.disclaimer} style={{ borderColor: "var(--theme-success)" }}>{message}</div>}

        <form onSubmit={(e) => void create(e)} className={styles.card}>
          <h3>Quick Publish (Codes, Leaks &amp; Drops)</h3>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setPresetType("REDEEM_CODE");
                setPresetSourceLabel("Official EA");
                setPresetSourceUrl("https://redeem.fcm.ea.com/");
                setNotifyAll(true);
              }}
            >
              Redeem Code Preset
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setPresetType("LEAK");
                setPresetSourceLabel("Community Leak");
                setPresetSourceUrl("https://fcarena.in/events");
                setNotifyAll(false);
              }}
            >
              Leak / Rumor Preset
            </button>
            <button
              type="button"
              className={styles.btn}
              onClick={() => {
                setPresetType("LIVE");
                setPresetSourceLabel("RenderZ Programs");
                setPresetSourceUrl("https://renderz.app/24/programs");
                setNotifyAll(false);
              }}
            >
              Player Drop Preset
            </button>
          </div>
          <div style={{ display: "grid", gap: 10, gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))" }}>
            <input name="title" required placeholder="Title (e.g. WINTERBREAK — Gems Pack)" className="theme-input min-h-11 rounded-xl border px-3" />
            <select name="type" value={presetType} onChange={(e) => setPresetType(e.target.value)} className="theme-input min-h-11 rounded-xl border px-3">
              <option value="LIVE">LIVE</option>
              <option value="UPCOMING">UPCOMING</option>
              <option value="LEAK">LEAK</option>
              <option value="RUMOR">RUMOR</option>
              <option value="REDEEM_CODE">REDEEM_CODE</option>
              <option value="GUIDE">GUIDE</option>
            </select>
            <select name="confidence" defaultValue="CONFIRMED" className="theme-input min-h-11 rounded-xl border px-3">
              <option value="CONFIRMED">CONFIRMED</option>
              <option value="LIKELY">LIKELY</option>
              <option value="RUMOR">RUMOR</option>
            </select>
            <input name="redeemCode" placeholder="Redeem code (optional)" className="theme-input min-h-11 rounded-xl border px-3" />
            <input name="sourceLabel" required value={presetSourceLabel} onChange={(e) => setPresetSourceLabel(e.target.value)} placeholder="Source label" className="theme-input min-h-11 rounded-xl border px-3" />
            <input name="sourceUrl" required type="url" value={presetSourceUrl} onChange={(e) => setPresetSourceUrl(e.target.value)} placeholder="https://..." className="theme-input min-h-11 rounded-xl border px-3" />
          </div>
          <textarea name="summary" required maxLength={280} placeholder="Short original 1–2 line summary (no copied text)..." className="theme-input rounded-xl border p-3" rows={2} />
          <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold">
            <input type="checkbox" checked={notifyAll} onChange={(e) => setNotifyAll(e.target.checked)} className="h-4 w-4 accent-[#38bdf8]" />
            Send push notification alert to all active players
          </label>
          <button type="submit" disabled={busy} className={`${styles.btn} ${styles.btnPrimary}`} style={{ alignSelf: "flex-start" }}>
            Publish Entry
          </button>
        </form>

        {runs.length > 0 && (
          <div className={styles.card}>
            <h3>Recent Sync Runs</h3>
            {runs.slice(0, 5).map((run) => (
              <p key={run.id} className={styles.summary}>
                <strong>{run.status}</strong> · {new Date(run.startedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })} · fetched {run.fetchedCount}, added {run.publishedCount}, rejected {run.rejectedCount}
                {run.errorSummary ? ` (${run.errorSummary})` : ""}
              </p>
            ))}
          </div>
        )}

        {pendingDrafts.length > 0 && (
          <section className={styles.card} aria-label="Pending approval">
            <h3>Pending Approval ({pendingDrafts.length})</h3>
            <p className={styles.summary}>
              Submitted tips waiting for review. Approving a redeem code publishes it live immediately and alerts players.
            </p>
            <div className={styles.grid}>
              {pendingDrafts.map((item) => (
                <article key={item.id} className={styles.card}>
                  <div className={styles.badgeRow}>
                    <span className={styles.badge}>DRAFT</span>
                    <span className={styles.badge}>{item.type}</span>
                    <span className={styles.badge}>{item.sourceLabel}</span>
                  </div>
                  <h3>{item.title}</h3>
                  {item.redeemCode && <p className={styles.summary}>Code: <strong>{item.redeemCode}</strong></p>}
                  {item.summary && <p className={styles.summary}>{item.summary}</p>}
                  <div className={styles.actions}>
                    <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} disabled={busy} onClick={() => void setStatus(item.id, "PUBLISHED")}>
                      Approve &amp; Publish Live
                    </button>
                    <button type="button" className={styles.btn} disabled={busy} onClick={() => void setStatus(item.id, "HIDDEN")}>
                      Reject / Hide
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        )}

        <div className={styles.grid}>
          {otherItems.map((item) => (
            <article key={item.id} className={styles.card}>
              <div className={styles.badgeRow}>
                <span className={styles.badge}>{item.status}</span>
                <span className={styles.badge}>{item.type}</span>
                <span className={styles.badge}>{item.confidence}</span>
              </div>
              <h3>{item.title}</h3>
              {item.redeemCode && <p className={styles.summary}>Code: <strong>{item.redeemCode}</strong></p>}
              <p className={styles.summary}>
                {item.sourceLabel} · Worked: {item.votesWorked} · Expired: {item.votesExpired}
              </p>
              <div className={styles.actions}>
                <button type="button" className={styles.btn} disabled={busy} onClick={() => void setStatus(item.id, "PUBLISHED")}>Publish</button>
                <button type="button" className={styles.btn} disabled={busy} onClick={() => void setStatus(item.id, "EXPIRED")}>Mark Expired</button>
                <button type="button" className={styles.btn} disabled={busy} onClick={() => void setStatus(item.id, "HIDDEN")}>Hide</button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </AppShell>
  );
}
