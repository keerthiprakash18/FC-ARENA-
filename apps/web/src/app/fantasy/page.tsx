'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, useState } from 'react';
import { FcCrest, FcEmptyState, FcErrorState, FcLoadingScreen, FcPageHeader, FcPanel, FcSectionHeading, FcStatusBadge } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { cadenceLabel, fantasyDate, fantasyPoints, fantasyRead, type FantasyContestCard, type FantasyManagerProfile } from '@/components/fantasy/fantasy-api';
import { useFantasy } from '@/components/fantasy/fantasy-boundary';
import { FantasyHelp } from '@/components/fantasy/fantasy-help';
import { FantasyBoard } from '@/components/fantasy/fantasy-points';
import { useFantasyTab } from '@/components/fantasy/use-fantasy-tab';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import styles from '@/components/fantasy/fantasy.module.css';

const tabs = ['contests', 'leaderboard', 'history', 'help'] as const;
function FantasyHomeContent() {
  const { config, user, replayGuide } = useFantasy();
  const tournamentId = useSearchParams().get('tournamentId');
  const [data, setData] = useState<{ contests: FantasyContestCard[]; profile: FantasyManagerProfile } | null>(null);
  const [boardContestId, setBoardContestId] = useState<string | null>(null);
  const tab = useFantasyTab(tabs, 'contests');
  const load = useRecoverableLoad(async signal => {
    const [contests, profile] = await Promise.all([
      fantasyRead<{ contests: FantasyContestCard[] }>('/contests', signal), fantasyRead<FantasyManagerProfile>('/me', signal),
    ]);
    if (!signal.aborted) setData({ ...contests, profile });
  }, 'fantasy-home');
  if (load.error) return <FcErrorState message={load.error} onRetry={load.retry} />;
  if (!data) return <FcLoadingScreen embedded label="Finding your fantasy contests…" />;
  const contests = tournamentId === null ? data.contests : data.contests.filter(contest => contest.tournamentId === tournamentId);
  const joined = contests.filter(contest => contest.joined);
  const selectable = (contest: FantasyContestCard) => contest.status === 'OPEN' && contest.currentRound?.status === 'OPEN' && new Date(contest.currentRound.deadlineAt).getTime() > Date.now();
  const featured = joined.find(selectable) ?? contests.find(selectable) ?? joined[0] ?? contests[0];
  const boardContests = contests.filter(contest => contest.status !== 'DRAFT');
  const activeBoardContest = boardContests.find(c => c.id === boardContestId) ?? (featured && featured.status !== 'DRAFT' ? featured : boardContests[0]) ?? null;
  const roundStatusLabel = (status?: string) =>
    status === 'OPEN' ? 'Open for picks'
      : status === 'LOCKED' ? 'Live · Scoring'
        : status === 'FINALIZED' ? 'Completed'
          : status === 'DRAFT' ? 'Draft'
            : status ?? '';
  return <div className={styles.stack}>
    <FcPageHeader eyebrow="FC ARENA · A new way to compete" title="Arena Fantasy" subtitle="Build your squad. Back your players. Rule the Arena."
      action={<div className={styles.actions}><button type="button" className={styles.secondary} onClick={replayGuide}><FcIcon name="help" size={18} />How to play</button>
        {!!(config.manageableTournaments?.length || config.manageableContests?.length) && <Link href="/fantasy/admin" className={styles.textButton}><FcIcon name="settings" size={18} />Admin centre</Link>}</div>} />
    <nav className={styles.tabs} aria-label="Fantasy views">{tabs.map(value => <a key={value} href={`#${value}`} aria-current={tab === value ? 'page' : undefined}>{value === 'contests' ? 'Contests' : value === 'leaderboard' ? 'Leaderboard' : value === 'history' ? 'My manager profile' : 'Rules & help'}</a>)}</nav>
    {load.refreshError && <p role="status" className={styles.notice}>{load.refreshError}</p>}
    {tab === 'contests' && <>
      {tournamentId !== null && <div className={`${styles.notice} ${styles.row}`}><span>{contests[0]?.tournamentName ?? 'Tournament filter active'}</span><Link href="/fantasy" className={styles.textButton}>View all contests</Link></div>}
      <section className={styles.hero} aria-label="Your next fantasy action"><div>
        <p className={styles.kicker}>{featured?.joined ? 'Your next move' : 'The manager’s seat is yours'}</p>
        <h2>{featured?.joined ? 'Your squad. Your next round.' : 'You know the players. Now back them.'}</h2>
        <p>{featured ? `${featured.tournamentName} · ${featured.currentRound?.name ?? 'Round details coming soon'}${featured.currentRound ? ` (${roundStatusLabel(featured.currentRound.status)})` : ''}. ${featured.currentRound ? `Selections close ${fantasyDate(featured.currentRound.deadlineAt)}.` : 'Follow the official contest for the opening deadline.'}` : 'Join a free tournament contest, make your picks and earn points from their verified performances.'}</p>
        <div className={styles.actions} style={{ marginTop: 22 }}>
          {featured ? <Link href={`/fantasy/${featured.id}`} className={styles.button}>{featured.joined ? 'Manage my team' : 'Create my team'}<FcIcon name="chevronRight" size={18} /></Link> : <button type="button" className={styles.button} onClick={replayGuide}>Learn how to play</button>}
          {activeBoardContest && <a href="#leaderboard" className={styles.secondary}><FcIcon name="leaderboard" size={18} />Leaderboard</a>}
        </div>
      </div><div className={styles.heroMark} aria-hidden="true"><FcIcon name="football" size={48} /></div></section>
      <section className={styles.stack}>
        <FcSectionHeading title="Pick your arena" eyebrow="Official tournament contests" action={<span className={styles.muted}>{joined.length} joined · Free to play</span>} />
        {contests.length === 0 ? <FcEmptyState title={tournamentId !== null ? 'No fantasy contest for this tournament yet' : 'The next contest starts here'} description={tournamentId !== null ? 'An authorised organiser can prepare a contest for this tournament. You can also explore other open contests.' : 'Official tournament contests will appear here when an organiser opens them. Until then, get familiar with squad selection and scoring.'} actionLabel={tournamentId !== null ? 'View all contests' : 'Explore tournaments'} actionHref={tournamentId !== null ? '/fantasy' : '/tournaments'} /> :
          <div className={styles.grid}>{contests.map(contest => <FcPanel className={`${styles.panel} ${styles.contest}`} key={contest.id}>
            <div className={styles.row}><span className={styles.kicker}>{contest.mode} · {contest.leagueName}</span><div className={styles.actions}><FcStatusBadge label={cadenceLabel(contest.transferCadence)} tone="slate" /><FcStatusBadge label={contest.status} tone={contest.status === 'OPEN' ? 'emerald' : 'slate'} /></div></div>
            <div className={styles.contestHead}><FcCrest name={contest.tournamentName} imageUrl={contest.tournamentLogoUrl} size="lg" /><div><h3>{contest.name}</h3><p className={styles.muted}>{contest.tournamentName}</p></div></div>
            <dl className={styles.metrics}><div className={styles.metric}><dt>Budget</dt><dd>{contest.budget}M</dd></div><div className={styles.metric}><dt>{contest.mode === 'SOLO' ? 'Players' : contest.mode === 'DUO' ? 'Partnerships' : 'Teams'}</dt><dd>{contest.currentRound?.squadSize ?? contest.squadSize}</dd></div><div className={styles.metric}><dt>Managers</dt><dd>{contest.managerCount}</dd></div></dl>
            <div className={`${styles.contestFooter} ${styles.row}`}><div className={styles.muted}>{['COMPLETED', 'CANCELLED'].includes(contest.status) ? 'Contest closed · history retained' : contest.status === 'PAUSED' ? 'Selections paused by the organiser' : contest.currentRound ? <><strong>{contest.currentRound.name}</strong> · {roundStatusLabel(contest.currentRound.status)}<br />{fantasyDate(contest.currentRound.deadlineAt)}</> : 'Opening round to be announced'}</div><div className={styles.actions}>{contest.status !== 'DRAFT' && <Link href={`/fantasy/${contest.id}#leaderboard`} className={styles.secondary}>Leaderboard</Link>}<Link href={`/fantasy/${contest.id}${contest.status === 'DRAFT' ? '#admin' : ''}`} className={contest.joined || selectable(contest) ? styles.button : styles.secondary}>{['COMPLETED', 'CANCELLED'].includes(contest.status) ? 'View history' : contest.status === 'DRAFT' ? 'Open Round 1' : contest.joined ? 'My team' : selectable(contest) ? 'Create my team' : 'View contest'}<FcIcon name="chevronRight" size={16} /></Link></div></div>
          </FcPanel>)}</div>}
      </section>
      {activeBoardContest && <section className={styles.stack} aria-label="Live fantasy leaderboard">
        <FcSectionHeading title="Live leaderboard" eyebrow={activeBoardContest.name} action={boardContests.length > 1 ? <label className={styles.field}><span className="sr-only">Choose contest leaderboard</span><select value={activeBoardContest.id} onChange={e => setBoardContestId(e.target.value)}>{boardContests.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label> : <Link href={`/fantasy/${activeBoardContest.id}#leaderboard`} className={styles.textButton}>Full view →</Link>} />
        <FantasyBoard key={`home-board-${activeBoardContest.id}`} contestId={activeBoardContest.id} rounds={activeBoardContest.currentRound ? [activeBoardContest.currentRound] : []} selectedRoundId={activeBoardContest.currentRound?.id ?? null} />
      </section>}
      <p className={styles.finePrint}>Virtual budgets. Real tournament performances. Points update automatically from live &amp; verified matches.</p>
    </>}
    {tab === 'leaderboard' && (activeBoardContest ? <section className={styles.stack}>
      <div className={styles.row}><FcSectionHeading title="Live leaderboard" eyebrow={activeBoardContest.tournamentName} />{boardContests.length > 1 && <label className={styles.field}><span className="sr-only">Choose contest leaderboard</span><select value={activeBoardContest.id} onChange={e => setBoardContestId(e.target.value)}>{boardContests.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}</div>
      <FantasyBoard key={`tab-board-${activeBoardContest.id}`} contestId={activeBoardContest.id} rounds={activeBoardContest.currentRound ? [activeBoardContest.currentRound] : []} selectedRoundId={activeBoardContest.currentRound?.id ?? null} />
    </section> : <FcEmptyState title="No active leaderboard yet" description="Once an organiser opens a fantasy contest, the live manager standings will appear here." actionLabel="View contests" actionHref="#contests" />)}
    {tab === 'history' && <>
      <FcPanel className={styles.panel}><p className={styles.kicker}>Fantasy manager</p><h2 className={styles.sectionTitle}>{user.player?.identity?.inGameName ?? user.fullName}</h2>
        <dl className={styles.metrics} style={{ marginTop: 20 }}><div className={styles.metric}><dt>Contests entered</dt><dd>{data.profile.entries.length}</dd></div><div className={styles.metric}><dt>Total points</dt><dd>{fantasyPoints(data.profile.entries.reduce((sum, entry) => sum + entry.points, 0))}</dd></div><div className={styles.metric}><dt>Transfer records</dt><dd>{data.profile.transfers.length}</dd></div></dl></FcPanel>
      {data.profile.entries.length === 0 ? <FcEmptyState title="Your manager story starts with a squad" description="Enter your first contest and save a complete squad. Your contest points and transfer history will be collected here." actionLabel="Find a contest" actionHref="/fantasy#contests" /> : <div className={styles.grid}>{data.profile.entries.map(entry => <FcPanel key={entry.entryId} className={styles.panel}><div className={styles.row}><h3 className={styles.sectionTitle}>{entry.name}</h3><strong>{fantasyPoints(entry.points)} pts</strong></div><p className={styles.sectionCopy}>{entry.contestName} · {entry.tournamentName}</p><div className={styles.row} style={{ marginTop: 14 }}><FcStatusBadge label={entry.status} /><Link href={`/fantasy/${entry.contestId}#points`} className={styles.textButton}>View points →</Link></div></FcPanel>)}</div>}
      {data.profile.transfers.length > 0 && <FcPanel className={styles.panel}><h2 className={styles.sectionTitle}>Transfer history</h2>{data.profile.transfers.map(transfer => <div key={transfer.id} className={styles.marketRow}><div><strong>{data.profile.entries.find(entry => entry.contestId === transfer.contestId)?.contestName ?? 'Fantasy contest'}</strong><p className={styles.muted}>{transfer.outgoingAssetIds.length} out · {transfer.incomingAssetIds.length} in · {fantasyDate(transfer.createdAt)}</p></div><strong>{transfer.penalty ? `−${fantasyPoints(transfer.penalty)} pts` : 'Free'}</strong></div>)}</FcPanel>}
    </>}
    {tab === 'help' && <FantasyHelp rules={config.rules} />}
  </div>;
}

export default function FantasyHomePage() {
  return <Suspense fallback={<FcLoadingScreen embedded label="Finding your fantasy contests…" />}><FantasyHomeContent /></Suspense>;
}
