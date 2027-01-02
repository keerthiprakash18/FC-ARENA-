'use client';

import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import {
  FlairTag,
  PrestigeCrestRow,
  type CompactPrestige,
} from '@/components/experience/prestige-kit';
import styles from './match-room-chat.module.css';

interface ChatMessage {
  id: string;
  senderUserId: string;
  senderName: string;
  senderSide: 'HOME' | 'AWAY' | 'ADMIN';
  senderChatFlair?: string | null;
  senderPrestige?: CompactPrestige | null;
  body: string;
  createdAt: string;
  reported: boolean;
  canDelete: boolean;
  canReport: boolean;
}

interface ChatPayload {
  myUserId: string;
  mySide: 'HOME' | 'AWAY' | 'ADMIN';
  isAdmin: boolean;
  canSend: boolean;
  messages: ChatMessage[];
}

const QUICK_REPLIES = [
  'Online now',
  'Invite sent',
  'Need 15 min',
  'Lobby full',
  'Score sent',
  'GGWP!',
] as const;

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

export function MatchRoomChat({
  matchId,
  enabled,
  refreshKey = 0,
}: {
  matchId: string;
  enabled: boolean;
  refreshKey?: number;
}) {
  const [data, setData] = useState<ChatPayload | null>(null);
  const [open, setOpen] = useState(true);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const listRef = useRef<HTMLDivElement>(null);
  const isNearBottomRef = useRef(true);
  const hasScrolledInitiallyRef = useRef(false);

  const load = useCallback(async (signal?: AbortSignal) => {
    if (!enabled) return;
    try {
      const res = await authenticatedRequest<{ data: ChatPayload }>(
        `/matches/${encodeURIComponent(matchId)}/chat`,
        { cache: 'no-store', signal },
      );
      if (!signal?.aborted) {
        setData(res.data);
        setError('');
      }
    } catch (err) {
      if (!signal?.aborted) {
        setError(err instanceof Error ? err.message : 'Unable to load match chat.');
      }
    }
  }, [enabled, matchId]);

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void load(controller.signal);
    return () => {
      controller.abort();
    };
  }, [enabled, matchId, refreshKey, load]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    if (!hasScrolledInitiallyRef.current || isNearBottomRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
      if ((data?.messages.length ?? 0) > 0) hasScrolledInitiallyRef.current = true;
    }
  }, [data?.messages.length, open]);

  if (!enabled) return null;

  async function sendText(raw: string) {
    const body = raw.trim();
    if (!body || busy || !data?.canSend) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(`/matches/${encodeURIComponent(matchId)}/chat`, {
        method: 'POST',
        body: JSON.stringify({ body }),
      });
      setDraft('');
      isNearBottomRef.current = true;
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not send message.');
    } finally {
      setBusy(false);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void sendText(draft);
  }

  async function deleteMsg(messageId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await authenticatedRequest(
        `/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}`,
        { method: 'DELETE' },
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete message.');
    } finally {
      setBusy(false);
    }
  }

  async function reportMsg(messageId: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await authenticatedRequest(
        `/matches/${encodeURIComponent(matchId)}/chat/${encodeURIComponent(messageId)}/report`,
        { method: 'POST', body: JSON.stringify({ reason: 'Flagged by participant' }) },
      );
      setNotice('Message reported for admin review.');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not report message.');
    } finally {
      setBusy(false);
    }
  }

  const messages = data?.messages ?? [];

  return (
    <section className={styles.card} aria-label="Match room chat">
      <div className={styles.head}>
        <div className={styles.titleGroup}>
          <span className={styles.liveBadge}>
            <span className={styles.liveDot} aria-hidden="true" />
            Chat
          </span>
          <h2 className={styles.title}>
            Match Room ({messages.length})
          </h2>
        </div>
        <button
          type="button"
          className={styles.toggleBtn}
          aria-expanded={open}
          onClick={() => setOpen((v) => !v)}
        >
          {open ? 'Hide' : 'Open'}
        </button>
      </div>

      {open ? (
        <>
          <div
            ref={listRef}
            className={styles.list}
            role="log"
            aria-live="polite"
            onScroll={() => {
              const el = listRef.current;
              if (!el) return;
              isNearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
          >
            {messages.length === 0 ? (
              <p className={styles.empty}>
                Coordinate kickoff time &amp; invites right here — private to both teams &amp; admins.
              </p>
            ) : (
              messages.map((msg) => {
                const mine = msg.senderUserId === data?.myUserId;
                return (
                  <div
                    key={msg.id}
                    className={`${styles.msgRow} ${mine ? styles.msgMine : styles.msgOther}`}
                  >
                    <div className={`${styles.msgMeta} flex-wrap`}>
                      <span className={styles.sender}>{mine ? 'You' : msg.senderName}</span>
                      {msg.senderPrestige?.badges?.length ? (
                        <PrestigeCrestRow prestige={msg.senderPrestige} max={1} compact />
                      ) : null}
                      {msg.senderChatFlair ? (
                        <FlairTag chatFlair={msg.senderChatFlair} compact />
                      ) : null}
                      <span className={`${styles.sideTag} ${msg.senderSide === 'ADMIN' ? styles.sideAdmin : ''}`}>
                        {msg.senderSide}
                      </span>
                      <span>{formatTime(msg.createdAt)}</span>
                    </div>
                    <div className={`${styles.bubble} ${mine ? styles.bubbleMine : styles.bubbleOther}`}>
                      {msg.body}
                    </div>
                    {(msg.canDelete || msg.canReport) ? (
                      <div className={styles.msgActions}>
                        {msg.canDelete ? (
                          <button type="button" className={styles.microBtn} disabled={busy} onClick={() => void deleteMsg(msg.id)}>
                            Delete
                          </button>
                        ) : null}
                        {msg.canReport ? (
                          msg.reported ? (
                            <span className={styles.microBtn}>Reported</span>
                          ) : (
                            <button type="button" className={styles.microBtn} disabled={busy} onClick={() => void reportMsg(msg.id)}>
                              Report
                            </button>
                          )
                        ) : null}
                      </div>
                    ) : null}
                  </div>
                );
              })
            )}
          </div>

          {data?.canSend ? (
            <>
              <div className={styles.quickRow} aria-label="Quick messages">
                {QUICK_REPLIES.map((text) => (
                  <button
                    key={text}
                    type="button"
                    className={styles.quickChip}
                    disabled={busy}
                    onClick={() => void sendText(text)}
                  >
                    {text}
                  </button>
                ))}
              </div>
              <form onSubmit={onSubmit} className={styles.form}>
                <input
                  type="text"
                  maxLength={400}
                  value={draft}
                  disabled={busy}
                  aria-label="Message opponent"
                  placeholder="Message opponent..."
                  onChange={(event) => setDraft(event.target.value)}
                  className={styles.input}
                />
                <button type="submit" disabled={busy || !draft.trim()} className={styles.sendBtn}>
                  {busy ? '…' : 'Send'}
                </button>
              </form>
            </>
          ) : null}

          {error ? <p role="alert" className={styles.error}>{error}</p> : null}
          {notice ? <p role="status" className={styles.notice}>{notice}</p> : null}
        </>
      ) : null}
    </section>
  );
}
