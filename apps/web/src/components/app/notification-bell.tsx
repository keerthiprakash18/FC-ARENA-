'use client';

import Link from 'next/link';
import Image from 'next/image';
import { createPortal } from 'react-dom';
import { useEffect } from 'react';
import styles from './notification-toast.module.css';
import { useSessionNotifications } from './session-shell-provider';

function safeHref(href: string | null) {
  return href?.startsWith('/') && !href.startsWith('//') && !href.includes('\\') ? href : '/notifications';
}

export function NotificationBell() {
  const session = useSessionNotifications();
  const unreadCount = session?.unreadCount ?? 0;
  const notice = session?.toastNotice ?? null;

  useEffect(() => {
    // Trigger a lazy check only if the root provider has not fetched recently.
    session?.refreshNotifications(false);
  }, [session]);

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
      {notice && session ? createPortal(
        <div className={styles.toast} role="status" aria-live="polite" aria-atomic="true">
          <Image src="/icons/icon-192-v3.png" width={44} height={44} alt="" unoptimized />
          <Link href={safeHref(notice.href)} onClick={session.dismissToast}>
            <span className={styles.brand}>FC ARENA <span>New update</span></span>
            <strong>{notice.title}</strong><span className={styles.message}>{notice.message}</span>
          </Link>
          <button type="button" aria-label="Dismiss notification" onClick={session.dismissToast}>×</button>
        </div>,
        document.querySelector('.fc-app-shell') ?? document.body,
      ) : null}
    </>
  );
}
