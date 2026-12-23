'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { FcEmptyState, FcErrorState, FcLoadingScreen, FcPageHeader, FcPanel, FcStatusBadge } from '@/components/fc/fc-ui';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { fantasyDate, fantasyRead, type FantasyContestDetail } from '@/components/fantasy/fantasy-api';
import { FantasySquad } from '@/components/fantasy/fantasy-squad';
import { FantasyPoints, FantasyBoard } from '@/components/fantasy/fantasy-points';
import { FantasyHelp } from '@/components/fantasy/fantasy-help';
import { FantasyAdminControls } from '@/components/fantasy/fantasy-admin';
import { useFantasyTab } from '@/components/fantasy/use-fantasy-tab';
import styles from '@/components/fantasy/fantasy.module.css';

const tabs = ['squad', 'points', 'leaderboard', 'rounds', 'help', 'admin'] as const;
const labels = { squad: 'My squad & market', points: 'Points & matches', leaderboard: 'Leaderboards', rounds: 'Rounds', help: 'Rules & help', admin: 'Admin centre' };
export default function FantasyContestPage() {
  const { contestId } = useParams<{ contestId: string }>();
  const [detail, setDetail] = useState<FantasyContestDetail | null>(null);
  const [roundId, setRoundId] = useState<string | null>(null);
  const [savedRound, setSavedRound] = useState('');
  const tab = useFantasyTab(tabs, 'squad');
  useEffect(() => { setSavedRound(''); }, [tab]);
  const load = useRecoverableLoad(async signal => {
    const result = await fantasyRead<FantasyContestDetail>(`/contests/${encodeURIComponent(contestId)}`, signal);
    if (!signal.aborted) setDetail(result);
  }, `fantasy-contest:${contestId}`);
  const reloadRef = useRef(load.reload);
  useEffect(() => { reloadRef.current = load.reload; }, [load.reload]);
  const liveContest = detail?.contest.status === 'OPEN' || detail?.contest.status === 'PAUSED';
  useEffect(() => {
    if (!liveContest) return;
    const poll = () => {
      if (document.visibilityState === 'visible') void reloadRef.current();
    };
    const timer = setInterval(poll, 10_000);
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('focus', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener('focus', poll);
    };
  }, [contestId, liveContest]);
  if (load.error) return <FcErrorState message={load.error} onRetry={load.retry} />;
  if (!detail || detail.contest.id !== contestId) return <FcLoadingScreen embedded label="Opening the contest…" />;
  const scoredOrLockedRound = [...detail.rounds].reverse().find(item => ['LOCKED', 'FINALIZED'].includes(item.status) || item.lastScoredAt !== null) ?? null;
  const round = detail.rounds.find(item => item.id === roundId) ?? detail.rounds.find(item => item.id === detail.editableRoundId) ?? detail.contest.currentRound ?? detail.rounds.at(-1) ?? null;
  const statsRound = detail.rounds.find(item => item.id === roundId) ?? scoredOrLockedRound ?? round;
  const squad = detail.myEntry?.squads.find(item => item.roundId === round?.id);
  const closed = ['COMPLETED', 'CANCELLED'].includes(detail.contest.status);
  return <div className={styles.stack}>
    <Link href="/fantasy" className={styles.textButton} style={{ justifySelf: 'start' }}>← All fantasy contests</Link>
    <FcPageHeader eyebrow={`${detail.contest.mode} FANTASY · ${detail.contest.leagueName}`} title={detail.contest.name} subtitle={detail.contest.tournamentName}
      action={<div className={styles.actions}><FcStatusBadge label={detail.contest.status} tone={detail.contest.status === 'OPEN' ? 'emerald' : detail.contest.status === 'PAUSED' ? 'amber' : 'slate'} /><Link href={`/tournaments/${detail.contest.tournamentId}`} className={styles.secondary}>Official tournament →</Link></div>} />
    <div className={styles.row}><p className={styles.muted}>{detail.contest.managerCount} managers · {detail.contest.budget}M virtual budget · Free to play</p>
      {detail.rounds.length > 0 && ['squad', 'points', 'leaderboard'].includes(tab) && <label className={styles.field}><span className="sr-only">Fantasy round</span><select aria-label="Fantasy round" value={(tab === 'points' || tab === 'leaderboard' ? statsRound?.id : round?.id) ?? ''} onChange={event => { setRoundId(event.target.value); setSavedRound(''); }}>{detail.rounds.map(item => {
        const label = item.status === 'OPEN' ? 'open for picks' : item.status === 'LOCKED' ? 'live · scoring' : item.status === 'FINALIZED' ? 'completed' : 'draft';
        return <option key={item.id} value={item.id}>{item.name} · {label}</option>;
      })}</select></label>}
    </div>
    <nav className={styles.tabs} aria-label="Contest views">{tabs.filter(value => value !== 'admin' || detail.permissions.canManage).map(value => <a key={value} href={`#${value}`} aria-current={tab === value ? 'page' : undefined}>{labels[value]}</a>)}</nav>
    {load.refreshError && <p className={styles.notice} role="status">{load.refreshError} <button type="button" className={styles.textButton} onClick={() => void load.reload()}>Retry refresh</button></p>}
    {savedRound && <p className={styles.notice} data-tone="success" role="status">Squad saved for {savedRound}. Your selections can be edited until the round deadline.</p>}
    {detail.contest.status === 'PAUSED' && <p className={styles.notice}>This contest is paused. Squad changes are unavailable until the organiser resumes it.</p>}
    {closed && <p className={styles.notice}>{detail.contest.status === 'CANCELLED' ? 'This contest was cancelled.' : 'This contest is complete.'} Selections are closed. Saved squads, points and round history remain available.</p>}
    {tab === 'squad' && (round ? <FantasySquad key={`${round.id}:${squad?.revision ?? 0}`} detail={detail} round={round} onSaved={async () => { setSavedRound(round.name); return load.reload(); }} onRefresh={load.reload} /> : <FcEmptyState title={closed ? 'No published rounds' : 'The opening round is being prepared'} description={closed ? 'This contest closed before a round was published.' : 'The organiser will confirm eligible fixtures and the selection deadline. Once a round opens, you can build your squad here.'} icon="calendar" />)}
    {tab === 'points' && <FantasyPoints detail={detail} round={statsRound} onRefresh={load.reload} />}
    {tab === 'leaderboard' && <FantasyBoard contestId={contestId} rounds={detail.rounds} selectedRoundId={statsRound?.id ?? null} fixtures={detail.fixtures} />}
    {tab === 'help' && <FantasyHelp rules={detail.rules} />}
    {tab === 'rounds' && <div className={styles.stack}>
      <div><h2 className={styles.sectionTitle}>Every stage has its round.</h2><p className={styles.sectionCopy}>Rounds follow this tournament’s fixtures. Squad limits can change as the field narrows; always check before the next deadline.</p></div>
      {detail.rounds.length === 0 && <FcEmptyState title={closed ? 'No published rounds' : 'Rounds are on the way'} description={closed ? 'This contest closed before a round was published.' : 'The organiser will publish the first round with its eligible fixtures and deadline.'} icon="calendar" />}
      {detail.rounds.map(item => {
        const badge = item.status === 'OPEN'
          ? { label: 'Open for picks', tone: 'emerald' as const }
          : item.status === 'LOCKED'
            ? { label: 'Live · Scoring', tone: 'amber' as const }
            : item.status === 'FINALIZED'
              ? { label: 'Completed', tone: 'emerald' as const }
              : { label: 'Draft', tone: 'slate' as const };
        const targetHref = item.status === 'LOCKED' || item.status === 'FINALIZED' ? '#points' : '#squad';
        return <FcPanel className={styles.panel} key={item.id}><div className={styles.row}><div><p className={styles.kicker}>Round {item.number}</p><h3 className={styles.sectionTitle}>{item.name}</h3></div><FcStatusBadge label={badge.label} tone={badge.tone} /></div>
          <p className={styles.sectionCopy}>{item.squadSize} selections · {item.fixtureCount} eligible fixtures · Deadline {fantasyDate(item.deadlineAt)}</p>
          <details className={styles.details} style={{ marginTop: 16 }}><summary>View eligible fixtures</summary>{detail.fixtures.filter(fixture => item.fixtureIds.includes(fixture.id)).map(fixture => <p key={fixture.id}><strong>{fixture.name}</strong> · {fantasyDate(fixture.scheduledAt)} · {fixture.status.replaceAll('_', ' ')}</p>)}</details>
          <a href={targetHref} className={styles.textButton} onClick={() => setRoundId(item.id)}>{targetHref === '#points' ? 'View points & matches →' : 'View this round →'}</a>
        </FcPanel>;
      })}
    </div>}
    {tab === 'admin' && (detail.permissions.canManage ? <FantasyAdminControls detail={detail} onChanged={load.reload} /> : <FcEmptyState title="Admin access is required" description="Contest controls are available to authorised tournament organisers." actionLabel="View my squad" actionHref="#squad" icon="shield" />)}
  </div>;
}
