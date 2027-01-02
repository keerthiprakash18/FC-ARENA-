'use client';

import { useCallback, useEffect, useRef, useState, Suspense, type FormEvent } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { AppShell } from '@/components/app/app-shell';
import { confirmAction } from '@/components/fc/confirmation-provider';
import { FcCrest, FcPageHeader } from '@/components/fc/fc-ui';
import {
  authenticatedRequest,
  getCurrentUser,
  subscribeAuthenticatedEvents,
  type CurrentUser,
  type RealtimeConnectionState,
} from '@/lib/auth-client';

interface ThreadSummary {
  peerUserId: string;
  peerName: string;
  playerCode: string | null;
  avatarUrl: string | null;
  lastBody: string;
  lastAt: string;
  lastFromMe: boolean;
  unreadCount: number;
}

interface PlayerOption {
  id: string;
  name: string;
  playerCode: string | null;
  avatarUrl: string | null;
}

interface DmMessage {
  id: string;
  senderUserId: string;
  senderName: string;
  body: string;
  createdAt: string;
  readAt: string | null;
  reported: boolean;
  canDelete: boolean;
  canReport: boolean;
  pending?: boolean;
}

interface ConversationPayload {
  myUserId: string;
  peer: PlayerOption;
  blocked: boolean;
  messages: DmMessage[];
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

function MessagesPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const activePeerId = searchParams.get('peer');

  const [user, setUser] = useState<CurrentUser | null>(null);
  const [threads, setThreads] = useState<ThreadSummary[]>([]);
  const [players, setPlayers] = useState<PlayerOption[]>([]);
  const [search, setSearch] = useState('');
  const [convo, setConvo] = useState<ConversationPayload | null>(null);
  const [realtimeState, setRealtimeState] = useState<RealtimeConnectionState>('connecting');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const activePeerIdRef = useRef<string | null>(activePeerId);
  const convoSeqRef = useRef(0);
  activePeerIdRef.current = activePeerId;

  const loadThreads = useCallback(async (signal?: AbortSignal) => {
    try {
      const [me, tRes] = await Promise.all([
        getCurrentUser(),
        authenticatedRequest<{ success: true; data: { threads: ThreadSummary[]; unreadCount: number } }>('/messages/threads', { cache: 'no-store', signal }),
      ]);
      if (signal?.aborted) return;
      setUser(me);
      setThreads(tRes.data.threads);
      setError('');
    } catch (err) {
      if (signal?.aborted) return;
      setError(err instanceof Error ? err.message : 'Unable to load messages.');
    }
  }, []);

  const loadPlayers = useCallback(async (query: string, signal?: AbortSignal) => {
    try {
      const pRes = await authenticatedRequest<{ success: true; data: { players: PlayerOption[] } }>(
        `/messages/players${query.trim() ? `?q=${encodeURIComponent(query.trim())}` : ''}`,
        { cache: 'no-store', signal },
      );
      if (signal?.aborted) return;
      setPlayers(pRes.data.players);
    } catch {
      // Keep existing player list on transient search errors.
    }
  }, []);

  const loadConvo = useCallback(async (peerId: string, signal?: AbortSignal) => {
    const seq = ++convoSeqRef.current;
    try {
      const res = await authenticatedRequest<{ success: true; data: ConversationPayload }>(
        `/messages/${encodeURIComponent(peerId)}`,
        { cache: 'no-store', signal },
      );
      if (signal?.aborted || seq !== convoSeqRef.current || activePeerIdRef.current !== peerId) return;
      setConvo(res.data);
      window.dispatchEvent(new Event('fc-arena:messages-changed'));
      setError('');
    } catch (err) {
      if (signal?.aborted || seq !== convoSeqRef.current || activePeerIdRef.current !== peerId) return;
      setError(err instanceof Error ? err.message : 'Unable to open conversation.');
    }
  }, []);

  const loadThreadsRef = useRef(loadThreads);
  loadThreadsRef.current = loadThreads;
  const loadConvoRef = useRef(loadConvo);
  loadConvoRef.current = loadConvo;

  useEffect(() => {
    const controller = new AbortController();
    void loadThreads(controller.signal);
    return () => controller.abort();
  }, [loadThreads]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void loadPlayers(search, controller.signal);
    }, search.trim() ? 220 : 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, loadPlayers]);

  const userId = user?.id ?? null;

  useEffect(() => {
    if (!userId) return;
    const stop = subscribeAuthenticatedEvents(
      '/messages/events',
      (event) => {
        const payload = event.data as {
          type?: string;
          data?: { peerUserId?: string; readAt?: string; messageId?: string };
        } | null;
        if (!payload?.type) return;
        const currentPeer = activePeerIdRef.current;
        const eventPeer = payload.data?.peerUserId;
        if (payload.type === 'dm_message') {
          if (currentPeer && eventPeer === currentPeer) {
            void loadConvoRef.current(currentPeer);
          }
          void loadThreadsRef.current();
          window.dispatchEvent(new Event('fc-arena:messages-changed'));
        } else if (payload.type === 'dm_deleted') {
          if (currentPeer && eventPeer === currentPeer) {
            void loadConvoRef.current(currentPeer);
          }
          void loadThreadsRef.current();
        } else if (payload.type === 'dm_read') {
          const readAt = payload.data?.readAt;
          if (currentPeer && eventPeer === currentPeer && typeof readAt === 'string') {
            setConvo((prev) =>
              prev && prev.peer.id === currentPeer
                ? {
                    ...prev,
                    messages: prev.messages.map((m) =>
                      m.senderUserId === prev.myUserId && !m.readAt ? { ...m, readAt } : m,
                    ),
                  }
                : prev,
            );
          }
        }
      },
      (state) => {
        setRealtimeState(state);
        if (state === 'connected') {
          void loadThreadsRef.current();
          if (activePeerIdRef.current) void loadConvoRef.current(activePeerIdRef.current);
        }
      },
    );
    return stop;
  }, [userId]);

  useEffect(() => {
    setDraft('');
    setError('');
    setNotice('');
    if (!activePeerId) {
      setConvo(null);
      return;
    }
    const controller = new AbortController();
    void loadConvo(activePeerId, controller.signal);
    return () => controller.abort();
  }, [activePeerId, loadConvo]);

  useEffect(() => {
    if (!activePeerId || realtimeState === 'connected') return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void loadConvo(activePeerId);
    }, 15_000);
    return () => window.clearInterval(timer);
  }, [activePeerId, realtimeState, loadConvo]);

  useEffect(() => {
    if (listRef.current) listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [convo?.messages.length]);

  async function onSend(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = draft.trim();
    if (!activePeerId || !body || busy) return;
    const tempId = `temp-${Date.now()}`;
    const optimistic: DmMessage = {
      id: tempId,
      senderUserId: convo?.myUserId ?? user?.id ?? '',
      senderName: user?.player?.identity?.inGameName || user?.fullName || 'You',
      body,
      createdAt: new Date().toISOString(),
      readAt: null,
      reported: false,
      canDelete: false,
      canReport: false,
      pending: true,
    };
    setDraft('');
    setBusy(true);
    setError('');
    setNotice('');
    setConvo((prev) => (prev ? { ...prev, messages: [...prev.messages, optimistic] } : prev));
    try {
      const res = await authenticatedRequest<{ success: true; data: { message: DmMessage } }>(
        `/messages/${encodeURIComponent(activePeerId)}`,
        {
          method: 'POST',
          body: JSON.stringify({ body }),
        },
      );
      setConvo((prev) => {
        if (!prev) return prev;
        const withoutTemp = prev.messages.filter((m) => m.id !== tempId && m.id !== res.data.message.id);
        return { ...prev, messages: [...withoutTemp, res.data.message] };
      });
      void loadThreads();
    } catch (err) {
      setConvo((prev) => (prev ? { ...prev, messages: prev.messages.filter((m) => m.id !== tempId) } : prev));
      setDraft(body);
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteMsg(messageId: string) {
    const peerId = activePeerId;
    if (!peerId || busy || messageId.startsWith('temp-')) return;
    const confirmed = await confirmAction({
      title: 'Delete this message?',
      description: 'This removes the message from your conversation.',
      confirmLabel: 'Delete',
      destructive: true,
    });
    if (!confirmed || activePeerIdRef.current !== peerId) return;
    setBusy(true);
    setConvo((prev) => (prev && prev.peer.id === peerId ? { ...prev, messages: prev.messages.filter((m) => m.id !== messageId) } : prev));
    try {
      await authenticatedRequest(`/messages/item/${encodeURIComponent(messageId)}`, { method: 'DELETE' });
      void loadThreads();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
      if (activePeerIdRef.current === peerId) await loadConvo(peerId);
    } finally {
      setBusy(false);
    }
  }

  async function reportMsg(messageId: string) {
    const peerId = activePeerId;
    if (busy || messageId.startsWith('temp-')) return;
    setBusy(true);
    setNotice('');
    try {
      await authenticatedRequest(`/messages/item/${encodeURIComponent(messageId)}/report`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Flagged in Direct Messages' }),
      });
      setNotice('Message reported for moderation review.');
      if (peerId && activePeerIdRef.current === peerId) await loadConvo(peerId);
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
          eyebrow="Inbox"
          title="Direct Messages"
          icon="announcement"
          subtitle="Private 1-on-1 conversations with league players."
          action={
            <div className="flex items-center gap-2">
              <span
                className={`rounded-full border px-2.5 py-0.5 text-[10px] font-black uppercase tracking-[0.12em] ${
                  realtimeState === 'connected'
                    ? 'border-[var(--theme-success)]/35 bg-[var(--theme-success-soft)] text-[var(--theme-success)]'
                    : 'border-[var(--theme-border)] bg-[var(--theme-surface)] text-[var(--theme-text-secondary)]'
                }`}
              >
                {realtimeState === 'connected' ? '● LIVE' : '● SYNCING'}
              </span>
              {activePeerId ? (
                <button type="button" onClick={() => router.push('/messages')} className="theme-secondary-button min-h-10 rounded-xl border px-3 text-xs font-bold">
                  All chats
                </button>
              ) : null}
            </div>
          }
        />
        {notice ? <p className="rounded-xl border border-[var(--theme-success)]/35 bg-[var(--theme-success-soft)] px-3 py-2 text-xs font-semibold text-[var(--theme-success)]" role="status">{notice}</p> : null}
        {error ? <p className="rounded-xl border border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] px-3 py-2 text-xs font-semibold text-[var(--theme-danger)]" role="alert">{error}</p> : null}

        {activePeerId && convo ? (
          <section className="theme-card overflow-hidden rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]">
            <div className="flex items-center justify-between gap-3 border-b border-[var(--theme-border)] px-4 py-3">
              <div className="flex min-w-0 items-center gap-3">
                <FcCrest name={convo.peer.name} imageUrl={convo.peer.avatarUrl} size="sm" />
                <div className="min-w-0">
                  <h2 className="theme-text truncate text-sm font-black">{convo.peer.name}</h2>
                  {convo.peer.playerCode ? <p className="theme-muted text-[11px]">{convo.peer.playerCode}</p> : null}
                </div>
              </div>
              {convo.blocked ? (
                <span className="rounded-full border border-[var(--theme-danger)]/35 bg-[var(--theme-danger-soft)] px-2.5 py-0.5 text-[10px] font-bold text-[var(--theme-danger)]">Blocked</span>
              ) : null}
            </div>
            <div ref={listRef} className="max-h-[400px] min-h-[220px] space-y-2.5 overflow-y-auto bg-[var(--theme-surface)] p-3.5 sm:p-4">
              {convo.messages.length === 0 ? (
                <p className="theme-muted py-12 text-center text-xs">No messages yet. Start the conversation!</p>
              ) : null}
              {convo.messages.map((msg) => {
                const mine = msg.senderUserId === convo.myUserId;
                return (
                  <article key={msg.id} className={`flex flex-col ${mine ? 'items-end' : 'items-start'}`}>
                    <div className="mb-1 flex items-center gap-1.5 px-1 text-[11px]">
                      <span className="theme-muted">{msg.pending ? 'Sending…' : formatTime(msg.createdAt)}</span>
                      {mine && !msg.pending ? (
                        msg.readAt ? (
                          <span className="font-bold text-[var(--theme-primary)]" aria-label="Seen" title="Seen">✓✓</span>
                        ) : (
                          <span className="theme-muted font-bold" aria-label="Sent" title="Sent">✓</span>
                        )
                      ) : null}
                    </div>
                    <div
                      className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl border px-3.5 py-2.5 text-sm leading-relaxed sm:max-w-[70%] ${
                        mine
                          ? 'border-[var(--theme-primary)]/40 bg-[var(--theme-primary)] text-[var(--theme-on-primary)]'
                          : 'border-[var(--theme-border)] bg-[var(--theme-background)] text-[var(--theme-text)]'
                      } ${msg.pending ? 'opacity-75' : ''}`}
                    >
                      {msg.body}
                    </div>
                    <div className="mt-1 flex items-center gap-2 px-1 text-xs">
                      {msg.canDelete ? <button type="button" disabled={busy} onClick={() => void deleteMsg(msg.id)} className="theme-muted inline-flex min-h-9 items-center rounded-lg px-2 font-semibold transition hover:bg-[var(--theme-danger-soft)] hover:text-[var(--theme-danger)] disabled:opacity-50">Delete</button> : null}
                      {msg.canReport && !msg.reported ? <button type="button" disabled={busy} onClick={() => void reportMsg(msg.id)} className="theme-muted inline-flex min-h-9 items-center rounded-lg px-2 font-semibold transition hover:bg-[var(--theme-primary-soft)] hover:text-[var(--theme-primary)] disabled:opacity-50">Report</button> : msg.reported ? <span className="inline-flex min-h-9 items-center px-2 font-semibold text-[var(--theme-primary)]">Reported</span> : null}
                    </div>
                  </article>
                );
              })}
            </div>
            <form onSubmit={onSend} className="flex items-center gap-2 border-t border-[var(--theme-border)] bg-[var(--theme-background)] p-3">
              <input
                type="text"
                disabled={convo.blocked}
                maxLength={400}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                placeholder={convo.blocked ? 'Messaging unavailable' : `Message ${convo.peer.name}…`}
                aria-label="Direct message input"
                className="theme-input min-h-11 min-w-0 flex-1 rounded-xl border px-3 text-sm disabled:opacity-50"
              />
              <button type="submit" disabled={busy || convo.blocked || !draft.trim()} className="theme-primary-button min-h-11 shrink-0 rounded-xl px-4 text-xs font-black disabled:opacity-50">
                Send
              </button>
            </form>
          </section>
        ) : (
          <div className="space-y-4">
            <section className="theme-card rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3.5 sm:p-4">
              <h2 className="theme-text mb-2 text-xs font-black uppercase tracking-[0.12em]">Recent Chats</h2>
              {threads.length === 0 ? (
                <p className="theme-muted py-4 text-xs">No direct messages yet. Pick a player below to message.</p>
              ) : (
                <div className="divide-y divide-[var(--theme-border)]">
                  {threads.map((t) => (
                    <button
                      key={t.peerUserId}
                      type="button"
                      onClick={() => router.push(`/messages?peer=${encodeURIComponent(t.peerUserId)}`)}
                      className={`flex w-full items-center justify-between gap-3 rounded-xl px-2 py-3 text-left transition hover:bg-[var(--theme-primary-soft)] ${
                        t.unreadCount > 0 ? 'border-l-2 border-l-[var(--theme-primary)] pl-3' : ''
                      }`}
                    >
                      <div className="flex min-w-0 flex-1 items-center gap-3">
                        <FcCrest name={t.peerName} imageUrl={t.avatarUrl} size="sm" />
                        <div className="min-w-0 flex-1">
                          <p className="theme-text truncate text-sm font-black">{t.peerName}</p>
                          <p className="theme-muted truncate text-xs">{t.lastFromMe ? 'You: ' : ''}{t.lastBody}</p>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span className="theme-muted text-[11px]">{formatTime(t.lastAt)}</span>
                        {t.unreadCount > 0 ? (
                          <span className="grid min-h-[20px] min-w-[20px] place-items-center rounded-full bg-[var(--theme-danger)] px-1.5 text-[11px] font-bold text-[var(--theme-on-primary)]">
                            {t.unreadCount > 99 ? '99+' : t.unreadCount}
                          </span>
                        ) : null}
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </section>

            <section className="theme-card rounded-2xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] p-3.5 sm:p-4">
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="theme-text text-xs font-black uppercase tracking-[0.12em]">Start a Message</h2>
              </div>
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search player name or code…"
                aria-label="Search players to message"
                className="theme-input mb-3 min-h-10 w-full rounded-xl border px-3 text-xs"
              />
              <div className="grid gap-2 sm:grid-cols-2">
                {players.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => router.push(`/messages?peer=${encodeURIComponent(p.id)}`)}
                    className="flex items-center justify-between gap-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-background)] px-3 py-2.5 text-left transition hover:border-[var(--theme-primary)]"
                  >
                    <div className="flex min-w-0 items-center gap-2.5">
                      <FcCrest name={p.name} imageUrl={p.avatarUrl} size="sm" />
                      <div className="min-w-0">
                        <p className="theme-text truncate text-xs font-black">{p.name}</p>
                        {p.playerCode ? <p className="theme-muted text-[11px]">{p.playerCode}</p> : null}
                      </div>
                    </div>
                    <span className="shrink-0 text-xs font-bold text-[var(--theme-primary)]">Chat →</span>
                  </button>
                ))}
              </div>
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function MessagesPage() {
  return (
    <Suspense fallback={<AppShell><p className="theme-muted p-6 text-sm" role="status">Loading messages…</p></AppShell>}>
      <MessagesPageInner />
    </Suspense>
  );
}
