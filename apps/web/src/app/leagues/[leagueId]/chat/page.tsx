'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { AppShell } from '@/components/app/app-shell';
import { LeagueNavigation } from '@/components/leagues/league-navigation';
import { FcPageHeader } from '@/components/fc/fc-ui';
import {
  authenticatedRequest,
  getCurrentUser,
  subscribeAuthenticatedEvents,
  type CurrentUser,
  type RealtimeConnectionState,
} from '@/lib/auth-client';

interface LeagueChatMessage {
  id: string;
  senderUserId: string;
  senderName: string;
  body: string;
  createdAt: string;
  reported: boolean;
  canDelete: boolean;
  canReport: boolean;
  pending?: boolean;
}

interface LeagueChatPayload {
  leagueId: string;
  leagueName: string;
  myUserId: string;
  isAdmin: boolean;
  messages: LeagueChatMessage[];
}

function formatTime(iso: string) {
  try {
    return new Date(iso).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return '';
  }
}

export default function LeagueGroupChatPage() {
  const params = useParams<{ leagueId: string }>();
  const leagueId = String(params.leagueId);
  const [user, setUser] = useState<CurrentUser | null>(null);
  const [data, setData] = useState<LeagueChatPayload | null>(null);
  const [realtimeState, setRealtimeState] = useState<RealtimeConnectionState>('connecting');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const [me, res] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<{ success: true; data: LeagueChatPayload }>(
          `/leagues/${encodeURIComponent(leagueId)}/chat`,
          { cache: 'no-store' },
        ),
      ]);
      setUser(me);
      setData(res.data);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load league group chat.');
    }
  }, [leagueId]);

  useEffect(() => {
    void load();
  }, [load]);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    const stop = subscribeAuthenticatedEvents(
      `/leagues/${encodeURIComponent(leagueId)}/chat/events`,
      (event) => {
        const payload = event.data as { type?: string } | null;
        if (payload?.type === 'league_chat_message' || payload?.type === 'league_chat_deleted') {
          void load();
        }
      },
      (state) => {
        setRealtimeState(state);
        if (state === 'connected') void load();
      },
    );
    return stop;
  }, [userId, leagueId, load]);

  useEffect(() => {
    if (!userId || realtimeState === 'connected') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void load();
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [userId, realtimeState, load]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [data?.messages.length]);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!body || busy) return;
    const tempId = `temp-${Date.now()}`;
    const optimistic: LeagueChatMessage = {
      id: tempId,
      senderUserId: data?.myUserId ?? user?.id ?? '',
      senderName: user?.player?.identity?.inGameName || user?.fullName || 'You',
      body,
      createdAt: new Date().toISOString(),
      reported: false,
      canDelete: false,
      canReport: false,
      pending: true,
    };
    setDraft('');
    setBusy(true);
    setError('');
    setNotice('');
    setData((prev) => (prev ? { ...prev, messages: [...prev.messages, optimistic] } : prev));
    try {
      const res = await authenticatedRequest<{ success: true; data: { message: LeagueChatMessage } }>(
        `/leagues/${encodeURIComponent(leagueId)}/chat`,
        {
          method: 'POST',
          body: JSON.stringify({ body }),
        },
      );
      setData((prev) => {
        if (!prev) return prev;
        const withoutTemp = prev.messages.filter((m) => m.id !== tempId && m.id !== res.data.message.id);
        return { ...prev, messages: [...withoutTemp, res.data.message] };
      });
    } catch (err) {
      setData((prev) => (prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== tempId) } : prev));
      setDraft(body);
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMsg(id: string) {
    if (busy || id.startsWith('temp-')) return;
    setBusy(true);
    setData((prev) => (prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== id) } : prev));
    try {
      await authenticatedRequest(`/leagues/${encodeURIComponent(leagueId)}/chat/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function reportMsg(id: string) {
    if (busy || id.startsWith('temp-')) return;
    setBusy(true);
    setNotice('');
    try {
      await authenticatedRequest(`/leagues/${encodeURIComponent(leagueId)}/chat/${encodeURIComponent(id)}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Flagged in league chat' }),
      });
      setNotice('Message reported for admin review.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not report message.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppShell currentUser={user || undefined}>
      <div className="space-y-4">
        <FcPageHeader
          eyebrow="League Chat"
          title={data?.leagueName || 'League Group Chat'}
          icon="announcement"
          subtitle="Private real-time chat for active league members and admins."
          action={<Link href="/messages" className="theme-secondary-button inline-flex min-h-10 items-center rounded-xl border px-3 text-xs font-bold">Direct Messages</Link>}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <LeagueNavigation leagueId={leagueId} canManageMembers={Boolean(data?.isAdmin)} />
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] ${
              realtimeState === 'connected'
                ? 'border-emerald-500/35 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text-secondary)]'
            }`}
          >
            {realtimeState === 'connected' ? '● LIVE' : '● SYNCING'}
          </span>
        </div>
        {notice ? <p className="rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-3 py-2 text-xs font-semibold text-emerald-700 dark:text-emerald-200" role="status">{notice}</p> : null}
        {error ? <p className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-700 dark:text-rose-200" role="alert">{error}</p> : null}

        <section className="theme-card overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]">
          <div ref={listRef} className="max-h-[420px] min-h-[220px] space-y-2.5 overflow-y-auto p-3.5 sm:p-4">
            {data && data.messages.length === 0 ? (
              <p className="theme-muted py-12 text-center text-xs">No messages yet. Say hi to your league!</p>
            ) : null}
            {(data?.messages ?? []).map((msg) => {
              const mine = msg.senderUserId === data?.myUserId;
              return (
                <article
                  key={msg.id}
                  className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}
                >
                  <div className="mb-1 flex items-center gap-2 px-1 text-[10px] font-bold">
                    <span className={mine ? 'text-sky-700 dark:text-sky-300' : 'text-[var(--theme-text-secondary)]'}>{mine ? 'You' : msg.senderName}</span>
                    <span className="theme-muted">{msg.pending ? 'Sending…' : formatTime(msg.createdAt)}</span>
                  </div>
                  <div
                    className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[70%] ${
                      mine
                        ? 'border-sky-500/40 bg-sky-600 text-white dark:border-sky-400/40 dark:bg-sky-500/20 dark:text-[#e0f2fe]'
                        : 'border-[var(--theme-border)] bg-[var(--theme-background)] text-[var(--theme-text)]'
                    } ${msg.pending ? 'opacity-75' : ''}`}
                  >
                    {msg.body}
                  </div>
                  <div className="mt-1 flex items-center gap-3 px-1 text-[11px]">
                    {msg.canDelete ? (
                      <button type="button" onClick={() => void deleteMsg(msg.id)} className="theme-muted min-h-8 px-1 font-semibold hover:text-rose-500">Delete</button>
                    ) : null}
                    {msg.canReport && !msg.reported ? (
                      <button type="button" onClick={() => void reportMsg(msg.id)} className="theme-muted min-h-8 px-1 font-semibold hover:text-[var(--theme-primary)]">Report</button>
                    ) : msg.reported ? (
                      <span className="text-[var(--theme-primary)]">Reported</span>
                    ) : null}
                  </div>
                </article>
              );
            })}
          </div>
          <form onSubmit={onSubmit} className="flex items-center gap-2 border-t border-[var(--theme-border)] bg-[var(--theme-background)] p-3">
            <input
              type="text"
              maxLength={400}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="Message your league…"
              aria-label="Message your league"
              className="theme-input min-h-11 min-w-0 flex-1 rounded-xl border px-3 text-sm"
            />
            <button
              type="submit"
              disabled={busy || !draft.trim()}
              className="theme-primary-button min-h-11 shrink-0 rounded-xl px-4 text-xs font-black disabled:opacity-50"
            >
              Send
            </button>
          </form>
        </section>
      </div>
    </AppShell>
  );
}
