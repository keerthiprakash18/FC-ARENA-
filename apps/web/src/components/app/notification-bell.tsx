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
  const registerBell = session?.registerBell;

  useEffect(() => {
    return registerBell?.();
  }, [registerBell]);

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
        className="theme-header-icon relative grid h-[34px] w-[34px] shrink-0 place-items-center rounded-xl border border-transparent transition duration-200 sm:h-11 sm:w-11"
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
          <span className="absolute -right-0.5 -top-0.5 grid min-h-[16px] min-w-[16px] place-items-center rounded-full bg-red-600 px-1 text-[9px] font-bold leading-none text-white shadow-sm ring-1 ring-white">
            {unreadCount > 99
              ? '99+'
              : unreadCount}
          </span>
        ) : null}
      </Link>
      {(session?.unreadMessages ?? 0) > 0 ? (
        <Link
          href="/messages"
          aria-label={`Direct Messages, ${session?.unreadMessages} unread`}
          title={`${session?.unreadMessages} unread messages`}
          className="theme-header-icon relative hidden h-11 w-11 shrink-0 place-items-center rounded-xl border border-transparent transition duration-200 sm:grid"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-[20px] w-[20px]" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
          <span className="absolute -right-0.5 -top-0.5 grid min-h-[16px] min-w-[16px] place-items-center rounded-full bg-sky-500 px-1 text-[9px] font-bold leading-none text-white shadow-sm ring-1 ring-white">
            {(session?.unreadMessages ?? 0) > 99 ? '99+' : session?.unreadMessages}
          </span>
        </Link>
      ) : null}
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
