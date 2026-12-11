'use client';

import Link from 'next/link';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import styles from './notification-toast.module.css';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  authenticatedRequest,
} from '@/lib/auth-client';

interface NotificationSummaryResponse {
  success: true;
  data: {
    unreadCount: number;
  };
  error: null;
}

interface IncomingNotification { id: string; title: string; message: string; href: string | null; createdAt: string; eventAt: string }
function safeHref(href: string | null) {
  return href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') ? href : '/notifications';
}

export function NotificationBell() {
  const [notice, setNotice] = useState<IncomingNotification | null>(null);
  const previousCount = useRef<number | null>(null);
  const seen = useRef(new Set<string>());
  const mountedAt = useRef(0);
  const active = useRef(true);
  const requestVersion = useRef(0);
  const [
    unreadCount,
    setUnreadCount,
  ] = useState(0);

  const loadUnreadCount =
    useCallback(
      async () => {
        if (document.visibilityState === "hidden") return;
        const version = ++requestVersion.current;
        try {
          const response =
            await authenticatedRequest<NotificationSummaryResponse>(
              '/notifications?summary=true',
            );

          if (!active.current || version !== requestVersion.current) return;
          const before = previousCount.current;
          previousCount.current = response.data.unreadCount;
          setUnreadCount(response.data.unreadCount);
          if (before !== null && response.data.unreadCount > before) {
            const inbox = await authenticatedRequest<{ data: { notifications: IncomingNotification[] } }>('/notifications?view=inbox');
            if (!active.current || version !== requestVersion.current) return;
            const incoming = inbox.data.notifications.find(item => !seen.current.has(item.id)
              && Date.parse(item.createdAt ?? item.eventAt) >= mountedAt.current);
            if (incoming) { seen.current.add(incoming.id); setNotice(incoming); }
          }
        } catch {
          // Notifications must never block or crash the main app shell.
        }
      },
      [],
    );

  useEffect(() => {
    active.current = true;
    mountedAt.current = Date.now();
    let lastCheckedAt = Date.now();
    void loadUnreadCount();

    const timer =
      window.setInterval(
        () => {
          lastCheckedAt = Date.now();
          void loadUnreadCount();
        },
        45_000,
      );

    const refresh = () => {
      const now = Date.now();
      if (now - lastCheckedAt < 10_000) return;
      lastCheckedAt = now;
      void loadUnreadCount();
    };

    const forceRefresh = () => {
      lastCheckedAt = Date.now();
      void loadUnreadCount();
    };

    window.addEventListener(
      'focus',
      refresh,
    );

    document.addEventListener('visibilitychange', refresh);

    window.addEventListener(
      'fc-arena:notifications-changed',
      forceRefresh,
    );

    return () => {
      active.current = false;
      window.clearInterval(
        timer,
      );

      window.removeEventListener(
        'focus',
        refresh,
      );

      document.removeEventListener('visibilitychange', refresh);

      window.removeEventListener(
        'fc-arena:notifications-changed',
        forceRefresh,
      );
    };
  }, [
    loadUnreadCount,
  ]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  return (
    <>
    <Link
      href="/notifications"
      aria-label={
        unreadCount > 0
          ? `Notifications, ${unreadCount} unread`
          : 'Notifications'
      }
      title={
        unreadCount > 0
          ? `${unreadCount} unread notifications`
          : 'Notifications'
      }
      className="theme-header-icon relative grid h-11 w-11 place-items-center rounded-xl border border-transparent transition duration-200"
    >
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="h-[21px] w-[21px]"
        aria-hidden="true"
      >
        <path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9" />
        <path d="M10 21h4" />
      </svg>

      {unreadCount > 0 ? (
        <span className="absolute -right-1 -top-1 grid min-h-[19px] min-w-[19px] place-items-center rounded-full bg-red-500 px-1 text-[10px] font-bold leading-none text-white shadow-sm ring-2 ring-white">
          {unreadCount > 99
            ? '99+'
            : unreadCount}
        </span>
      ) : null}
    </Link>
    {notice ? createPortal(
      <div className={styles.toast} role="status" aria-live="polite" aria-atomic="true">
        <Image src="/icons/icon-192-v3.png" width={44} height={44} alt="" unoptimized />
        <Link href={safeHref(notice.href)} onClick={() => setNotice(null)}>
          <span className={styles.brand}>FC ARENA <span>New update</span></span>
          <strong>{notice.title}</strong><span className={styles.message}>{notice.message}</span>
        </Link>
        <button type="button" aria-label="Dismiss notification" onClick={() => setNotice(null)}>×</button>
      </div>, document.querySelector('.fc-app-shell') ?? document.body,
    ) : null}
    </>
  );
}
