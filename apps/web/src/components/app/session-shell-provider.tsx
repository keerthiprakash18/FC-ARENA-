'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { authenticatedRequest, peekCurrentUser } from '@/lib/auth-client';

export interface IncomingNotification {
  id: string;
  title: string;
  message: string;
  href: string | null;
  createdAt: string;
  eventAt: string;
}

interface NotificationSummaryResponse {
  success: true;
  data: {
    unreadCount: number;
  };
  error: null;
}

interface SessionShellState {
  unreadCount: number;
  unreadMessages: number;
  toastNotice: IncomingNotification | null;
  dismissToast: () => void;
  refreshNotifications: (force?: boolean) => void;
  refreshMessages: () => void;
  registerBell: () => () => void;
}

const SessionShellContext = createContext<SessionShellState | null>(null);

export function SessionShellProvider({ children }: { children: ReactNode }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [unreadMessages, setUnreadMessages] = useState(0);
  const [toastNotice, setToastNotice] = useState<IncomingNotification | null>(null);
  const previousCount = useRef<number | null>(null);
  const seen = useRef(new Set<string>());
  const mountedAt = useRef(0);
  const active = useRef(true);
  const activeBellCount = useRef(0);
  const requestVersion = useRef(0);
  const lastCheckedAt = useRef(0);

  const loadUnreadCount = useCallback(async (force = false) => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (!force && activeBellCount.current === 0 && !peekCurrentUser()) return;
    const now = Date.now();
    if (!force && lastCheckedAt.current > 0 && now - lastCheckedAt.current < 15_000) return;
    lastCheckedAt.current = now;
    const version = ++requestVersion.current;
    try {
      const response = await authenticatedRequest<NotificationSummaryResponse>('/notifications?summary=true');
      if (!active.current || version !== requestVersion.current) return;
      const before = previousCount.current;
      previousCount.current = response.data.unreadCount;
      setUnreadCount(response.data.unreadCount);
      if (before !== null && response.data.unreadCount > before) {
        const inbox = await authenticatedRequest<{ data: { notifications: IncomingNotification[] } }>('/notifications?view=inbox');
        if (!active.current || version !== requestVersion.current) return;
        const incoming = inbox.data.notifications.find(
          (item) => !seen.current.has(item.id) && Date.parse(item.createdAt ?? item.eventAt) >= mountedAt.current - 30_000,
        );
        if (incoming) {
          seen.current.add(incoming.id);
          setToastNotice(incoming);
        }
      }
    } catch {
      // Notifications must never block or crash the app shell.
    }
  }, []);

  const messagesRequestVersion = useRef(0);
  const lastMessagesCheckedAt = useRef(0);
  const loadUnreadMessages = useCallback(async (force = false) => {
    if (typeof document === 'undefined' || document.visibilityState === 'hidden' || navigator.onLine === false) return;
    if (activeBellCount.current === 0 && !peekCurrentUser()) return;
    const now = Date.now();
    if (!force && now - lastMessagesCheckedAt.current < 15_000) return;
    lastMessagesCheckedAt.current = now;
    const version = ++messagesRequestVersion.current;
    try {
      const res = await authenticatedRequest<NotificationSummaryResponse>('/messages/unread-count');
      if (active.current && version === messagesRequestVersion.current) {
        setUnreadMessages(res.data.unreadCount);
      }
    } catch {
      // Unread DM badges must never block the app shell.
    }
  }, []);

  useEffect(() => {
    active.current = true;
    mountedAt.current = Date.now();
    const timer = window.setInterval(() => {
      if (activeBellCount.current > 0 || peekCurrentUser()) {
        void loadUnreadCount(true);
        void loadUnreadMessages(true);
      }
    }, 60_000);
    const onResume = () => {
      if (activeBellCount.current > 0 || peekCurrentUser()) {
        void loadUnreadCount(false);
        void loadUnreadMessages(false);
      }
    };
    const onChanged = () => {
      void loadUnreadCount(true);
    };
    const onMessagesChanged = () => {
      void loadUnreadMessages(true);
    };
    const onSignedOut = () => {
      requestVersion.current++;
      messagesRequestVersion.current++;
      lastCheckedAt.current = 0;
      lastMessagesCheckedAt.current = 0;
      previousCount.current = null;
      seen.current.clear();
      setUnreadCount(0);
      setUnreadMessages(0);
      setToastNotice(null);
    };
    window.addEventListener('focus', onResume);
    document.addEventListener('visibilitychange', onResume);
    window.addEventListener('fc-arena:notifications-changed', onChanged);
    window.addEventListener('fc-arena:messages-changed', onMessagesChanged);
    window.addEventListener('fc-arena:signed-out', onSignedOut);
    return () => {
      active.current = false;
      window.clearInterval(timer);
      window.removeEventListener('focus', onResume);
      document.removeEventListener('visibilitychange', onResume);
      window.removeEventListener('fc-arena:notifications-changed', onChanged);
      window.removeEventListener('fc-arena:messages-changed', onMessagesChanged);
      window.removeEventListener('fc-arena:signed-out', onSignedOut);
    };
  }, [loadUnreadCount, loadUnreadMessages]);

  useEffect(() => {
    if (!toastNotice) return;
    const timer = window.setTimeout(() => setToastNotice(null), 10_000);
    return () => window.clearTimeout(timer);
  }, [toastNotice]);

  const dismissToast = useCallback(() => setToastNotice(null), []);
  const refreshNotifications = useCallback((force = false) => {
    void loadUnreadCount(force);
  }, [loadUnreadCount]);
  const refreshMessages = useCallback(() => {
    void loadUnreadMessages();
  }, [loadUnreadMessages]);
  const registerBell = useCallback(() => {
    activeBellCount.current += 1;
    void loadUnreadCount(false);
    void loadUnreadMessages();
    return () => {
      activeBellCount.current = Math.max(0, activeBellCount.current - 1);
    };
  }, [loadUnreadCount, loadUnreadMessages]);

  const contextValue = useMemo(
    () => ({ unreadCount, unreadMessages, toastNotice, dismissToast, refreshNotifications, refreshMessages, registerBell }),
    [unreadCount, unreadMessages, toastNotice, dismissToast, refreshNotifications, refreshMessages, registerBell],
  );

  return (
    <SessionShellContext.Provider value={contextValue}>
      {children}
    </SessionShellContext.Provider>
  );
}

export function useSessionNotifications() {
  return useContext(SessionShellContext);
}
