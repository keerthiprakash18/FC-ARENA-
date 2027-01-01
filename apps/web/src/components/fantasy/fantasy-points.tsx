'use client';

import Link from 'next/link';
import { useEffect, useRef, useState } from 'react';
import { FcCrest, FcEmptyState, FcErrorState, FcLoadingScreen, FcPanel, FcStatusBadge } from '@/components/fc/fc-ui';
import { FcReveal } from '@/components/fc/fc-motion';
import { FcDialog } from '@/components/fc/fc-dialog';
import { ShareCard } from '@/components/fc/share-card';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { FantasyLeadingManagers } from './fantasy-manager-card';
import { fantasyDate, fantasyPoints, fantasyRead, type FantasyContestDetail, type FantasyEntrySquadPick, type FantasyEntrySquadView, type FantasyLeaderboard, type FantasyPosition, type FantasyRoundView } from './fantasy-api';
import styles from './fantasy.module.css';

const POSITIONS: readonly FantasyPosition[] = ['GK', 'DEF', 'MID', 'FWD'];

export function FantasyPoints({ detail, round, onRefresh }: { detail: FantasyContestDetail; round: FantasyRoundView | null; onRefresh?: () => Promise<unknown> }) {
  const squad = detail.myEntry?.squads.find(item => item.roundId === round?.id);
  const fixtures = detail.fixtures.filter(fixture => round?.fixtureIds.includes(fixture.id));
  const verifiedCount = fixtures.filter(f => f.status === 'COMPLETED').length;
  const liveCount = fixtures.filter(f => f.status === 'LIVE').length;
  const upcomingCount = fixtures.filter(f => !['COMPLETED', 'LIVE', 'CANCELLED'].includes(f.status)).length;
  const unassignedActive = detail.fixtures.filter(f => !f.assigned && f.published !== false && ['LIVE', 'COMPLETED'].includes(f.status));
  const unassignedRoundRange = unassignedActive.length
    ? (() => {
        const nums = [...new Set(unassignedActive.map(f => f.roundNumber).filter((n): n is number => typeof n === 'number'))].sort((a, b) => a - b);
        return nums.length > 1 ? `MD ${nums[0]}–${nums[nums.length - 1]}` : nums.length === 1 ? `MD ${nums[0]}` : 'upcoming';
      })()
    : '';
  const isLiveRound = round?.status === 'LOCKED' || liveCount > 0;
  const roundBadge = round?.status === 'OPEN'
    ? { label: 'Open for picks', tone: 'emerald' as const }
    : round?.status === 'LOCKED'
      ? { label: 'Live · Scoring', tone: 'amber' as const }
      : round?.status === 'FINALIZED'
        ? { label: 'Completed', tone: 'emerald' as const }
        : { label: round?.status ?? 'Awaiting round', tone: 'slate' as const };
  return <div className={styles.stack}>
    {detail.rules.autoCreateRounds === 'CONTINUOUS_WEEKLY' && <p role="status" className={styles.notice}>
      Continuous weekly scoring is active — published matches and verified results keep updating your points automatically until the tournament completes, while team changes open once every 7 days.
    </p>}
    {unassignedActive.length > 0 && detail.rules.autoCreateRounds !== 'CONTINUOUS_WEEKLY' && <p role="status" className={styles.notice}>
      {unassignedActive.length} live/completed match{unassignedActive.length === 1 ? '' : 'es'} ({unassignedRoundRange}) {unassignedActive.length === 1 ? 'is' : 'are'} not assigned to any Fantasy round yet. Points update automatically once the organiser adds {unassignedActive.length === 1 ? 'it' : 'them'} to the round.
    </p>}
    <FcReveal y={8}><FcPanel className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>{round?.name ?? 'Points & matches'}</p><h2 className={styles.sectionTitle}>Performance, verified.</h2></div><div className={styles.actions}>{isLiveRound && <span className={styles.liveBadge}><span className={styles.liveDot} aria-hidden="true" />Live</span>}<FcStatusBadge label={roundBadge.label} tone={roundBadge.tone} />{onRefresh && <button type="button" className={styles.textButton} onClick={() => void onRefresh()}>Refresh</button>}</div></div>
      <p className={styles.sectionCopy}>{fixtures.length > 0 ? `${verifiedCount} verified · ${liveCount} live · ${upcomingCount} upcoming. ` : ''}{detail.scoringNotice}</p>
      <dl className={styles.metrics} style={{ marginTop: 22 }}><div className={styles.metric}><dt>Round points</dt><dd>{squad ? fantasyPoints(squad.points) : '—'}</dd></div><div className={styles.metric}><dt>Tournament total</dt><dd>{detail.myEntry ? fantasyPoints(detail.myEntry.totalPoints) : '—'}</dd></div><div className={styles.metric}><dt>Transfer deduction</dt><dd>{squad?.transferPenalty ? `−${fantasyPoints(squad.transferPenalty)}` : '0'}</dd></div></dl>
      <p className={styles.finePrint}>Last calculated: {round?.lastScoredAt ? fantasyDate(round.lastScoredAt) : 'Awaiting verified results'}. {round?.status === 'FINALIZED' ? 'Round finalized.' : 'Standings may change after verified corrections.'}</p>
    </FcPanel></FcReveal>
    {!squad ? <FcEmptyState title="No saved squad for this round" description="Save your squad during an open selection window to earn points in that round." actionLabel="View my squad" actionHref="#squad" /> : <FcPanel className={styles.panel}><h2 className={styles.sectionTitle}>Your points breakdown</h2><p className={styles.sectionCopy}>Open a selection to see the verified fixture contributions. Captain multipliers apply after the base calculation.</p>
      {squad.breakdown.length === 0 && <p className={styles.notice} style={{ marginTop: 18 }}>Your squad is saved. Points appear automatically once fixtures are assigned and live or verified results arrive.</p>}
      {squad.breakdown.map(line => {
        const roleLabel = line.multiplier > 1
          ? line.assetId === squad.viceCaptainAssetId ? ` · Vice-captain ${line.multiplier}×` : ` · Captain ${line.multiplier}×`
          : '';
        return <details key={line.assetId} className={styles.details}><summary><span className={styles.row}><span>{line.name}{roleLabel}</span><strong>{fantasyPoints(line.points)} pts</strong></span></summary>
        <p>{fantasyPoints(line.basePoints)} base points × {line.multiplier} multiplier · {line.appearances} eligible {line.appearances === 1 ? 'appearance' : 'appearances'}.</p>
        {line.fixtures.map(fixture => <div key={fixture.fixtureId} className={styles.marketRow}><div><strong>{detail.fixtures.find(item => item.id === fixture.fixtureId)?.name ?? 'Official fixture'}</strong><p>{fixture.explanation}</p></div><strong>{fantasyPoints(fixture.points)} pts</strong></div>)}
        {line.fixtures.length === 0 && <p>No eligible verified appearances in this round.</p>}
      </details>;
      })}
    </FcPanel>}
    <FcPanel className={styles.panel}><div className={styles.row}><h2 className={styles.sectionTitle}>The round’s official fixtures</h2><Link className={styles.textButton} href={`/tournaments/${detail.contest.tournamentId}/fixtures`}>Tournament fixtures →</Link></div>
      {fixtures.length === 0 ? <p className={styles.sectionCopy}>No fixtures have been assigned to this round yet.</p> : fixtures.map(fixture => <div key={fixture.id} className={styles.marketRow}><div><strong>{fixture.name}</strong><p className={styles.muted}>{fixture.roundName} · {fantasyDate(fixture.scheduledAt)}</p></div><FcStatusBadge label={fixture.status} /></div>)}
    </FcPanel>
  </div>;
}

export function FantasyBoard({ contestId, rounds, selectedRoundId, fixtures = [] }: { contestId: string; rounds: FantasyRoundView[]; selectedRoundId: string | null; fixtures?: FantasyContestDetail['fixtures'] }) {
  const [scope, setScope] = useState('tournament');
  const [board, setBoard] = useState<FantasyLeaderboard | null>(null);
  const [inspectEntryId, setInspectEntryId] = useState<string | null>(null);
  const [inspectRoundId, setInspectRoundId] = useState<string | null>(null);
  const [inspectData, setInspectData] = useState<FantasyEntrySquadView | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState('');
  const [focusPickId, setFocusPickId] = useState<string | null>(null);
  const [inspectTotalsMode, setInspectTotalsMode] = useState(true);
  const [compareMe, setCompareMe] = useState<FantasyEntrySquadView | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [compareLoading, setCompareLoading] = useState(false);
  const roundId = scope === 'round' ? selectedRoundId : null;
  const load = useRecoverableLoad(async signal => {
    const result = await fantasyRead<FantasyLeaderboard>(`/contests/${contestId}/leaderboard${roundId ? `?roundId=${encodeURIComponent(roundId)}` : ''}`, signal);
    if (!signal.aborted) setBoard(result);
  }, `fantasy-board:${contestId}:${roundId ?? 'tournament'}`);
  const reloadRef = useRef(load.reload);
  useEffect(() => { reloadRef.current = load.reload; }, [load.reload]);
  useEffect(() => {
    const poll = () => {
      if (document.visibilityState === 'visible') void reloadRef.current();
    };
    const timer = setInterval(poll, 10_000);
    document.addEventListener('visibilitychange', poll);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', poll);
    };
  }, [contestId, roundId]);

  const inspectSeqRef = useRef(0);
  async function openTeam(entryId: string, preferredRoundId?: string | null, explicitRoundChange = false) {
    const seq = ++inspectSeqRef.current;
    setInspectEntryId(entryId);
    setInspectRoundId(preferredRoundId ?? null);
    if (!explicitRoundChange) { setInspectTotalsMode(scope === 'tournament'); setInspectData(null); }
    setInspectError('');
    setFocusPickId(null);
    setCompareOpen(false);
    setCompareMe(null);
    setInspectLoading(true);
    try {
      const qs = preferredRoundId ? `?roundId=${encodeURIComponent(preferredRoundId)}` : '';
      const result = await fantasyRead<FantasyEntrySquadView>(`/contests/${encodeURIComponent(contestId)}/entries/${encodeURIComponent(entryId)}/squad${qs}`);
      if (seq !== inspectSeqRef.current) return;
      setInspectData(result);
      setInspectRoundId(result.roundId);
    } catch (err) {
      if (seq !== inspectSeqRef.current) return;
      setInspectError(err instanceof Error ? err.message : 'Unable to load this manager’s team.');
    } finally {
      if (seq === inspectSeqRef.current) setInspectLoading(false);
    }
  }

  function renderInspectPick(pick: FantasyEntrySquadPick, captainId: string, viceId: string) {
    const isC = captainId === pick.assetId;
    const isVC = viceId === pick.assetId;
    const multiRound = (inspectData?.rounds.length ?? 0) > 1;
    const useTotal = inspectTotalsMode && multiRound && pick.totalPoints !== undefined;
    const shownPts = useTotal ? pick.totalPoints : pick.points;
    const subLabel = useTotal && pick.points !== undefined
      ? `${fantasyPoints(pick.points)} rd · ${pick.price}M`
      : multiRound && pick.totalPoints !== undefined
        ? `${fantasyPoints(pick.totalPoints)} total · ${pick.price}M`
        : `${pick.price}M`;
    return <div className={styles.pick} key={pick.assetId} data-captain={isC} data-vice={isVC} data-focused={focusPickId === pick.assetId}>
      <button type="button" className={`${styles.pickFace} ${styles.pickFaceBtn}`} onClick={() => setFocusPickId(prev => prev === pick.assetId ? null : pick.assetId)} aria-pressed={focusPickId === pick.assetId}>
        <span className={styles.pickRole}>{isC ? 'C · 2×' : isVC ? 'VC' : pick.position ?? 'Pick'}</span>
        <FcCrest name={pick.name} imageUrl={pick.imageUrl ?? pick.clubLogoUrl} />
        <span className={styles.pickName}>{pick.name}</span>
        <span className={shownPts !== undefined ? styles.pickPoints : styles.pickPrice}>{shownPts !== undefined ? `${fantasyPoints(shownPts)} pts` : `${pick.price}M`}</span>
        <span className={styles.pickPrice}>{subLabel}</span>
        {pick.clubName && <span className={styles.pickFixture}>{pick.clubName}</span>}
      </button>
    </div>;
  }

  const ready = board && board.roundId === roundId;
  const me = ready ? board.rows.find(row => row.isMe) : undefined;
  const leaderPoints = ready && board.rows.length ? board.rows[0].points : 0;
  async function toggleCompare() {
    if (!me || !inspectData) return;
    if (compareOpen) { setCompareOpen(false); return; }
    setCompareOpen(true);
    if (compareMe && compareMe.roundId === inspectData.roundId) return;
    setCompareLoading(true);
    try {
      const qs = inspectData.roundId ? `?roundId=${encodeURIComponent(inspectData.roundId)}` : '';
      const mine = await fantasyRead<FantasyEntrySquadView>(`/contests/${encodeURIComponent(contestId)}/entries/${encodeURIComponent(me.entryId)}/squad${qs}`);
      setCompareMe(mine);
    } catch {
      setCompareMe(null);
    } finally {
      setCompareLoading(false);
    }
  }
  return <FcPanel className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>The manager standings</p><h2 className={styles.sectionTitle}>{scope === 'tournament' ? 'Tournament leaderboard' : rounds.find(round => round.id === roundId)?.name ?? 'Round leaderboard'}</h2></div>
    <div className={styles.actions}>{rounds.some(r => r.status === 'OPEN' || r.status === 'LOCKED') && <span className={styles.liveBadge}><span className={styles.liveDot} aria-hidden="true" />Live</span>}<div className={styles.tabs} aria-label="Leaderboard scope"><button type="button" aria-pressed={scope === 'tournament'} onClick={() => setScope('tournament')}>Tournament</button><button type="button" disabled={!selectedRoundId} aria-pressed={scope === 'round'} onClick={() => setScope('round')}>This round</button></div><button type="button" className={styles.textButton} onClick={() => void load.reload()}>Refresh</button></div></div>
    <p className={styles.sectionCopy}>Live verified points, including transfer deductions. Joined squads appear immediately once saved; tied managers share rank.</p>
    {load.refreshError && <p role="status" className={styles.notice} style={{ marginTop: 12 }}>{load.refreshError} <button type="button" className={styles.textButton} onClick={() => void load.reload()}>Retry</button></p>}
    {load.error ? <FcErrorState message={load.error} onRetry={load.retry} /> : !ready ? <FcLoadingScreen embedded label="Updating the manager standings…" /> : board.rows.length === 0 ? <div style={{ marginTop: 20 }}><FcEmptyState title="The table is waiting for its managers" description={rounds.some(r => r.status === 'OPEN') ? 'Save your first squad in the open round to appear live on the table. Verified results then earn points.' : 'Eligible saved squads appear once joined. Verified performances then earn points.'} icon="leaderboard" /></div> : <>
      {me && <button type="button" className={styles.myRankStripBtn} onClick={() => void openTeam(me.entryId, roundId)}><div><span className={styles.kicker}>Your current standing · Tap to view player points</span><p><strong>#{me.rank}</strong> · {me.squadName}</p></div><div className={styles.myRankPoints}><strong>{fantasyPoints(me.points)} pts</strong><span>{me.rank === 1 ? 'Leading the table' : `${fantasyPoints(Math.max(0, leaderPoints - me.points))} pts behind #1`}</span></div></button>}
      <FantasyLeadingManagers rows={board.rows} onViewTeam={entryId => void openTeam(entryId, roundId)} />
      <div style={{ marginTop: 14 }}>
        <ShareCard
          label="Share Top 3 Story"
          filename="fc-arena-fantasy-top3"
          eyebrow={scope === 'round' ? `${rounds.find(round => round.id === roundId)?.name ?? 'Round'} Fantasy` : 'Arena Fantasy Top 3'}
          title={board.rows[0] ? `#1 ${board.rows[0].managerName}` : 'Fantasy Standings'}
          aspect="story"
          accent="emerald"
          shareUrl={`https://fcarena.in/fantasy/${contestId}`}
          lines={[
            `${scope === 'round' ? 'Round' : 'Overall'} leaderboard · ${board.rows.length} managers`,
            ...board.rows.slice(0, 5).map(r => `#${r.rank} ${r.managerName} (${r.squadName}) — ${fantasyPoints(r.points)} pts`),
            ...(me && me.rank > 5 ? [`You: #${me.rank} ${me.managerName} — ${fantasyPoints(me.points)} pts`] : []),
          ]}
        />
      </div>
      <div className={styles.tableScroll} role="region" aria-label="Fantasy standings table" tabIndex={0} style={{ marginTop: 20 }}><table className={styles.table}><caption className="sr-only">{scope === 'round' ? 'Round' : 'Tournament'} fantasy manager standings</caption><thead><tr><th scope="col">Rank</th><th scope="col">Manager / squad</th><th scope="col">Team</th><th scope="col">Deduction</th><th scope="col">Points</th></tr></thead><tbody>{board.rows.map((row, idx) => <tr key={row.entryId} data-me={row.isMe} className={styles.boardRow} style={{ animationDelay: `${Math.min(idx, 10) * 35}ms` }}><td className={styles.rank}><span className={styles.rankChip} data-rank={row.rank <= 3 ? row.rank : undefined}>{row.rank}</span></td><td><button type="button" className={styles.managerRowBtn} onClick={() => void openTeam(row.entryId, roundId)}><FcCrest name={row.managerName} imageUrl={row.managerImageUrl} size="sm" /><span className={styles.managerRowText}><strong>{row.managerName}{row.isMe ? ' · You' : ''}</strong><span className={styles.finePrint}>{row.squadName}</span></span></button></td><td><button type="button" className={styles.viewTeamBtn} onClick={() => void openTeam(row.entryId, roundId)} aria-label={`View ${row.managerName} team`}>View</button></td><td>{row.transferPenalty ? `−${fantasyPoints(row.transferPenalty)}` : '—'}</td><td><strong>{fantasyPoints(row.points)}</strong></td></tr>)}</tbody></table></div>
      <p className={styles.finePrint}>Top 200 managers · Updated {board.updatedAt ? fantasyDate(board.updatedAt) : 'when verified points are calculated'}.</p>
    </>}
    <FcDialog
      open={!!inspectEntryId}
      title={inspectData ? `${inspectData.managerName} — ${inspectData.squadName}` : 'Manager team'}
      description={inspectData ? `${inspectData.roundName} · Total ${fantasyPoints(inspectData.totalPoints)} pts` : 'Loading manager squad…'}
      confirmLabel="Close"
      hideCancel
      onConfirm={() => { setInspectEntryId(null); setInspectData(null); }}
      onCancel={() => { setInspectEntryId(null); setInspectData(null); }}
      className={styles.teamModal}
    >
      <div className={styles.stack} style={{ marginTop: 12, gap: 10 }}>
        {inspectLoading && <p className={styles.muted}>Loading team…</p>}
        {inspectError && <p role="alert" className={styles.notice} data-tone="error">{inspectError}</p>}
        {inspectData && <>
          {inspectData.rounds.length > 1 && (
            <div className={styles.row} style={{ alignItems: 'end' }}>
              <label className={styles.field} style={{ flex: '1 1 180px' }}>
                <span>Round</span>
                <select
                  value={inspectRoundId ?? inspectData.roundId}
                  onChange={event => {
                    setInspectTotalsMode(false);
                    if (inspectEntryId) void openTeam(inspectEntryId, event.target.value, true);
                  }}
                >
                  {inspectData.rounds.map(r => (
                    <option key={r.id} value={r.id}>{r.name} · {r.status.toLowerCase()}</option>
                  ))}
                </select>
              </label>
              <div className={styles.tabs} aria-label="Player points display mode">
                <button type="button" aria-pressed={inspectTotalsMode} onClick={() => setInspectTotalsMode(true)}>All rounds</button>
                <button type="button" aria-pressed={!inspectTotalsMode} onClick={() => setInspectTotalsMode(false)}>This round</button>
              </div>
            </div>
          )}
          {inspectData.hiddenUntilLock ? (
            <p className={styles.notice}>
              Selections stay private until {inspectData.roundName} locks at the deadline. Choose a locked round above if available.
            </p>
          ) : !inspectData.squad ? (
            <p className={styles.notice}>No saved squad for {inspectData.roundName}.</p>
          ) : (
            <>
              <dl className={styles.metrics}>
                <div className={styles.metric}><dt>Total pts</dt><dd>{fantasyPoints(inspectData.totalPoints)}</dd></div>
                <div className={styles.metric}><dt>Round pts</dt><dd>{fantasyPoints(inspectData.squad.points)}</dd></div>
                <div className={styles.metric}><dt>Value{inspectData.squad.transferPenalty ? ' / Pen' : ''}</dt><dd>{inspectData.squad.budgetUsed}M{inspectData.squad.transferPenalty ? ` · −${fantasyPoints(inspectData.squad.transferPenalty)}` : ''}</dd></div>
              </dl>
              {me && inspectData.entryId !== me.entryId && (
                <div className={styles.stack} style={{ gap: 8 }}>
                  <button type="button" className={styles.secondary} onClick={() => void toggleCompare()} disabled={compareLoading}>
                    {compareLoading ? 'Loading your squad…' : compareOpen ? 'Hide Head-to-Head' : 'Compare vs You (Head-to-Head)'}
                  </button>
                  {compareOpen && compareMe?.squad && (() => {
                    const oppIds = new Set(inspectData.squad!.picks.map(p => p.assetId));
                    const myIds = new Set(compareMe.squad!.picks.map(p => p.assetId));
                    const shared = inspectData.squad!.picks.filter(p => myIds.has(p.assetId));
                    const onlyThem = inspectData.squad!.picks.filter(p => !myIds.has(p.assetId));
                    const onlyMe = compareMe.squad!.picks.filter(p => !oppIds.has(p.assetId));
                    const isRoundView = !inspectTotalsMode && Boolean(compareMe.squad && inspectData.squad);
                    const gap = isRoundView ? (compareMe.squad!.points - inspectData.squad!.points) : (compareMe.totalPoints - inspectData.totalPoints);
                    return (
                      <div className={styles.notice} style={{ display: 'grid', gap: 8 }}>
                        <strong>Head-to-Head · You vs {inspectData.managerName}</strong>
                        <p className={styles.finePrint}>
                          {isRoundView ? 'Round gap' : 'Tournament gap'}: <strong>{gap >= 0 ? `+${fantasyPoints(gap)}` : `−${fantasyPoints(Math.abs(gap))}`} pts</strong> · Shared picks: <strong>{shared.length}</strong> · Differentials: <strong>{onlyMe.length} vs {onlyThem.length}</strong>
                        </p>
                        {onlyMe.length > 0 && <p className={styles.finePrint}><strong>Only yours:</strong> {onlyMe.map(p => p.name).join(', ')}</p>}
                        {onlyThem.length > 0 && <p className={styles.finePrint}><strong>Only theirs:</strong> {onlyThem.map(p => p.name).join(', ')}</p>}
                      </div>
                    );
                  })()}
                </div>
              )}
              <div className={styles.pitchHeading}>
                <span>{inspectData.formation ? 'FORMATION PITCH' : 'SQUAD PITCH'}</span>
                <span>C = 2× · VC = Cover</span>
              </div>
              {inspectData.formation ? (
                <div className={styles.pitch} data-formation="true" aria-label={`${inspectData.managerName} selections`}>
                  {POSITIONS.map(pos => {
                    const picksHere = inspectData.squad!.picks.filter(p => (p.position ?? 'MID') === pos);
                    if (!picksHere.length) return null;
                    return (
                      <div className={styles.formationRow} key={pos}>
                        <span className={styles.formationLabel}>{pos}</span>
                        <div className={styles.formationSlots}>
                          {picksHere.map(p => renderInspectPick(p, inspectData.squad!.captainAssetId, inspectData.squad!.viceCaptainAssetId))}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className={styles.pitch} data-compact={inspectData.selectionMode === 'PLAYERS' ? 'true' : undefined} aria-label={`${inspectData.managerName} selections`}>
                  {inspectData.squad.picks.map(p => renderInspectPick(p, inspectData.squad!.captainAssetId, inspectData.squad!.viceCaptainAssetId))}
                </div>
              )}
              <div className={styles.squadBreakdown}>
                <div className={styles.row}>
                  <strong>Player points breakdown</strong>
                  <span className={styles.muted}>
                    {inspectData.rounds.length > 1
                      ? `${fantasyPoints(inspectData.squad.points)} rd · ${fantasyPoints(inspectData.totalPoints)} total`
                      : `${fantasyPoints(inspectData.squad.points)} pts`}
                  </span>
                </div>
                {[...inspectData.squad.picks].sort((a, b) => {
                  const keyA = inspectTotalsMode && a.totalPoints !== undefined ? a.totalPoints : (a.points ?? 0);
                  const keyB = inspectTotalsMode && b.totalPoints !== undefined ? b.totalPoints : (b.points ?? 0);
                  return keyB - keyA || (b.points ?? 0) - (a.points ?? 0) || a.name.localeCompare(b.name);
                }).map(pick => {
                  const line = inspectData.squad!.breakdown.find(b => b.assetId === pick.assetId);
                  const isC = inspectData.squad!.captainAssetId === pick.assetId;
                  const isVC = inspectData.squad!.viceCaptainAssetId === pick.assetId;
                  const roundPts = line?.points ?? pick.points ?? 0;
                  const multiRound = inspectData.rounds.length > 1 && pick.totalPoints !== undefined;
                  const primaryPts = inspectTotalsMode && multiRound ? pick.totalPoints! : roundPts;
                  return (
                    <div key={pick.assetId} className={styles.breakdownRow} data-focused={focusPickId === pick.assetId}>
                      <div className={styles.breakdownIdentity}>
                        <FcCrest name={pick.name} imageUrl={pick.imageUrl ?? pick.clubLogoUrl} size="sm" />
                        <div className={styles.breakdownCopy}>
                          <strong>{pick.name}{isC ? ' · C 2×' : isVC ? ' · VC' : ''}</strong>
                          <p className={styles.finePrint}>
                            {line?.fixtures.length
                              ? line.fixtures.map(fx => `${fixtures.find(item => item.id === fx.fixtureId)?.name ?? 'Match'}: ${fx.explanation}`).join(' | ')
                              : `${fantasyPoints(roundPts)} pts this round · ${pick.totalPoints !== undefined ? `${fantasyPoints(pick.totalPoints)} pts tournament total` : 'No live or completed appearance yet'}`}
                          </p>
                        </div>
                      </div>
                      <div className={styles.breakdownPts}>
                        <strong>{fantasyPoints(primaryPts)} pts</strong>
                        {multiRound ? (
                          <span className={styles.finePrint}>
                            {inspectTotalsMode ? `${fantasyPoints(roundPts)} ${inspectData.roundName}` : `${fantasyPoints(pick.totalPoints!)} total`}
                          </span>
                        ) : line && line.multiplier > 1 ? (
                          <span className={styles.finePrint}>{fantasyPoints(line.basePoints)} × {line.multiplier}</span>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          )}
        </>}
      </div>
    </FcDialog>
  </FcPanel>;
}
