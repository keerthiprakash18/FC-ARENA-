'use client';

import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcEmptyState, FcPanel, FcStatusBadge } from '@/components/fc/fc-ui';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import { FantasyDraftSettings } from './fantasy-settings';
import { cadenceLabel, fantasyDate, fantasyRead, fantasyWrite, roundModeLabel, type FantasyContestDetail, type FantasyPosition, type FantasyRoundMode, type FantasyRoundView, type FantasyWeeklyWindowMode } from './fantasy-api';
import styles from './fantasy.module.css';

interface AuditEvent { id: string; action: string; actorName: string; createdAt: string; metadata: Record<string, unknown> }
interface AdminAction { title: string; path: string; action: string; description: string; method?: 'DELETE'; confirmationName?: string; leaveContest?: boolean; expectedVersion?: string }
function localDateTime(value: string) {
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function RoundForm({ detail, round, onChanged, onClose }: { detail: FantasyContestDetail; round?: FantasyRoundView; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const [expectedVersion, setExpectedVersion] = useState(detail.management?.version);
  const [name, setName] = useState(round?.name ?? '');
  const [deadline, setDeadline] = useState(round ? localDateTime(round.deadlineAt) : '');
  const [size, setSize] = useState(round?.squadSize ?? detail.contest.squadSize);
  const [fixtures, setFixtures] = useState<string[]>(round?.fixtureIds ?? []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const available = detail.fixtures.filter(fixture => !fixture.assigned || round?.fixtureIds.includes(fixture.id));
  const allowEmpty = detail.rules.allowPreFixtureRounds === true;
  const selectableFixtures = available.filter(fixture => !['LIVE', 'COMPLETED', 'CANCELLED'].includes(fixture.status));
  const unpublishedCount = fixtures.filter(id => available.find(f => f.id === id)?.published === false).length;
  function autoFillNextRound() {
    if (!selectableFixtures.length) return;
    const minRound = Math.min(...selectableFixtures.map(f => f.roundNumber ?? 1));
    const batch = selectableFixtures.filter(f => (f.roundNumber ?? 1) === minRound);
    setFixtures(batch.map(f => f.id));
    if (!name.trim()) setName(batch[0]?.roundName || `Matchday ${detail.rounds.length + 1}`);
    const dated = batch.map(f => f.scheduledAt ? new Date(f.scheduledAt).getTime() : NaN).filter(Number.isFinite);
    const futureTimes = dated.filter(ts => ts > Date.now() + 20 * 60_000);
    const target = futureTimes.length ? new Date(Math.min(...futureTimes) - 15 * 60_000) : new Date(Date.now() + 24 * 60 * 60_000);
    if (!deadline) setDeadline(localDateTime(target.toISOString()));
  }
  function autoFillNextWeek() {
    if (!selectableFixtures.length) return;
    const roundNums = [...new Set(selectableFixtures.map(f => f.roundNumber ?? 1))].sort((a, b) => a - b);
    const weekNums = roundNums.slice(0, 7);
    const weekSet = new Set(weekNums);
    const batch = selectableFixtures.filter(f => weekSet.has(f.roundNumber ?? 1));
    setFixtures(batch.map(f => f.id));
    if (!name.trim()) {
      const label = weekNums.length > 1 ? `Week (MD ${weekNums[0]}–${weekNums[weekNums.length - 1]})` : (batch[0]?.roundName || `Week ${detail.rounds.length + 1}`);
      setName(label);
    }
    const dated = batch.map(f => f.scheduledAt ? new Date(f.scheduledAt).getTime() : NaN).filter(Number.isFinite);
    const futureTimes = dated.filter(ts => ts > Date.now() + 20 * 60_000);
    const target = futureTimes.length ? new Date(Math.min(...futureTimes) - 15 * 60_000) : new Date(Date.now() + 24 * 60 * 60_000);
    if (!deadline) setDeadline(localDateTime(target.toISOString()));
  }
  function selectAllUnplayed() {
    if (!selectableFixtures.length) return;
    setFixtures(selectableFixtures.map(f => f.id));
    if (!name.trim()) setName(`Week ${detail.rounds.length + 1}`);
    const dated = selectableFixtures.map(f => f.scheduledAt ? new Date(f.scheduledAt).getTime() : NaN).filter(Number.isFinite);
    const futureTimes = dated.filter(ts => ts > Date.now() + 20 * 60_000);
    const target = futureTimes.length ? new Date(Math.min(...futureTimes) - 15 * 60_000) : new Date(Date.now() + 24 * 60 * 60_000);
    if (!deadline) setDeadline(localDateTime(target.toISOString()));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      const body = { name: name.trim(), deadlineAt: new Date(deadline).toISOString(), fixtureIds: fixtures, squadSize: size, expectedVersion };
      await fantasyWrite(`/contests/${detail.contest.id}/rounds${round ? `/${round.id}` : ''}`, body, round ? 'PATCH' : 'POST');
      await onChanged(); onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save this round.'); }
    finally { setBusy(false); }
  }
  return <FcPanel className={styles.panel}><div className={styles.row}><h2 className={styles.sectionTitle}>{round ? 'Edit draft round' : 'Prepare a fantasy round'}</h2><div className={styles.actions}>{!round && selectableFixtures.length > 0 && <button type="button" className={styles.button} onClick={autoFillNextWeek}>Next 7 matchdays (1 week)</button>}{!round && selectableFixtures.length > 0 && <button type="button" className={styles.secondary} onClick={selectAllUnplayed}>All unplayed ({selectableFixtures.length})</button>}{!round && selectableFixtures.length > 0 && <button type="button" className={styles.secondary} onClick={autoFillNextRound}>1 matchday only</button>}<button type="button" disabled={busy} className={styles.textButton} onClick={onClose}>Close</button></div></div>
    <p className={styles.sectionCopy}>Choose official fixtures and a deadline before any eligible fixture begins. Draft details can be edited; opening a round freezes its schedule and selection rules.</p>
    <form onSubmit={event => void submit(event)} className={styles.stack} style={{ marginTop: 20, gap: 16 }}>
      <fieldset disabled={busy} className={styles.stack} style={{ gap: 16 }}>
      <div className={styles.grid}><label className={styles.field}><span>Round name</span><input required minLength={3} maxLength={80} value={name} onChange={event => setName(event.target.value)} autoComplete="off" placeholder="e.g. Group Matchday 1" /></label>
        <label className={styles.field}><span>Selection deadline · local time</span><input required type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} /></label></div>
      <label className={styles.field}><span>Selections per squad</span><input required type="number" min={2} max={15} value={size} onChange={event => setSize(Number(event.target.value))} /><small className={styles.finePrint}>Use a feasible squad size as the knockout field narrows. Captain and vice-captain require two different entries.</small></label>
      <fieldset className={styles.stack} style={{ gap: 10 }}><legend className={styles.sectionTitle} style={{ marginBottom: 12 }}>Eligible official fixtures · {fixtures.length} selected</legend>
        {available.length === 0 && <p className={styles.notice}>{allowEmpty ? 'No fixtures yet — pre-fixture mode is enabled, so you can save and open this round now using approved teams/players and attach fixtures later once drawn.' : 'No unassigned fixtures are available. Confirm the official tournament schedule before preparing a round, or enable Pre-fixture selection in Edit draft settings.'}</p>}
        {available.map(fixture => {
          const blocked = !fixtures.includes(fixture.id) && ['LIVE', 'COMPLETED', 'CANCELLED'].includes(fixture.status);
          return <label key={fixture.id} className={styles.fixtureCheck}><input type="checkbox" disabled={blocked} checked={fixtures.includes(fixture.id)} onChange={event => setFixtures(event.target.checked ? [...fixtures, fixture.id] : fixtures.filter(id => id !== fixture.id))} /><span><strong>{fixture.name}</strong><small>{fixture.roundName} · {fantasyDate(fixture.scheduledAt)} · {fixture.status.replaceAll('_', ' ')}{blocked ? ' (cannot add started/ended match)' : ''}</small></span></label>;
        })}
      </fieldset>
      {unpublishedCount > 0 && <p className={styles.notice}>{unpublishedCount} selected {unpublishedCount === 1 ? 'fixture is' : 'fixtures are'} not published in the official tournament yet. Publish fixtures before opening this round.</p>}
      {error && <div role="alert" className={styles.notice} data-tone="error"><span>{error}</span>{detail.management?.version && detail.management.version !== expectedVersion && <button type="button" className={styles.textButton} onClick={() => { setExpectedVersion(detail.management?.version); setError(''); }}>Reload latest version</button>}</div>}
      <button type="submit" disabled={busy || (!fixtures.length && !allowEmpty)} className={styles.button} style={{ justifySelf: 'start' }}>{busy ? 'Saving round…' : 'Save draft round'}</button>
      </fieldset>
    </form>
  </FcPanel>;
}

function AttachFixturesForm({ detail, round, onChanged, onClose }: { detail: FantasyContestDetail; round: FantasyRoundView; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const [expectedVersion, setExpectedVersion] = useState(detail.management?.version);
  const available = detail.fixtures.filter(fixture => !fixture.assigned && fixture.status !== 'CANCELLED');
  const published = available.filter(f => f.published !== false);
  const minRound = published.length ? Math.min(...published.map(f => f.roundNumber ?? 1)) : 1;
  const nextBatch = published.filter(f => (f.roundNumber ?? 1) === minRound);
  const [fixtures, setFixtures] = useState<string[]>(() => nextBatch.map(f => f.id));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !fixtures.length) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(`/contests/${detail.contest.id}/rounds/${round.id}/fixtures`, { fixtureIds: fixtures, expectedVersion }, 'POST');
      await onChanged(); onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to attach fixtures.'); }
    finally { setBusy(false); }
  }
  return <FcPanel className={styles.panel}>
    <div className={styles.row}><h2 className={styles.sectionTitle}>Attach fixtures to {round.name}</h2><button type="button" disabled={busy} className={styles.textButton} onClick={onClose}>Close</button></div>
    <p className={styles.sectionCopy}>Once official fixtures are drawn and published, attach them here so points reconcile automatically for this round.</p>
    {published.length > nextBatch.length && <div className={styles.actions} style={{ marginTop: 12 }}>
      <button type="button" disabled={busy} className={styles.secondary} onClick={() => setFixtures(nextBatch.map(f => f.id))}>Next matchday only ({nextBatch.length})</button>
      <button type="button" disabled={busy} className={styles.secondary} onClick={() => setFixtures(published.map(f => f.id))}>Select all published ({published.length})</button>
    </div>}
    <form onSubmit={event => void submit(event)} className={styles.stack} style={{ marginTop: 18, gap: 14 }}>
      <fieldset disabled={busy} className={styles.stack} style={{ gap: 10 }}>
        {available.length === 0 ? <p className={styles.notice}>No unassigned fixtures exist in the official tournament yet. Generate and publish fixtures in the tournament first.</p> : available.map(fixture => {
          const blocked = fixture.published === false || (round.status === 'OPEN' && ['LIVE', 'COMPLETED'].includes(fixture.status));
          return <label key={fixture.id} className={styles.fixtureCheck}><input type="checkbox" disabled={blocked && !fixtures.includes(fixture.id)} checked={fixtures.includes(fixture.id)} onChange={event => setFixtures(event.target.checked ? [...fixtures, fixture.id] : fixtures.filter(id => id !== fixture.id))} /><span><strong>{fixture.name}</strong><small>{fixture.roundName} · {fantasyDate(fixture.scheduledAt)} · {fixture.published === false ? 'Unpublished (publish first)' : fixture.status.replaceAll('_', ' ')}{round.status === 'OPEN' && ['LIVE', 'COMPLETED'].includes(fixture.status) ? ' (already started)' : ''}</small></span></label>;
        })}
        {error && <div role="alert" className={styles.notice} data-tone="error"><span>{error}</span>{detail.management?.version && detail.management.version !== expectedVersion && <button type="button" className={styles.textButton} onClick={() => { setExpectedVersion(detail.management?.version); setError(''); }}>Reload latest version</button>}</div>}
        <button type="submit" disabled={busy || !fixtures.length} className={styles.button} style={{ justifySelf: 'start' }}>{busy ? 'Attaching…' : `Attach ${fixtures.length} fixtures`}</button>
      </fieldset>
    </form>
  </FcPanel>;
}

function ExtendDeadlineForm({ detail, round, onChanged, onClose }: { detail: FantasyContestDetail; round: FantasyRoundView; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const [expectedVersion, setExpectedVersion] = useState(detail.management?.version);
  const currentDeadlineMs = new Date(round.deadlineAt).getTime();
  const futureBaseMs = Math.max(Date.now(), Number.isFinite(currentDeadlineMs) ? currentDeadlineMs : 0);
  const [deadline, setDeadline] = useState(() => localDateTime(new Date(Math.max(Date.now() + 2 * 3600_000, Number.isFinite(currentDeadlineMs) ? currentDeadlineMs : 0)).toISOString()));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const wasLocked = round.status === 'LOCKED';
  const hasStartedFixture = detail.fixtures.some(f => round.fixtureIds.includes(f.id) && ['LIVE', 'COMPLETED'].includes(f.status));
  function setOffsetHours(hours: number) {
    setError('');
    setDeadline(localDateTime(new Date(futureBaseMs + hours * 3600_000).toISOString()));
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(`/contests/${detail.contest.id}/rounds/${round.id}/deadline`, {
        deadlineAt: new Date(deadline).toISOString(),
        expectedVersion,
      }, 'PATCH');
      await onChanged(); onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to extend this round deadline.'); }
    finally { setBusy(false); }
  }
  return <FcPanel className={styles.panel}>
    <div className={styles.row}>
      <h2 className={styles.sectionTitle}>{wasLocked ? `Reopen & extend ${round.name}` : `Extend deadline for ${round.name}`}</h2>
      <button type="button" disabled={busy} className={styles.textButton} onClick={onClose}>Close</button>
    </div>
    <p className={styles.sectionCopy}>
      {wasLocked
        ? 'Reopen this locked round back to OPEN with a new future deadline so managers can edit or join until the extended time.'
        : 'Push this round’s selection deadline forward. Saved squads stay intact until the new lock time.'}
    </p>
    {hasStartedFixture && <p className={styles.notice} style={{ marginTop: 12 }}>Heads up: one or more fixtures in this round are already live or completed. Any new or updated picks will recalculate when the round locks again.</p>}
    <div className={styles.actions} style={{ marginTop: 14 }}>
      {currentDeadlineMs > Date.now() && <button type="button" disabled={busy} className={styles.secondary} onClick={() => { setError(''); setDeadline(localDateTime(round.deadlineAt)); }}>Keep current ({fantasyDate(round.deadlineAt)})</button>}
      <button type="button" disabled={busy} className={styles.secondary} onClick={() => setOffsetHours(2)}>+2 hours</button>
      <button type="button" disabled={busy} className={styles.secondary} onClick={() => setOffsetHours(6)}>+6 hours</button>
      <button type="button" disabled={busy} className={styles.secondary} onClick={() => setOffsetHours(24)}>+24 hours</button>
    </div>
    <form onSubmit={event => void submit(event)} className={styles.stack} style={{ marginTop: 16, gap: 14 }}>
      <fieldset disabled={busy} className={styles.stack} style={{ gap: 14 }}>
        <label className={styles.field}><span>New selection deadline · local time</span>
          <input required type="datetime-local" value={deadline} onChange={event => setDeadline(event.target.value)} />
        </label>
        {error && <div role="alert" className={styles.notice} data-tone="error"><span>{error}</span>{detail.management?.version && detail.management.version !== expectedVersion && <button type="button" className={styles.textButton} onClick={() => { setExpectedVersion(detail.management?.version); setError(''); }}>Reload latest version</button>}</div>}
        <button type="submit" disabled={busy} className={styles.button} style={{ justifySelf: 'start' }}>
          {busy ? 'Updating deadline…' : wasLocked ? 'Reopen & save deadline' : 'Save extended deadline'}
        </button>
      </fieldset>
    </form>
  </FcPanel>;
}

export function FantasyAdminControls({ detail, onChanged }: { detail: FantasyContestDetail; onChanged: () => Promise<unknown> }) {
  const router = useRouter();
  const [settings, setSettings] = useState(false);
  const [confirmation, setConfirmation] = useState('');
  const [edit, setEdit] = useState<FantasyRoundView | 'new' | null>(null);
  const [attach, setAttach] = useState<FantasyRoundView | null>(null);
  const [extendRound, setExtendRound] = useState<FantasyRoundView | null>(null);
  const [action, setAction] = useState<AdminAction | null>(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [success, setSuccess] = useState('');
  const [audit, setAudit] = useState<AuditEvent[] | null>(null);
  const [revision, setRevision] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const [roleDraft, setRoleDraft] = useState<Record<string, FantasyPosition>>({});
  const [confirmForceDelete, setConfirmForceDelete] = useState(false);
  const [forceDeleteName, setForceDeleteName] = useState('');
  const [confirmSwitchPlayers, setConfirmSwitchPlayers] = useState(false);
  const [liveRules, setLiveRules] = useState(() => ({
    allowAdminParticipation: detail.rules.allowAdminParticipation === true,
    allowLateJoin: detail.rules.allowLateJoin === true,
    allowPreFixtureRounds: detail.rules.allowPreFixtureRounds === true,
    autoCreateRounds: (detail.rules.autoCreateRounds ?? 'MANUAL') as FantasyRoundMode,
    weeklyWindowMode: (detail.rules.weeklyWindowMode ?? 'ROLLING') as FantasyWeeklyWindowMode,
    transferCadence: detail.rules.transferCadence,
    enforcePositions: detail.rules.enforcePositions === true,
    maxPlayersPerClub: detail.rules.maxPlayersPerClub ?? 2,
  }));
  useEffect(() => {
    setLiveRules({
      allowAdminParticipation: detail.rules.allowAdminParticipation === true,
      allowLateJoin: detail.rules.allowLateJoin === true,
      allowPreFixtureRounds: detail.rules.allowPreFixtureRounds === true,
      autoCreateRounds: (detail.rules.autoCreateRounds ?? 'MANUAL') as FantasyRoundMode,
      weeklyWindowMode: (detail.rules.weeklyWindowMode ?? 'ROLLING') as FantasyWeeklyWindowMode,
      transferCadence: detail.rules.transferCadence,
      enforcePositions: detail.rules.enforcePositions === true,
      maxPlayersPerClub: detail.rules.maxPlayersPerClub ?? 2,
    });
  }, [detail.contest.id, detail.rules.allowAdminParticipation, detail.rules.allowLateJoin, detail.rules.allowPreFixtureRounds, detail.rules.autoCreateRounds, detail.rules.weeklyWindowMode, detail.rules.transferCadence, detail.rules.enforcePositions, detail.rules.maxPlayersPerClub]);
  const editing = settings || edit !== null || attach !== null || extendRound !== null;
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  const auditLoad = useRecoverableLoad(async signal => {
    const result = await fantasyRead<{ events: AuditEvent[] }>(`/contests/${detail.contest.id}/audit`, signal);
    if (!signal.aborted) setAudit(result.events);
  }, `fantasy-audit:${detail.contest.id}:${revision}`);
  if (!detail.permissions.canManage) return null;
  function request(next: AdminAction) { setAction({ ...next, expectedVersion: detail.management?.version }); setReason(''); setConfirmation(''); setError(''); setSuccess(''); }
  async function refresh() { await onChanged(); setRevision(value => value + 1); }
  async function switchToPlayerPicks() {
    if (busy) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const res = await fantasyWrite<{ resetEntries?: number }>(`/contests/${detail.contest.id}/enable-players`, {}, 'POST');
      setConfirmSwitchPlayers(false);
      setSuccess(res.resetEntries
        ? `Switched to Individual Player Picks and cleared ${res.resetEntries} unlocked club squad(s) so managers can pick players freely.`
        : 'Switched to Individual Player Picks with career-priced market & max-per-club limit.');
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to switch selection mode.'); }
    finally { setBusy(false); }
  }
  async function saveLiveRules() {
    if (busy) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const res = await fantasyWrite<{ warning?: string | null }>(`/contests/${detail.contest.id}/live-rules`, {
        allowAdminParticipation: liveRules.allowAdminParticipation,
        allowLateJoin: liveRules.allowLateJoin,
        allowPreFixtureRounds: liveRules.allowPreFixtureRounds,
        autoCreateRounds: liveRules.autoCreateRounds,
        weeklyWindowMode: liveRules.weeklyWindowMode,
        ...(detail.rules.selectionMode === 'PLAYERS' ? { enforcePositions: liveRules.enforcePositions } : {}),
        ...(noLockedRounds ? {
          transferCadence: liveRules.transferCadence,
          ...(detail.rules.selectionMode === 'PLAYERS' ? { maxPlayersPerClub: liveRules.maxPlayersPerClub } : {}),
        } : {}),
      }, 'POST');
      setSuccess(res.warning ? `Live contest rules updated. ${res.warning}` : 'Live contest rules updated.');
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to update live contest rules.'); }
    finally { setBusy(false); }
  }
  async function refreshPlayerPrices() {
    if (busy) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      const res = await fantasyWrite<{ playerCount: number }>(`/contests/${detail.contest.id}/refresh-players`, {}, 'POST');
      setSuccess(`Refreshed career prices for ${res.playerCount} players from verified match stats.`);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to refresh player prices.'); }
    finally { setBusy(false); }
  }
  async function savePlayerRoles() {
    const entries = Object.entries(roleDraft);
    if (busy || !entries.length) return;
    setBusy(true); setError(''); setSuccess('');
    try {
      await fantasyWrite(`/contests/${detail.contest.id}/player-positions`, { assignments: entries.map(([userId, position]) => ({ userId, position })) }, 'PUT');
      setRoleDraft({});
      setSuccess(`Updated ${entries.length} player position role(s).`);
      await refresh();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save player roles.'); }
    finally { setBusy(false); }
  }
  async function forceDeleteNow() {
    if (busy || forceDeleteName.trim() !== detail.contest.name) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(`/contests/${detail.contest.id}/force-delete`, { confirmationName: forceDeleteName.trim() }, 'POST');
      setConfirmForceDelete(false);
      setForceDeleteName('');
      router.replace('/fantasy/admin');
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to delete this contest.'); }
    finally { setBusy(false); }
  }
  const noLockedRounds = !detail.rounds.some(r => ['LOCKED', 'FINALIZED'].includes(r.status));
  const canSwitchPlayers = detail.rules.selectionMode !== 'PLAYERS' && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && noLockedRounds;
  const canRefreshPlayers = detail.rules.selectionMode === 'PLAYERS' && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && noLockedRounds;
  const unassignedPlayed = detail.fixtures.filter(f => !f.assigned && f.published !== false && ['LIVE', 'COMPLETED'].includes(f.status));
  const unassignedRange = unassignedPlayed.length
    ? (() => {
        const nums = [...new Set(unassignedPlayed.map(f => f.roundNumber).filter((n): n is number => typeof n === 'number'))].sort((a, b) => a - b);
        return nums.length > 1 ? `MD ${nums[0]}–${nums[nums.length - 1]}` : nums.length === 1 ? `MD ${nums[0]}` : 'upcoming';
      })()
    : '';
  async function perform() {
    if (!action || busy) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(action.path, { ...(action.method ? { confirmationName: confirmation.trim() } : { action: action.action }), reason: reason.trim(), expectedVersion: action.expectedVersion }, action.method ?? 'POST');
      setSuccess(`${action.title} completed.`); setAction(null); if (action.method) setEdit(null);
      if (action.leaveContest) { router.replace('/fantasy/admin'); return; }
      await refresh();
    }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to apply this action.'); }
    finally { setBusy(false); }
  }
  const contestActions = detail.contest.status === 'DRAFT' ? ['OPEN', 'CANCEL'] : detail.contest.status === 'OPEN' ? ['PAUSE', 'COMPLETE', 'CANCEL'] : detail.contest.status === 'PAUSED' ? ['RESUME', 'COMPLETE', 'CANCEL'] : [];
  const actionTitles: Record<string, string> = { OPEN: 'Open contest', PAUSE: 'Pause contest', RESUME: 'Resume contest', COMPLETE: 'Complete contest', CANCEL: 'Cancel contest' };
  return <div className={styles.stack}>
    <FcPanel className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>Authorised organisers</p><h2 className={styles.sectionTitle}>Fantasy control room</h2></div><FcStatusBadge label={detail.contest.status} /></div>
      <dl className={styles.adminSummary}><div><dt>Budget</dt><dd>{detail.contest.budget}M</dd></div><div><dt>Squad</dt><dd>{detail.contest.squadSize}</dd></div><div><dt>Mode</dt><dd>{detail.rules.selectionMode === 'PLAYERS' ? 'Players' : 'Clubs'}</dd></div><div><dt>Market</dt><dd>{detail.market.length}</dd></div></dl>
      <p className={styles.defaultsNote}>{roundModeLabel(detail.rules.autoCreateRounds)} · {cadenceLabel(detail.rules.transferCadence)} · {detail.freeTransfers} free transfers (−{detail.transferPenalty} extra)</p>
      {detail.management?.publishBlockedReason && ['DRAFT', 'PAUSED'].includes(detail.contest.status) && <div className={styles.notice} style={{ marginBlock: 16 }}><p>{detail.management.publishBlockedReason}</p><Link className={styles.textButton} href={`/tournaments/${detail.contest.tournamentId}`} style={{ marginTop: 6, paddingInline: 0 }}>Open tournament setup →</Link></div>}
      {error && !action && !confirmForceDelete && !confirmSwitchPlayers && <p role="alert" className={styles.notice} data-tone="error" style={{ marginBlock: 12 }}>{error}</p>}
      {editing && <p className={styles.finePrint}>Save or close the editor before changing the contest or its rounds.</p>}
      <div className={styles.actions}>{contestActions.map(value => <button key={value} type="button" disabled={editing || busy || (!!detail.management?.publishBlockedReason && ['OPEN', 'RESUME'].includes(value))} className={value === 'OPEN' || value === 'RESUME' ? styles.button : styles.secondary} onClick={() => request({ title: actionTitles[value], path: `/contests/${detail.contest.id}/actions`, action: value,
        description: value === 'OPEN' ? 'Publish this contest with its current budget, squad limits, market and scoring version. Confirm there is a feasible squad and a prepared round.' : value === 'COMPLETE' ? 'Finalize the contest after all rounds and corrections have been reviewed. The server will verify completion requirements.' : value === 'CANCEL' ? 'Close this Fantasy contest permanently. Managers’ saved squads, points and audit history are retained. Official tournament matches and results are unchanged.' : 'Apply this contest status change. Selections are only editable when both the contest and its round are open.' })}>{actionTitles[value]}</button>)}
        {detail.management?.canEditSettings && <button type="button" disabled={editing || busy} className={styles.secondary} onClick={() => { setSettings(true); setEdit(null); }}>Edit draft settings</button>}
        {canSwitchPlayers && <button type="button" disabled={editing || busy} className={styles.button} onClick={() => { setError(''); if (detail.contest.managerCount > 0) setConfirmSwitchPlayers(true); else void switchToPlayerPicks(); }}>Switch to Player Picks</button>}
        {canRefreshPlayers && <button type="button" disabled={editing || busy} className={styles.secondary} onClick={() => void refreshPlayerPrices()}>Refresh prices</button>}
        <button type="button" className={styles.textButton} disabled={busy || editing} onClick={() => void refresh()}>Refresh controls</button></div>
      {!detail.management?.canEditSettings && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && <details className={styles.details} style={{ marginTop: 14 }}><summary>Live contest rules (apply updates to this open contest)</summary>
        <p>Enable new participation options on an already-created contest without recreating it. Changes log to the audit trail.</p>
        <div className={styles.stack} style={{ gap: 10, marginTop: 10 }}>
          <label className={styles.fixtureCheck}><input type="checkbox" checked={liveRules.allowAdminParticipation} onChange={e => setLiveRules(prev => ({ ...prev, allowAdminParticipation: e.target.checked }))} /><span><strong>Allow admins &amp; officials to play</strong><small>Let organisers and match officials build squads in this contest.</small></span></label>
          <label className={styles.fixtureCheck}><input type="checkbox" checked={liveRules.allowLateJoin} onChange={e => setLiveRules(prev => ({ ...prev, allowLateJoin: e.target.checked }))} /><span><strong>Allow joining after kickoff</strong><small>Let new managers join later rounds if they missed Round 1.</small></span></label>
          <label className={styles.fixtureCheck}><input type="checkbox" checked={liveRules.allowPreFixtureRounds} onChange={e => setLiveRules(prev => ({ ...prev, allowPreFixtureRounds: e.target.checked }))} /><span><strong>Allow opening Week 1 before fixtures</strong><small>Let managers save squads before fixtures are drawn. Toggle Weekly auto-scoring below to attach new fixtures and open weekly transfer windows automatically.</small></span></label>
          <label className={styles.field}><span>Scoring &amp; round mode</span>
            <select value={liveRules.autoCreateRounds} onChange={e => setLiveRules(prev => ({ ...prev, autoCreateRounds: e.target.value as FantasyRoundMode }))}>
              <option value="CONTINUOUS_WEEKLY">Weekly auto-scoring until tournament ends</option>
              <option value="MANUAL">Manual rounds (organiser creates each week)</option>
              <option value="PER_MATCHDAY">Auto-split every matchday</option>
            </select>
            <small className={styles.finePrint}>Weekly auto-scoring attaches published matches automatically and opens a new weekly transfer window every 7 days while points keep updating until the tournament completes.</small>
          </label>
          {liveRules.autoCreateRounds === 'CONTINUOUS_WEEKLY' && <label className={styles.field}><span>Weekly transfer window</span>
            <select value={liveRules.weeklyWindowMode} onChange={e => setLiveRules(prev => ({ ...prev, weeklyWindowMode: e.target.value as FantasyWeeklyWindowMode }))}>
              <option value="FIXED_24H">Synchronized 24h window (6 days locked · 7th day open 24h)</option>
              <option value="ROLLING">Rolling per-manager (7 days from last transfer)</option>
            </select>
            <small className={styles.finePrint}>In synchronized 24h mode, every manager unlocks together for 24 hours, receives an open alert + 2h deadline reminder, and locks automatically before fixtures start.</small>
          </label>}
          {detail.rules.selectionMode === 'PLAYERS' && <label className={styles.fixtureCheck}><input type="checkbox" checked={liveRules.enforcePositions} onChange={e => setLiveRules(prev => ({ ...prev, enforcePositions: e.target.checked }))} /><span><strong>Enforce GK / DEF / MID / FWD positions</strong><small>{liveRules.enforcePositions ? 'Enforces GK / DEF / MID / FWD formation limits (e.g. 1-2-2-2). Uncheck to switch back to Normal Players.' : 'Normal Players (free pick). Check to re-enable GK / DEF / MID / FWD formations — open-round squads outside the formation will need to adjust on their next save.'}</small></span></label>}
          {noLockedRounds && <div className={styles.toolbar}>
            <label className={styles.field}><span>Team change cadence</span>
              <select value={liveRules.transferCadence} onChange={e => setLiveRules(prev => ({ ...prev, transferCadence: e.target.value as typeof prev.transferCadence }))}>
                <option value="WEEKLY">Weekly (7 days)</option><option value="EVERY_5_ROUNDS">Every 5 rounds</option><option value="EVERY_ROUND">Every round</option>
              </select>
            </label>
            {detail.rules.selectionMode === 'PLAYERS' && <label className={styles.field}><span>Max players per club (0 = unlimited)</span>
              <input type="number" min={0} max={10} value={liveRules.maxPlayersPerClub} onChange={e => setLiveRules(prev => ({ ...prev, maxPlayersPerClub: Math.max(0, Math.min(10, Number(e.target.value) || 0)) }))} />
            </label>}
          </div>}
          <div><button type="button" className={styles.button} disabled={busy} onClick={() => void saveLiveRules()}>{busy ? 'Saving rules…' : 'Save live rules'}</button></div>
        </div>
      </details>}
      {canRefreshPlayers && detail.rules.enforcePositions === true && detail.market.length > 0 && <details className={styles.details} style={{ marginTop: 14 }}><summary>Customize player roles (GK / DEF / MID / FWD)</summary>
        <p>Roles are assigned from verified clean sheets, defense, win rate, and goals per game. Override any player below before rounds lock.</p>
        <div className={styles.toolbar}>{detail.market.map(p => <label key={p.id} className={styles.field}><span>{p.name}{p.clubName ? ` · ${p.clubName}` : ''} ({p.price}M)</span>
          <select value={roleDraft[p.id] ?? p.position ?? 'MID'} onChange={e => setRoleDraft(prev => ({ ...prev, [p.id]: e.target.value as FantasyPosition }))}>
            <option value="GK">GK · Goalkeeper</option><option value="DEF">DEF · Defender</option><option value="MID">MID · Midfielder (CM/AM)</option><option value="FWD">FWD · Forward</option>
          </select></label>)}</div>
        {Object.keys(roleDraft).length > 0 && <button type="button" className={styles.button} disabled={busy} onClick={() => void savePlayerRoles()}>Save {Object.keys(roleDraft).length} role change(s)</button>}
      </details>}
    </FcPanel>
    {settings && detail.management?.canEditSettings && <FantasyDraftSettings key={detail.contest.id} detail={detail} onChanged={async () => { setSuccess('Draft settings saved.'); return refresh(); }} onClose={() => setSettings(false)} />}
    {success && <p role="status" className={styles.notice} data-tone="success">{success}</p>}
    {unassignedPlayed.length > 0 && detail.rules.autoCreateRounds !== 'CONTINUOUS_WEEKLY' && <p role="status" className={styles.notice}>
      <strong>{unassignedPlayed.length} live/completed match{unassignedPlayed.length === 1 ? '' : 'es'} ({unassignedRange}) not in any Fantasy round yet.</strong>{' '}
      To score {unassignedPlayed.length === 1 ? 'it' : 'them'} fairly, attach to a locked round below via <strong>Add more fixtures</strong> (or finalize the current round first).
    </p>}
    <div className={styles.row}><h2 className={styles.sectionTitle}>Rounds & deadlines</h2>{!['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && <button type="button" disabled={editing || busy} className={styles.button} onClick={() => setEdit('new')}>Prepare round</button>}</div>
    {edit && <RoundForm key={edit === 'new' ? 'new' : `${edit.id}:${edit.revision}`} detail={detail} round={edit === 'new' ? undefined : edit} onChanged={refresh} onClose={() => setEdit(null)} />}
    {attach && <AttachFixturesForm key={`attach-${attach.id}`} detail={detail} round={attach} onChanged={async () => { setSuccess('Official fixtures attached.'); return refresh(); }} onClose={() => setAttach(null)} />}
    {extendRound && <ExtendDeadlineForm key={`extend-${extendRound.id}`} detail={detail} round={extendRound} onChanged={async () => { setSuccess(extendRound.status === 'LOCKED' ? `${extendRound.name} reopened and deadline extended.` : `${extendRound.name} deadline extended.`); return refresh(); }} onClose={() => setExtendRound(null)} />}
    {detail.rounds.length === 0 && !edit && <FcEmptyState title={['COMPLETED', 'CANCELLED'].includes(detail.contest.status) ? 'No rounds were prepared' : 'Prepare the opening round'} description={['COMPLETED', 'CANCELLED'].includes(detail.contest.status) ? 'This contest is closed. Its audit trail remains available below.' : 'Assign official fixtures, choose a selection deadline and validate the squad size before opening the round.'} icon="calendar" />}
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
      const hasLaterOpenedRound = detail.rounds.some(later => later.number > round.number && later.status !== 'DRAFT');
      const canExtend = activeContest && ['OPEN', 'LOCKED'].includes(round.status) && !hasLaterOpenedRound;
      const titles: Record<string, string> = { OPEN: 'Open selections', LOCK: 'Lock round', RECALCULATE: 'Recalculate points', FINALIZE: 'Finalize round' };
      const statusMeta: Record<string, { label: string; tone: 'emerald' | 'amber' | 'slate' }> = {
        DRAFT: { label: 'Draft · Hidden', tone: 'slate' },
        OPEN: { label: 'Open for picks', tone: 'emerald' },
        LOCKED: { label: 'Live · Scoring', tone: 'amber' },
        FINALIZED: { label: 'Completed', tone: 'emerald' },
      };
      const assignedFixtures = detail.fixtures.filter(fx => round.fixtureIds.includes(fx.id));
      const verifiedCount = assignedFixtures.filter(fx => fx.status === 'COMPLETED').length;
      const liveCount = assignedFixtures.filter(fx => fx.status === 'LIVE').length;
      const upcomingCount = assignedFixtures.filter(fx => !['COMPLETED', 'LIVE', 'CANCELLED'].includes(fx.status)).length;
      const badge = statusMeta[round.status] ?? { label: round.status, tone: 'slate' as const };
      const canAddFixtures = ['OPEN', 'LOCKED'].includes(round.status) && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status);
      return <FcPanel key={round.id} className={styles.panel}><div className={styles.row}><div><p className={styles.kicker}>Round {round.number}</p><h3 className={styles.sectionTitle}>{round.name}</h3></div><FcStatusBadge label={badge.label} tone={badge.tone} /></div>
        <p className={styles.sectionCopy}>Deadline {fantasyDate(round.deadlineAt)} · {round.squadSize} selections · {round.fixtureCount} fixtures{round.fixtureCount > 0 ? ` (${verifiedCount} verified · ${liveCount} live · ${upcomingCount} upcoming)` : ''}</p>
        <p className={styles.finePrint}>{round.lastScoredAt ? `Updated ${fantasyDate(round.lastScoredAt)}. ` : ''}{round.status === 'DRAFT' ? 'Draft only — edit name, deadline & fixtures before opening.' : round.status === 'OPEN' ? 'Players can edit squads until the deadline. Add all Week fixtures here so points score together.' : round.status === 'LOCKED' ? detail.rules.autoCreateRounds === 'CONTINUOUS_WEEKLY' ? 'Weekly auto-scoring active — points update automatically from live & verified matches, and the next weekly transfer window opens every 7 days until the tournament finishes.' : 'Squads locked — points auto-update from live & verified matches. Finalize when this week finishes, then prepare Week ' + (round.number + 1) + '.' : 'Finalized and verified. Create the next week above when ready.'}</p>
        {round.status === 'OPEN' && beforeDeadline && activeContest && <p id={`lock-deadline-${round.id}`} className={styles.finePrint}>Lock becomes available after the published selection deadline.</p>}
        <div className={styles.actions} style={{ marginTop: 16 }}>{round.status === 'DRAFT' && !['COMPLETED', 'CANCELLED'].includes(detail.contest.status) && <button type="button" disabled={editing || busy} className={styles.secondary} onClick={() => setEdit(round)}>Edit draft</button>}
          {canAddFixtures && <button type="button" disabled={editing || busy} className={round.fixtureCount === 0 ? styles.button : styles.secondary} onClick={() => setAttach(round)}>{round.fixtureCount === 0 ? 'Attach fixtures' : 'Add more fixtures'}</button>}
          {canExtend && <button type="button" disabled={editing || busy} className={styles.secondary} onClick={() => { setError(''); setSuccess(''); setExtendRound(round); }}>{round.status === 'LOCKED' ? 'Reopen & extend deadline' : 'Extend deadline'}</button>}
          {detail.management?.deletableRoundIds.includes(round.id) && <button type="button" disabled={editing || busy} className={styles.danger} onClick={() => request({ title: 'Delete draft round', action: 'DELETE', method: 'DELETE', path: `/contests/${detail.contest.id}/rounds/${round.id}`, confirmationName: round.name,
            description: `Delete ${round.name} and release its fixture assignments. Later unpublished rounds move up one number. Official matches and results are unchanged.` })}>Delete draft round</button>}
          {actions.map(value => <button key={value} type="button" className={value === 'FINALIZE' && round.status === 'LOCKED' && upcomingCount === 0 && liveCount === 0 && round.fixtureCount > 0 ? styles.button : styles.secondary} disabled={editing || busy || (value === 'LOCK' && beforeDeadline)} aria-describedby={value === 'LOCK' && beforeDeadline ? `lock-deadline-${round.id}` : undefined} onClick={() => request({ title: titles[value], path: `/contests/${detail.contest.id}/rounds/${round.id}/actions`, action: value,
          description: value === 'FINALIZE' ? `Finalize ${round.name} after reviewing all eligible results and disputes, allowing the next round to open. Later official corrections can revise points; a reopened dispute requires another review.` : value === 'RECALCULATE' ? `Rebuild ${round.name} points from currently eligible verified official results. Duplicates are not added; corrections replace prior contributions.` : value === 'OPEN' ? `Open ${round.name} for squad selection. Its deadline, eligible fixtures, price snapshot and squad limit become fixed. The preceding round must be finalized.` : `Lock saved selections for ${round.name}. Further squad changes for this round will be blocked.` })}>{titles[value]}</button>)}</div>
      </FcPanel>;
    })}
    <FcPanel className={styles.panel}>
      <details className={styles.breakdownToggle}>
        <summary><h2 className={styles.sectionTitle}>Contest audit trail</h2><span className={styles.muted}>{audit ? `${audit.length} events` : 'Loading…'}</span></summary>
        <div className={styles.row} style={{ marginTop: 10 }}><span className={styles.finePrint} style={{ marginTop: 0 }}>Recorded organiser actions</span><button className={styles.textButton} type="button" onClick={() => void auditLoad.reload()}>Refresh</button></div>
        {auditLoad.error ? <p className={styles.notice} role="alert">{auditLoad.error}<button className={styles.textButton} type="button" onClick={auditLoad.retry}>Retry</button></p> : audit === null ? <p className={styles.sectionCopy} role="status">Loading audit events…</p> : audit.length === 0 ? <p className={styles.sectionCopy}>No recorded actions yet.</p> : audit.map(event => <details key={event.id} className={styles.details}><summary>{event.action.replaceAll('_', ' ')}</summary><p>{event.actorName} · {fantasyDate(event.createdAt)}</p>{Object.keys(event.metadata).length > 0 && <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: 12, marginTop: 12 }}>{JSON.stringify(event.metadata, null, 2)}</pre>}</details>)}
      </details>
    </FcPanel>
    {detail.management && <FcPanel className={`${styles.panel} ${styles.maintenance}`}>
      <p className={styles.kicker}>Contest maintenance</p><h2 className={styles.sectionTitle}>Delete fantasy contest</h2>
      <p className={styles.sectionCopy}>Remove this Fantasy contest if it was created by mistake or needs to be restarted. The official tournament, matches, and results stay intact.</p>
      {detail.management.deleteBlockedReason && <p id="fantasy-delete-blocked" className={styles.notice} style={{ marginTop: 16 }}>{detail.management.deleteBlockedReason}</p>}
      <div className={styles.actions} style={{ marginTop: 16 }}>
        <button type="button" className={styles.danger} disabled={busy || editing} onClick={() => { setError(''); setForceDeleteName(''); setConfirmForceDelete(true); }}>Delete contest now</button>
        <button type="button" className={styles.danger} disabled={!detail.management.canDelete || busy || editing} aria-describedby={detail.management.deleteBlockedReason ? 'fantasy-delete-blocked' : undefined} onClick={() => request({ title: 'Delete empty contest', action: 'DELETE', method: 'DELETE', leaveContest: true,
          path: `/contests/${detail.contest.id}`, confirmationName: detail.contest.name, description: 'Permanently delete this empty Fantasy contest, its draft rounds and market snapshots. An audit record remains. You can then create a new contest for the same tournament. Official tournament matches and results are unchanged.' })}>Delete empty contest</button>
      </div>
    </FcPanel>}
    <FcDialog open={confirmSwitchPlayers} title="Switch this contest to Player Picks?"
      description={`No round has locked yet, so you can upgrade this contest from Club Picks to Individual Player Picks (normal player pool with max-per-club cap). ${detail.contest.managerCount} manager squad(s) currently saved in unlocked rounds will be cleared so everyone can pick players fresh.`}
      confirmLabel={busy ? 'Switching…' : 'Upgrade & clear unlocked picks'} busy={busy} onCancel={() => setConfirmSwitchPlayers(false)} onConfirm={() => void switchToPlayerPicks()} className={styles.guide}>
      {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 12 }}>{error}</p>}
    </FcDialog>
    <FcDialog open={confirmForceDelete} title="Delete contest now?" description={`Permanently delete "${detail.contest.name}", all its fantasy rounds, squads, and market snapshots? Official tournament matches and results remain untouched.`}
      confirmLabel={busy ? 'Deleting…' : 'Confirm delete contest'} confirmDisabled={forceDeleteName.trim() !== detail.contest.name} busy={busy} onCancel={() => { setConfirmForceDelete(false); setForceDeleteName(''); }} onConfirm={() => void forceDeleteNow()} className={styles.guide} destructive>
      <label className={styles.field} style={{ marginTop: 16 }}><span>Type the exact name: {detail.contest.name}</span><input autoComplete="off" value={forceDeleteName} onChange={event => setForceDeleteName(event.target.value)} maxLength={120} /></label>
      {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 12 }}>{error}</p>}
    </FcDialog>
    <FcDialog open={!!action} title={action?.title ?? 'Confirm action'} description={action?.description ?? ''} confirmLabel={action?.title} confirmDisabled={reason.trim().length < 8 || (!!action?.confirmationName && confirmation.trim() !== action.confirmationName)} busy={busy} onCancel={() => setAction(null)} onConfirm={() => void perform()} className={styles.guide} destructive={['DELETE', 'CANCEL', 'COMPLETE'].includes(action?.action ?? '')}>
      {action?.confirmationName && <label className={styles.field} style={{ marginTop: 20 }}><span>Type the exact name: {action.confirmationName}</span><input autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} maxLength={120} /></label>}
      <label className={styles.field} style={{ marginTop: 20 }}><span>Reason for the audit trail</span><textarea required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} placeholder="Explain why this action is being taken" /></label>
      {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 12 }}>{error}</p>}
      {error && <Link href="/fantasy/admin" className={styles.textButton}>Check current contest status</Link>}
    </FcDialog>
  </div>;
}
