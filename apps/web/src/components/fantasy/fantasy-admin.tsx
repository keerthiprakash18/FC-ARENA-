'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcEmptyState, FcPanel, FcStatusBadge } from '@/components/fc/fc-ui';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { fantasyDate, fantasyRead, fantasyWrite, type FantasyContestDetail, type FantasyRoundView } from './fantasy-api';
import styles from './fantasy.module.css';

interface AuditEvent { id: string; action: string; actorName: string; createdAt: string; metadata: Record<string, unknown> }
interface AdminAction { title: string; path: string; action: string; description: string }
function localDateTime(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function RoundForm({ detail, round, onChanged, onClose }: { detail: FantasyContestDetail; round?: FantasyRoundView; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const [name, setName] = useState(round?.name ?? '');
  const [deadline, setDeadline] = useState(round ? localDateTime(round.deadlineAt) : '');
  const [size, setSize] = useState(round?.squadSize ?? detail.contest.squadSize);
  const [fixtures, setFixtures] = useState<string[]>(round?.fixtureIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const available = detail.fixtures.filter(fixture => !fixture.assigned || round?.fixtureIds.includes(fixture.id));
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      const body = { name: name.trim(), deadlineAt: new Date(deadline).toISOString(), fixtureIds: fixtures, squadSize: size };
      await fantasyWrite(`/contests/${detail.contest.id}/rounds${round ? `/${round.id}` : ''}`, body, round ? 'PATCH' : 'POST');
      await onChanged(); onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save this round.'); }
    finally { setBusy(false); }
  }
  return <FcPanel className={styles.panel}><div className={styles.row}><h2 className={styles.sectionTitle}>{round ? 'Edit draft round' : 'Prepare a fantasy round'}</h2><button type="button" disabled={busy} className={styles.textButton} onClick={onClose}>Close</button></div>
    <p className={styles.sectionCopy}>Choose official fixtures and a deadline before any eligible fixture begins. Draft details can be edited; opening a round freezes its schedule and selection rules.</p>
    <form onSubmit={event => void submit(event)} className={styles.stack} style={{ marginTop: 20, gap: 16 }}>
      <div className={styles.grid}><label className={styles.field}><span>Round name</span><input required minLength={3} maxLength={80} value={name} onChange={event => setName(event.target.value)} autoComplete="off" placeholder="e.g. Group Matchday 1" /></label>
        <label className={styles.field}><span>Selection deadline · local time</span><input required type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></label></div>
      <label className={styles.field}><span>Selections per squad</span><input required type="number" min={2} max={10} value={size} onChange={event => setSize(Number(event.target.value))} /><small className={styles.finePrint}>Use a feasible squad size as the knockout field narrows. Captain and vice-captain require two different entries.</small></label>
      <fieldset className={styles.stack} style={{ gap: 10 }}><legend className={styles.sectionTitle} style={{ marginBottom: 12 }}>Eligible official fixtures · {fixtures.length} selected</legend>
        {available.length === 0 && <p className={styles.notice}>No unassigned fixtures are available. Confirm the official tournament schedule before preparing a round.</p>}
        {available.map(fixture => <label key={fixture.id} className={styles.fixtureCheck}><input type="checkbox" checked={fixtures.includes(fixture.id)} onChange={event => setFixtures(event.target.checked ? [...fixtures, fixture.id] : fixtures.filter(id => id !== fixture.id))} /><span><strong>{fixture.name}</strong><small>{fixture.roundName} · {fantasyDate(fixture.scheduledAt)} · {fixture.status.replaceAll('_', ' ')}</small></span></label>)}
      </fieldset>
      {error && <p role="alert" className={styles.notice} data-tone="error">{error}</p>}
      <button type="submit" disabled={busy || !fixtures.length} className={styles.button} style={{ justifySelf: 'start' }}>{busy ? 'Saving round…' : 'Save draft round'}</button>
    </form>
  </FcPanel>;
}

export function FantasyAdminControls({ detail, onChanged }: { detail: FantasyContestDetail; onChanged: () => Promise<unknown> }) {
  const [edit, setEdit] = useState<FantasyRoundView | 'new' | null>(null);
  const [action, setAction] = useState<AdminAction | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  const auditLoad = useRecoverableLoad(async signal => {
    const result = await fantasyRead<{ events: AuditEvent[] }>(`/contests/${detail.contest.id}/audit`, signal);
    if (!signal.aborted) setAudit(result.events);
  }, `fantasy-audit:${detail.contest.id}:${revision}`);
  if (!detail.permissions.canManage) return null;
  function request(next: AdminAction) { setAction(next); setReason(''); setError(''); setSuccess(''); }
  async function refresh() { await onChanged(); setRevision(value => value + 1); }
  async function perform() {
    if (!action || busy) return;
    setBusy(true); setError('');
    try { await fantasyWrite(action.path, { action: action.action, reason: reason.trim() }); setSuccess(`${action.title} completed.`); setAction(null); await refresh(); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to apply this action.'); }
    finally { setBusy(false); }
  }
  const contestActions = detail.contest.status === 'DRAFT' ? ['OPEN', 'CANCEL'] : detail.contest.status === 'OPEN' ? ['PAUSE', 'COMPLETE', 'CANCEL'] : detail.contest.status === 'PAUSED' ? ['RESUME', 'COMPLETE', 'CANCEL'] : [];
  const actionTitles: Record<string, string> = { OPEN: 'Open contest', PAUSE: 'Pause contest', RESUME: 'Resume contest', COMPLETE: 'Complete contest', CANCEL: 'Cancel contest' };
  return <div className={styles.stack}>
    <FcPanel className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>Authorised organisers</p><h2 className={styles.sectionTitle}>Fantasy control room</h2></div><FcStatusBadge label={detail.contest.status} /></div>
      <p className={styles.sectionCopy}>Fantasy uses official tournament entries and verified results. Review the market and round feasibility before opening. Settings and scoring rules freeze when the contest opens.</p>
      <dl className={styles.statGrid}><div className={styles.stat}><dt>Budget</dt><dd>{detail.contest.budget}M</dd></div><div className={styles.stat}><dt>Default squad</dt><dd>{detail.contest.squadSize}</dd></div><div className={styles.stat}><dt>Free transfers / round</dt><dd>{detail.freeTransfers}</dd></div><div className={styles.stat}><dt>Extra transfer cost</dt><dd>{detail.transferPenalty} pts</dd></div><div className={styles.stat}><dt>Rules</dt><dd>{detail.rules.version}</dd></div><div className={styles.stat}><dt>Market entries</dt><dd>{detail.market.length}</dd></div></dl>
      <div className={styles.actions}>{contestActions.map(value => <button key={value} type="button" className={value === 'OPEN' || value === 'RESUME' ? styles.button : styles.secondary} onClick={() => request({ title: actionTitles[value], path: `/contests/${detail.contest.id}/actions`, action: value,
        description: value === 'OPEN' ? 'Publish this contest with its current budget, squad limits, market and scoring version. Confirm there is a feasible squad and a prepared round.' : value === 'COMPLETE' ? 'Finalize the contest after all rounds and corrections have been reviewed. The server will verify completion requirements.' : value === 'CANCEL' ? 'Cancel this fantasy contest. Official tournament results remain under their existing verification workflow.' : 'Apply this contest status change. Selections are only editable when both the contest and its round are open.' })}>{actionTitles[value]}</button>)}</div>
    </FcPanel>
    {success && <p role="status" className={styles.notice} data-tone="success">{success}</p>}
    <div className={styles.row}><h2 className={styles.sectionTitle}>Rounds & deadlines</h2>{!['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && <button type="button" className={styles.button} onClick={() => setEdit('new')}>Prepare round</button>}</div>
    {edit && <RoundForm key={edit === 'new' ? 'new' : `${edit.id}:${edit.revision}`} detail={detail} round={edit === 'new' ? undefined : edit} onChanged={refresh} onClose={() => setEdit(null)} />}
    {detail.rounds.length === 0 && !edit && <FcEmptyState title="Prepare the opening round" description="Assign official fixtures, choose a selection deadline and validate the squad size before opening the round." icon="calendar" />}
    {detail.rounds.map(round => {
      const activeContest = detail.contest.status === 'OPEN' || detail.contest.status === 'PAUSED';
      let actions: string[] = [];
      if (activeContest) {
        if (round.status === 'DRAFT' && detail.contest.status === 'OPEN') actions = ['OPEN'];
        else if (round.status === 'OPEN') actions = ['LOCK'];
        else if (round.status === 'LOCKED') actions = ['RECALCULATE', 'FINALIZE'];
        else if (round.status === 'FINALIZED') actions = ['RECALCULATE'];
      } else if (detail.contest.status === 'COMPLETED' && ['LOCKED', 'FINALIZED'].includes(round.status)) actions = ['RECALCULATE'];
      const beforeDeadline = new Date(round.deadlineAt).getTime() > now;
      const titles: Record<string, string> = { OPEN: 'Open selections', LOCK: 'Lock round', RECALCULATE: 'Recalculate points', FINALIZE: 'Finalize round' };
      return <FcPanel key={round.id} className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>Round {round.number}</p><h3 className={styles.sectionTitle}>{round.name}</h3></div><FcStatusBadge label={round.status} /></div>
        <p className={styles.sectionCopy}>Deadline {fantasyDate(round.deadlineAt)} · {round.squadSize} selections · {round.fixtureCount} fixtures</p>
        <p className={styles.finePrint}>{round.lastScoredAt ? `Calculated ${fantasyDate(round.lastScoredAt)}. ` : ''}{round.status === 'DRAFT' ? 'Schedule, deadline and size can be edited while this round is a draft.' : 'Deadline, eligible fixtures and market snapshots are frozen.'}</p>
        {round.status === 'OPEN' && beforeDeadline && activeContest && <p id={`lock-deadline-${round.id}`} className={styles.finePrint}>Lock becomes available after the published selection deadline.</p>}
        <div className={styles.actions} style={{ marginTop: 16 }}>{round.status === 'DRAFT' && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && <button type="button" className={styles.secondary} onClick={() => setEdit(round)}>Edit draft</button>}{actions.map(value => <button key={value} type="button" className={styles.secondary} disabled={value === 'LOCK' && beforeDeadline} aria-describedby={value === 'LOCK' && beforeDeadline ? `lock-deadline-${round.id}` : undefined} onClick={() => request({ title: titles[value], path: `/contests/${detail.contest.id}/rounds/${round.id}/actions`, action: value,
          description: value === 'FINALIZE' ? `Finalize ${round.name} after reviewing all eligible results and disputes, allowing the next round to open. Later official corrections can revise points; a reopened dispute requires another review.` : value === 'RECALCULATE' ? `Rebuild ${round.name} points from currently eligible verified official results. Duplicates are not added; corrections replace prior contributions.` : value === 'OPEN' ? `Open ${round.name} for squad selection. Its deadline, eligible fixtures, price snapshot and squad limit become fixed. The preceding round must be finalized.` : `Lock saved selections for ${round.name}. Further squad changes for this round will be blocked.` })}>{titles[value]}</button>)}</div>
      </FcPanel>;
    })}
    <FcPanel className={styles.panel}><div className={styles.row}><h2 className={styles.sectionTitle}>Contest audit trail</h2><button className={styles.textButton} type="button" onClick={() => void auditLoad.reload()}>Refresh</button></div>
      {auditLoad.error ? <p className={styles.notice} role="alert">{auditLoad.error}<button className={styles.textButton} type="button" onClick={auditLoad.retry}>Retry</button></p> : audit === null ? <p className={styles.sectionCopy} role="status">Loading audit events…</p> : audit.length === 0 ? <p className={styles.sectionCopy}>No recorded actions yet.</p> : audit.map(event => <details key={event.id} className={styles.details}><summary>{event.action.replaceAll('_', ' ')}</summary><p>{event.actorName} · {fantasyDate(event.createdAt)}</p>{Object.keys(event.metadata).length > 0 && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, marginTop: 12 }}>{JSON.stringify(event.metadata, null, 2)}</pre>}</details>)}
    </FcPanel>
    <FcDialog open={!!action} title={action?.title ?? 'Confirm action'} description={action?.description ?? ''} confirmLabel={action?.title} confirmDisabled={reason.trim().length < 8} busy={busy} onCancel={() => setAction(null)} onConfirm={() => void perform()} className={styles.guide} destructive={['CANCEL', 'COMPLETE', 'LOCK', 'FINALIZE'].includes(action?.action ?? '')}>
      <label className={styles.field} style={{ marginTop: 20 }}><span>Reason for the audit trail</span><textarea required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain why this action is being taken" /></label>
      {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 12 }}>{error}</p>}
    </FcDialog>
  </div>;
}
