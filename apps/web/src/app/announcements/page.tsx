'use client';

import Image from 'next/image';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { type FormEvent, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { AwardTrophyArt } from '@/components/fc/award-trophy-art';
import { FcFilterBar } from '@/components/fc/fc-filter-bar';
import { FcEmptyState, FcLoadingScreen, FcPanel } from '@/components/fc/fc-ui';
import { SecondaryFeaturePage } from '@/components/fc/secondary-feature-page';
import styles from './announcements.module.css';

const WINNER_PATTERN = /\b(champion|champions|winner|winners|ballon|golden\s+boot|golden\s+glove|trophy|award|honours|podium|congratulations)\b/i;
function isWinnerAnnouncement(post: { title: string; body: string }) {
  return WINNER_PATTERN.test(post.title) || WINNER_PATTERN.test(post.body);
}

type Target = { scope: 'GLOBAL' | 'LEAGUE' | 'TOURNAMENT'; id: string; name: string };
type Announcement = {
  id: string; title: string; body: string; publishedAt: string;
  createdBy: { fullName: string }; league?: { id: string; name: string } | null;
  tournament?: { id: string; name: string } | null;
};
type AnnouncementData = { announcements: Announcement[]; publishTargets?: Target[]; canPublish: boolean };
const targetKey = (target: Target) => `${target.scope}:${target.id}`;

function AnnouncementsPageInner() {
  const params = useSearchParams();
  const leagueId = params.get('leagueId'), tournamentId = params.get('tournamentId'), announcementId = params.get('announcementId');
  const query = new URLSearchParams();
  if (leagueId) query.set('leagueId', leagueId);
  if (tournamentId) query.set('tournamentId', tournamentId);
  if (announcementId) query.set('announcementId', announcementId);
  const queryString = query.toString();
  const preset = tournamentId ? `TOURNAMENT:${tournamentId}` : leagueId ? `LEAGUE:${leagueId}` : '';
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [targets, setTargets] = useState<Target[]>([]);
  const [target, setTarget] = useState(preset);
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [open, setOpen] = useState(Boolean(preset));
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');
  const [kindFilter, setKindFilter] = useState<'ALL' | 'WINNERS' | 'GENERAL'>('ALL');
  const draftId = useRef<string | null>(null);
  const publishing = useRef(false);
  const requestEpoch = useRef(0);
  const summary = useRef<HTMLElement>(null);
  const selected = targets.find(item => targetKey(item) === target);

  const visibleAnnouncements = useMemo(() => {
    const q = search.trim().toLowerCase();
    return announcements.filter((post) => {
      const winner = isWinnerAnnouncement(post);
      if (kindFilter === 'WINNERS' && !winner) return false;
      if (kindFilter === 'GENERAL' && winner) return false;
      if (!q) return true;
      return [post.title, post.body, post.tournament?.name, post.league?.name, post.createdBy.fullName].some(
        (v) => v?.toLowerCase().includes(q),
      );
    });
  }, [announcements, search, kindFilter]);

  const load = useCallback(async (signal?: AbortSignal) => {
    const epoch = ++requestEpoch.current;
    try {
      const response = await authenticatedRequest<{ data: AnnouncementData }>(`/announcements${queryString ? `?${queryString}` : ''}`, { signal });
      if (signal?.aborted || epoch !== requestEpoch.current) return;
      // Older rollback readers do not filter query parameters. Never substitute
      // an unrelated public notice for a focused league/tournament/post link.
      setAnnouncements(response.data.announcements.filter(post => (!announcementId || post.id === announcementId)
        && (!tournamentId || post.tournament?.id === tournamentId) && (!leagueId || post.league?.id === leagueId)));
      setTargets(response.data.publishTargets ?? []); setError('');
    } catch (caught) {
      if (!signal?.aborted && epoch === requestEpoch.current) setError(caught instanceof Error ? caught.message : 'Unable to load announcements.');
    } finally {
      if (!signal?.aborted && epoch === requestEpoch.current) setLoading(false);
    }
  }, [queryString, announcementId, tournamentId, leagueId]);
  useEffect(() => { const controller = new AbortController(); setLoading(true); void load(controller.signal); return () => controller.abort(); }, [load]);
  useEffect(() => { setTarget(preset); setOpen(Boolean(preset)); }, [preset]);

  async function publish(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selected || publishing.current) return;
    publishing.current = true; setSubmitting(true); setError(''); setMessage('');
    try {
      draftId.current ??= crypto.randomUUID();
      const response = await authenticatedRequest<{ data: { notifiedCount: number } }>('/announcements', {
        method: 'POST', body: JSON.stringify({ requestId: draftId.current, title, body, scope: selected.scope,
          ...(selected.scope === 'LEAGUE' ? { leagueId: selected.id } : {}),
          ...(selected.scope === 'TOURNAMENT' ? { tournamentId: selected.id } : {}),
        }),
      });
      draftId.current = null; setTitle(''); setBody(''); setOpen(false);
      setMessage(`Announcement published. ${response.data.notifiedCount} inbox notifications queued. Phone alerts follow each member's notification settings.`);
      summary.current?.focus(); window.dispatchEvent(new Event('fc-arena:notifications-changed')); await load();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to confirm publication. Your draft is saved here; retry to check the same request.');
    } finally { publishing.current = false; setSubmitting(false); }
  }

  return (
    <SecondaryFeaturePage eyebrow="Community" title="Announcements" subtitle="Official updates from your league and tournament administrators.">
      {error ? <div className={styles.error} role="alert"><p>{error}</p><button type="button" onClick={() => void load()}>Retry loading</button></div> : null}
      {message ? <p className={styles.success} role="status">{message}</p> : null}
      {targets.length > 0 && !announcementId ? (
        <FcPanel className={styles.composer}>
          <details open={open} onToggle={event => setOpen(event.currentTarget.open)}>
            <summary ref={summary}><span>New announcement</span><span aria-hidden="true">＋</span></summary>
            <form onSubmit={publish}>
              <label htmlFor="announcement-audience">Audience</label>
              <select id="announcement-audience" required value={target} disabled={submitting} onChange={event => setTarget(event.target.value)}>
                <option value="">Choose a league or tournament</option>
                {targets.map(item => <option key={targetKey(item)} value={targetKey(item)}>{item.scope === 'GLOBAL' ? 'Community' : item.scope === 'LEAGUE' ? 'League' : 'Tournament'} · {item.name}</option>)}
              </select>
              {selected ? <p className={styles.audience}>{selected.scope === 'TOURNAMENT' ? 'Approved players and admins in this tournament.' : selected.scope === 'LEAGUE' ? 'All members and admins in this league.' : 'All active FC ARENA members.'}</p> : null}
              <label htmlFor="announcement-title">Title</label>
              <input id="announcement-title" required minLength={3} maxLength={180} value={title} disabled={submitting} onChange={event => setTitle(event.target.value)} placeholder="What should players know?" />
              <label htmlFor="announcement-body">Announcement</label>
              <textarea id="announcement-body" required minLength={10} maxLength={10000} rows={5} value={body} disabled={submitting} onChange={event => setBody(event.target.value)} placeholder="Share the details, timing and any action players need to take." />
              <div className={styles.publishRow}><p>Publishing adds an inbox notification. Phone alerts respect members’ settings.</p>
                <button type="submit" className="theme-primary-button" disabled={submitting || !selected}>{submitting ? 'Publishing…' : 'Publish & notify'}</button>
              </div>
            </form>
          </details>
        </FcPanel>
      ) : null}
      {queryString ? <Link className={styles.allLink} href="/announcements">← All announcements</Link> : null}
      {announcements.length > 0 && !announcementId ? (
        <FcFilterBar
          search={{
            value: search,
            onChange: setSearch,
            placeholder: 'Search announcements, winners or tournaments...',
            ariaLabel: 'Search announcements',
          }}
          chips={{
            ariaLabel: 'Filter announcements by type',
            value: kindFilter,
            onChange: (value) => setKindFilter(value as 'ALL' | 'WINNERS' | 'GENERAL'),
            items: [
              { value: 'ALL', label: 'All updates', count: announcements.length },
              { value: 'WINNERS', label: 'Winners & Honours', count: announcements.filter(isWinnerAnnouncement).length },
              { value: 'GENERAL', label: 'General notices', count: announcements.filter((a) => !isWinnerAnnouncement(a)).length },
            ],
          }}
          hasActiveFilters={Boolean(search.trim()) || kindFilter !== 'ALL'}
          onReset={() => { setSearch(''); setKindFilter('ALL'); }}
          resultSummary={`${visibleAnnouncements.length} of ${announcements.length} announcements`}
        />
      ) : null}
      <section className={styles.feed} aria-label="Official announcements">
        {loading ? <FcPanel className="p-5"><p className="theme-secondary-text text-sm">Loading announcements…</p></FcPanel> : visibleAnnouncements.length === 0 ? (
          <FcEmptyState title={announcementId ? 'Announcement unavailable' : announcements.length ? 'No matching announcements' : 'No announcements yet'} description={announcementId ? 'This update may no longer be available to your account.' : announcements.length ? 'Try another keyword or switch back to All updates.' : 'Updates from your league and tournament administrators will appear here.'} actionLabel="Open Notifications" actionHref="/notifications" />
        ) : visibleAnnouncements.map(announcement => {
          const winnerPost = isWinnerAnnouncement(announcement);
          return (
            <FcPanel key={announcement.id} className={`${styles.post}${winnerPost ? ` ${styles.winnerPost} fc-award-reveal` : ''}`}>
              <div className={styles.postHeader}>
                {winnerPost ? (
                  <AwardTrophyArt kind="champion" size={44} />
                ) : (
                  <Image src="/icons/icon-192-v3.png" width={40} height={40} alt="" unoptimized />
                )}
                <div>
                  <p>{announcement.tournament?.name ?? announcement.league?.name ?? 'FC ARENA community'}</p>
                  <time dateTime={announcement.publishedAt}>{new Date(announcement.publishedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time>
                </div>
                <span className={winnerPost ? styles.winnerBadge : styles.official}>
                  {winnerPost ? 'Winners Spotlight' : 'Official'}
                </span>
              </div>
              <h2>{announcement.title}</h2>
              <p className={styles.body}>{announcement.body}</p>
              <p className={styles.author}>Published by {announcement.createdBy.fullName}</p>
            </FcPanel>
          );
        })}
      </section>
    </SecondaryFeaturePage>
  );
}

export default function AnnouncementsPage() {
  return (
    <Suspense fallback={<FcLoadingScreen label="Loading announcements..." />}>
      <AnnouncementsPageInner />
    </Suspense>
  );
}
