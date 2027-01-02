"use client";
import { NativePhonePushSettings } from '@/components/notifications/phone-push';

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { AppShell } from "@/components/app/app-shell";
import { FcShowMoreBar } from "@/components/fc/fc-filter-bar";

import {
  FcEmptyState,
  FcErrorState,
  FcLoadingScreen,
  FcPageHeader,
  FcStatusBadge,
} from "@/components/fc/fc-ui";
import { FcIcon, type FcIconName } from "@/components/fc/fc-icons";

import {
  authenticatedRequest,
  type CurrentUser,
  getCurrentUser,
} from "@/lib/auth-client";

interface NotificationItem {
  id: string;
  type: string;
  title: string;
  message: string;
  href: string | null;
  entityType: string | null;
  entityId: string | null;
  eventAt: string;
  readAt: string | null;
  createdAt: string;
}

interface NotificationData {
  unreadCount: number;
  notifications: NotificationItem[];
}

type NotificationFilter = "inbox" | "results" | "pending-results" | "confirmed-results" | "actions" | "history";

const resultTypes = [
  "RESULT_SUBMITTED",
  "RESULT_REJECTED",
  "RESULT_CONFIRMED",
  "STATISTICS_UPDATED",
];
const actionTypes = [
  'TOURNAMENT_REGISTRATION_RECEIVED',
  "MATCH_REMINDER",
  "MATCH_READY",
  "RESULT_SUBMITTED",
  "RESULT_REJECTED",
  "DISPUTE_OPENED",
  "DISPUTE_RESOLVED",
  "LEAGUE_JOIN_REQUESTED",
  "FAIR_PLAY_UPDATED",
];

function notificationIconName(type: string): FcIconName {
  switch (type) {
    case "ANNOUNCEMENT_PUBLISHED":
      return "announcement";
    case "LEAGUE_JOIN_REQUESTED":
      return "team";
    case "LEAGUE_REQUEST_APPROVED":
    case "TOURNAMENT_APPLICATION_APPROVED":
    case "RESULT_CONFIRMED":
      return "check";
    case "LEAGUE_REQUEST_REJECTED":
    case "TOURNAMENT_APPLICATION_REJECTED":
    case "RESULT_REJECTED":
      return "alert";
    case "TOURNAMENT_CREATED":
    case "TOURNAMENT_COMPLETED":
      return "trophy";
    case "TOURNAMENT_REGISTRATION_OPENED":
      return "plus";
    case "FIXTURE_CREATED":
    case "FIXTURE_CHANGED":
      return "football";
    case "MATCH_REMINDER":
      return "calendar";
    case "MATCH_READY":
      return "sparkle";
    case "RESULT_SUBMITTED":
      return "result";
    case "DISPUTE_OPENED":
    case "DISPUTE_RESOLVED":
      return "war";
    case "STATISTICS_UPDATED":
      return "chart";
    case "ACHIEVEMENT_RECEIVED":
      return "award";
    case "FAIR_PLAY_UPDATED":
      return "shield";
    default:
      return "bell";
  }
}

function formatEventTime(value: string) {
  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return "";
  }

  const diff = Date.now() - date.getTime();

  const minute = 60 * 1000;

  const hour = 60 * minute;

  const day = 24 * hour;

  if (diff < 0) return date.toLocaleString();

  if (diff < minute) {
    return "Just now";
  }

  if (diff < hour) {
    return `${Math.floor(diff / minute)}m ago`;
  }

  if (diff < day) {
    return `${Math.floor(diff / hour)}h ago`;
  }

  if (diff < 7 * day) {
    return `${Math.floor(diff / day)}d ago`;
  }

  return date.toLocaleString();
}

function safeHref(href: string | null) {
  return href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') ? href : '/notifications';
}

function notifyBellChanged() {
  window.dispatchEvent(new Event("fc-arena:notifications-changed"));
}

export default function NotificationsPage() {
  const [user, setUser] = useState<CurrentUser | null>(null);

  const [data, setData] = useState<NotificationData>({
    unreadCount: 0,
    notifications: [],
  });

  const [filter, setFilter] = useState<NotificationFilter>("inbox");
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"ALL" | "RESULTS" | "MATCHES" | "LEAGUES" | "ADMIN">("ALL");
  const [limit, setLimit] = useState(20);
  const resultStatusView = filter === "pending-results" || filter === "confirmed-results";
  const resultView = filter === "results" || resultStatusView;

  const [loading, setLoading] = useState(true);

  const [refreshing, setRefreshing] = useState(false);

  const [busy, setBusy] = useState(false);

  const [error, setError] = useState("");

  const requestVersion = useRef(0);
  const mutationPending = useRef(false);
  const invalidateRequests = useCallback(() => {
    requestVersion.current++;
  }, []);

  const loadNotifications = useCallback(
    async (silent = false) => {
      if (
        mutationPending.current ||
        (silent && document.visibilityState === "hidden")
      )
        return;
      const version = ++requestVersion.current;
      try {
        if (silent) {
          setRefreshing(true);
        } else {
          setLoading(true);
        }

        const response = await authenticatedRequest<{
          success: true;
          data: NotificationData;
          error: null;
        }>(`/notifications?view=${filter}`);

        if (version !== requestVersion.current) return;
        // Keep tabs correct while the web and API releases roll out separately.
        setData({
          ...response.data,
          notifications: response.data.notifications.filter((notification) => {
            if (filter === "pending-results") return notification.type === "RESULT_SUBMITTED";
            if (filter === "confirmed-results") return notification.type === "RESULT_CONFIRMED";
            if (filter === "history") return Boolean(notification.readAt);
            if (notification.readAt) return false;
            if (filter === "results")
              return resultTypes.includes(notification.type);
            if (filter === "actions")
              return actionTypes.includes(notification.type);
            return true;
          }),
        });

        setError("");
      } catch (err) {
        if (version !== requestVersion.current) return;
        setError(
          err instanceof Error ? err.message : "Unable to load notifications.",
        );
      } finally {
        if (version === requestVersion.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [filter],
  );

  useEffect(() => {
    void (async () => {
      try {
        const current = await getCurrentUser();

        setUser(current);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Unable to load notifications.",
        );

        setLoading(false);
      }
    })();
  }, []);

  useEffect(() => {
    if (!user) {
      return;
    }

    void loadNotifications();
    let lastAutoRefreshAt = Date.now();
    const autoRefresh = () => {
      // Focus, visibility and network recovery may all fire on the same frame.
      // Manual post-mutation refreshes bypass this poll-only throttle.
      if (
        document.visibilityState !== "visible" ||
        navigator.onLine === false ||
        Date.now() - lastAutoRefreshAt < 15_000
      ) return;
      lastAutoRefreshAt = Date.now();
      void loadNotifications(true);
    };
    const timer = window.setInterval(autoRefresh, 60_000);
    window.addEventListener("focus", autoRefresh);
    window.addEventListener("online", autoRefresh);
    document.addEventListener("visibilitychange", autoRefresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", autoRefresh);
      window.removeEventListener("online", autoRefresh);
      document.removeEventListener("visibilitychange", autoRefresh);
      invalidateRequests();
    };
  }, [user, loadNotifications, invalidateRequests]);

  const query = search.trim().toLocaleLowerCase();
  const visibleNotifications = useMemo(() => {
    return data.notifications.filter((notification) => {
      if (typeFilter === "RESULTS" && !notification.type.startsWith("RESULT_") && notification.type !== "STATISTICS_UPDATED") return false;
      if (typeFilter === "MATCHES" && !notification.type.startsWith("MATCH_") && !notification.type.startsWith("DISPUTE_")) return false;
      if (typeFilter === "LEAGUES" && !notification.type.startsWith("LEAGUE_") && !notification.type.startsWith("TOURNAMENT_")) return false;
      if (typeFilter === "ADMIN" && !notification.type.includes("FAIR_PLAY") && !notification.type.includes("SAFETY") && !notification.type.includes("ADMIN")) return false;
      if (!query) return true;
      return [notification.title, notification.message].some((value) => value.toLocaleLowerCase().includes(query));
    });
  }, [data.notifications, typeFilter, query]);

  async function markAsRead(notificationId: string) {
    const currentNotification = data.notifications.find(
      (notification) => notification.id === notificationId,
    );

    if (
      mutationPending.current ||
      !currentNotification ||
      currentNotification.readAt
    ) {
      return;
    }

    mutationPending.current = true;
    requestVersion.current++;
    setBusy(true);
    try {
      await authenticatedRequest(`/notifications/${notificationId}/read`, {
        method: "POST",
      });

      setData((current) => ({
        unreadCount: Math.max(0, current.unreadCount - 1),

        notifications: resultStatusView
          ? current.notifications.map((notification) => notification.id === notificationId
            ? { ...notification, readAt: new Date().toISOString() }
            : notification)
          : current.notifications.filter((notification) => notification.id !== notificationId),
      }));

      notifyBellChanged();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to clear notification.",
      );
    } finally {
      requestVersion.current++;
      mutationPending.current = false;
      setBusy(false);
      setRefreshing(false);
    }
  }

  async function markAllAsRead() {
    if (mutationPending.current || data.unreadCount === 0) {
      return;
    }

    mutationPending.current = true;
    requestVersion.current++;
    setBusy(true);

    try {
      await authenticatedRequest("/notifications/read-all", {
        method: "POST",
      });

      setData((current) => ({
        unreadCount: 0,
        notifications: filter === "history" || resultStatusView
          ? current.notifications.map((notification) => ({ ...notification, readAt: notification.readAt ?? new Date().toISOString() }))
          : [],
      }));

      notifyBellChanged();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to mark all notifications as read.",
      );
    } finally {
      requestVersion.current++;
      mutationPending.current = false;
      setBusy(false);
      setRefreshing(false);
    }
  }

  if (loading || (!user && !error)) {
    return (
      <AppShell currentUser={user ?? undefined}>
        <FcLoadingScreen label="Loading Notifications..." embedded />
      </AppShell>
    );
  }

  const playerName =
    user?.player?.identity?.inGameName || user?.fullName || "Player";

  return (
    <AppShell currentUser={user ?? undefined} playerName={playerName}>
      <div className="fc-notification-page space-y-4">
        <FcPageHeader
          icon="bell"
          eyebrow="FC ARENA Activity"
          title="Notifications"
          subtitle="Results, reminders and league activity. Cleared notifications stay in History."
        />

        <NativePhonePushSettings />
        {error ? (
          <FcErrorState
            message={error}
            busy={refreshing}
            onRetry={() => {
              if (!user) window.location.reload();
              else void loadNotifications(true);
            }}
          />
        ) : null}

        <div className="space-y-2">
          <div
            className="flex gap-1 overflow-x-auto rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-surface)] p-1 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)] [scrollbar-width:none]"
            role="group"
            aria-label="Notification filters"
          >
            {(
              [
                ["inbox", `Inbox (${data.unreadCount})`],
                ["results", "Results"],
                ["actions", "Needs attention"],
                ["history", "History"],
              ] as const
            ).map(([value, label]) => {
              const active = value === "results" ? resultView : filter === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  disabled={busy}
                  onClick={() => setFilter(value === "results" ? "pending-results" : value)}
                  className={
                    active
                      ? "min-h-9 flex-1 shrink-0 whitespace-nowrap rounded-xl border border-[var(--theme-primary)] bg-[var(--theme-primary)] px-2 text-[11px] font-extrabold text-[var(--theme-on-primary)] shadow-sm disabled:opacity-50"
                      : "min-h-9 flex-1 shrink-0 whitespace-nowrap rounded-xl border border-transparent bg-transparent px-2 text-[11px] font-semibold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-elevated)] hover:text-[var(--theme-text)] disabled:opacity-50"
                  }
                >
                  {label}
                </button>
              );
            })}
          </div>

          {resultView ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Result status filters">
              {([
                ["pending-results", "Pending results"],
                ["confirmed-results", "Confirmed results"],
                ["results", "All updates"],
              ] as const).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  disabled={busy}
                  onClick={() => setFilter(value)}
                  className={`${filter === value ? "border-[var(--theme-primary)] bg-[var(--theme-primary)] text-[var(--theme-on-primary)]" : "border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text-secondary)] hover:bg-[var(--theme-elevated)]"} min-h-10 rounded-xl border px-3.5 text-xs font-bold disabled:opacity-50`}
                >
                  {label}
                </button>
              ))}
            </div>
          ) : null}

          <div className="flex items-center gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Search loaded notifications</span>
              <input
                type="search"
                aria-label="Search loaded notifications"
                value={search}
                onChange={(event) => { setSearch(event.target.value); setLimit(20); }}
                placeholder="Search notifications…"
                className="theme-input min-h-11 min-w-0 w-full rounded-xl border px-3.5 text-sm font-normal"
              />
            </label>
            <button
              type="button"
              disabled={refreshing || busy}
              onClick={() => void loadNotifications(true)}
              className="theme-secondary-button min-h-11 shrink-0 rounded-xl border px-3.5 text-xs font-bold disabled:opacity-50"
            >
              {refreshing ? "…" : "Refresh"}
            </button>
          </div>

          {data.unreadCount > 0 ? (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={busy}
                onClick={() => void markAllAsRead()}
                className="theme-primary-button min-h-9 w-auto whitespace-nowrap rounded-full px-3.5 text-xs font-extrabold transition disabled:opacity-50"
              >
                {busy ? "Marking…" : "Mark all as read"}
              </button>
            </div>
          ) : null}

          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter notifications by category">
            {([
              ["ALL", "All"],
              ["RESULTS", "Results & stats"],
              ["MATCHES", "Matches & disputes"],
              ["LEAGUES", "Leagues & cups"],
              ["ADMIN", "Fair play & safety"],
            ] as const).map(([value, label]) => {
              const active = typeFilter === value;
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => { setTypeFilter(value); setLimit(20); }}
                  className={
                    active
                      ? "min-h-9 rounded-full border border-[var(--theme-primary)] bg-[var(--theme-primary)] px-3 text-xs font-bold text-[var(--theme-on-primary)]"
                      : "min-h-9 rounded-full border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3 text-xs font-semibold text-[var(--theme-text-secondary)] transition hover:bg-[var(--theme-elevated)] hover:text-[var(--theme-text)]"
                  }
                >
                  {label}
                </button>
              );
            })}
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setSearch("");
                  setLimit(20);
                }}
                className="theme-secondary-button min-h-9 rounded-full border px-3 text-xs font-semibold"
              >
                Clear search
              </button>
            ) : null}
            {query || typeFilter !== "ALL" ? (
              <p role="status" className="theme-secondary-text ml-1 text-xs">{visibleNotifications.length} of {data.notifications.length} shown</p>
            ) : null}
          </div>
          {query && data.unreadCount > 0 ? <p className="theme-secondary-text text-xs">Mark all as read applies to your entire inbox, not only the search results.</p> : null}
        </div>

        <p className="theme-muted text-sm" role="status">
          {filter === "pending-results"
            ? "Results still waiting for verification. Opening or clearing a notification does not verify its result."
            : filter === "confirmed-results"
              ? "Verified results, including notifications you have already opened or cleared."
              : filter === "results"
            ? "Uploaded, confirmed and rejected results, plus standings updates."
            : filter === "history"
              ? "Previously opened or cleared notifications. Your match results remain available."
              : "Open a notification or clear it to move it to History."}
        </p>
        <section
          className="space-y-3"
          aria-label={`${filter} notifications`}
          aria-busy={refreshing}
        >
          {visibleNotifications.slice(0, limit).map((notification) => {
            const unread = !notification.readAt;

            const content = (
              <article
                data-unread={unread}
                className={`fc-notification-item theme-panel rounded-2xl border p-4 sm:p-5 ${unread ? "border-l-[3px] border-l-[#38BDF8]" : ""}`}
              >
                <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-3 sm:flex sm:gap-4">
                  <span aria-hidden="true" className="theme-soft-accent grid h-11 w-11 shrink-0 place-items-center rounded-xl border text-[var(--theme-primary)]">
                    <FcIcon name={notificationIconName(notification.type)} size={19} />
                  </span>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="theme-text fc-display text-[15px] font-semibold [overflow-wrap:anywhere] sm:text-base">
                        {notification.href ? (
                          <Link
                            href={safeHref(notification.href)}
                            onClick={() => {
                              if (unread) void markAsRead(notification.id);
                            }}
                            className="hover:underline focus-visible:underline"
                          >
                            {notification.title}
                          </Link>
                        ) : (
                          notification.title
                        )}
                      </h2>

                      {unread ? (
                        <span className="theme-tone-primary inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold">
                          New
                        </span>
                      ) : null}
                      {resultStatusView ? (
                        <FcStatusBadge
                          label={filter === "pending-results" ? "Pending verification" : "Confirmed"}
                          tone={filter === "pending-results" ? "cyan" : "emerald"}
                        />
                      ) : null}
                    </div>

                    <p className="theme-secondary-text mt-1.5 text-sm leading-6 [overflow-wrap:anywhere]">
                      {notification.message}
                    </p>

                    <div className="theme-muted mt-3 flex flex-wrap items-center gap-2 text-xs">
                      <span>{formatEventTime(notification.eventAt)}</span>

                      <span>•</span>
                      <span>
                        {notification.type.startsWith("RESULT_") ||
                        notification.type === "STATISTICS_UPDATED"
                          ? "Results"
                          : "Activity"}
                      </span>
                    </div>
                  </div>

                  {unread ? (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={resultStatusView ? `Mark ${notification.title} as read` : `Clear ${notification.title}`}
                      onClick={(event) => {
                        event.preventDefault();
                        event.stopPropagation();

                        void markAsRead(notification.id);
                      }}
                      className="theme-secondary-button col-start-2 min-h-11 shrink-0 justify-self-start rounded-[9px] border px-3 py-2 text-xs font-semibold disabled:opacity-50"
                    >
                      {resultStatusView ? "Mark read" : "Clear"}
                    </button>
                  ) : null}
                </div>
              </article>
            );

            return <div key={notification.id}>{content}</div>;
          })}

          {visibleNotifications.length === 0 && query ? (
            <FcEmptyState title="No matching notifications" description="Try another search or clear it to see the loaded notifications in this tab." />
          ) : visibleNotifications.length === 0 ? (
            <FcEmptyState
              title={
                filter === "pending-results"
                  ? "No results pending verification"
                  : filter === "confirmed-results"
                    ? "No confirmed results yet"
                    : filter === "history"
                  ? "No notification history"
                  : filter === "results"
                    ? "No new result updates"
                    : filter === "actions"
                      ? "Nothing needs attention"
                      : "All caught up"
              }
              description={
                filter === "pending-results"
                  ? "Results awaiting verification will appear here until they are reviewed."
                  : filter === "confirmed-results"
                    ? "Results will appear here after verification."
                    : filter === "history"
                  ? "Notifications you open or clear will appear here."
                  : "New activity will appear here. Cleared notifications are in History."
              }
            />
          ) : null}
          <FcShowMoreBar
            shownCount={Math.min(limit, visibleNotifications.length)}
            totalCount={visibleNotifications.length}
            step={20}
            noun="notifications"
            onShowMore={() => setLimit((prev) => prev + 20)}
            onShowAll={() => setLimit(visibleNotifications.length)}
          />
        </section>
      </div>
    </AppShell>
  );
}
