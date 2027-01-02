'use client';

import { useState, type FormEvent } from 'react';
import { FcPanel } from '@/components/fc/fc-ui';
import { fantasyWrite, type FantasyContestDetail, type FantasyRoundMode, type FantasySelectionMode, type FantasyTransferCadence } from './fantasy-api';
import styles from './fantasy.module.css';

export function FantasyDraftSettings({ detail, onChanged, onClose }: { detail: FantasyContestDetail; onChanged: () => Promise<unknown>; onClose: () => void }) {
  const [expectedVersion] = useState(detail.management?.version);
  const [name, setName] = useState(detail.contest.name), [budget, setBudget] = useState(detail.contest.budget);
  const [size, setSize] = useState(detail.contest.squadSize), [free, setFree] = useState(detail.freeTransfers);
  const [penalty, setPenalty] = useState(detail.transferPenalty), [cadence, setCadence] = useState<FantasyTransferCadence>(detail.rules.transferCadence ?? 'WEEKLY'), [selectionMode, setSelectionMode] = useState<FantasySelectionMode>(detail.rules.selectionMode ?? 'REGISTRATIONS'), [maxPlayersPerClub, setMaxPlayersPerClub] = useState(detail.rules.maxPlayersPerClub ?? 2), [allowAdmins, setAllowAdmins] = useState(detail.rules.allowAdminParticipation === true), [allowLateJoin, setAllowLateJoin] = useState(detail.rules.allowLateJoin === true), [allowPreFixture, setAllowPreFixture] = useState(detail.rules.allowPreFixtureRounds === true), [roundMode, setRoundMode] = useState<FantasyRoundMode>(detail.rules.autoCreateRounds ?? 'MANUAL'), [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false), [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !detail.management?.canEditSettings) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(`/contests/${detail.contest.id}`, { name: name.trim(), budget, squadSize: size, freeTransfers: free,
        transferPenalty: penalty, selectionMode, ...(selectionMode === 'PLAYERS' ? { maxPlayersPerClub } : {}), transferCadence: cadence, allowAdminParticipation: allowAdmins, allowLateJoin, allowPreFixtureRounds: allowPreFixture, autoCreateRounds: roundMode, reason: reason.trim(), expectedVersion }, 'PATCH');
      await onChanged(); onClose();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to save contest settings.'); }
    finally { setBusy(false); }
  }
  return <FcPanel className={styles.panel}>
    <div className={styles.row}><h2 className={styles.sectionTitle}>Edit draft settings</h2><button type="button" className={styles.textButton} disabled={busy} onClick={onClose}>Close</button></div>
    <p className={styles.sectionCopy}>Review these before opening. The default squad size applies to new rounds; existing draft rounds keep their own configured size.</p>
    <form onSubmit={event => void submit(event)} className={styles.stack} style={{ marginTop: 20 }}>
      <fieldset disabled={busy} className={styles.stack} style={{ gap: 14 }}>
        <label className={styles.field}><span>Contest name</span><input required minLength={3} maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <div className={styles.grid}>
          <label className={styles.field}><span>Virtual budget · M</span><input required type="number" min={20} max={1000} value={budget} onChange={event => setBudget(Number(event.target.value))} /></label>
          <label className={styles.field}><span>Default squad size</span><input required type="number" min={2} max={15} value={size} onChange={event => setSize(Number(event.target.value))} /></label>
          <label className={styles.field}><span>Pick mode</span><select value={selectionMode} onChange={event => setSelectionMode(event.target.value as FantasySelectionMode)}><option value="PLAYERS">Individual players (Dream11 style)</option><option value="REGISTRATIONS">Whole clubs / entries</option></select></label>
        </div>
        <details className={styles.collapsiblePanel}>
          <summary>Advanced rules</summary>
          <div className={styles.stack} style={{ gap: 12, marginTop: 12 }}>
            <div className={styles.grid}>
              {selectionMode === 'PLAYERS' && <label className={styles.field}><span>Max players per club (0 = unlimited)</span><input type="number" min={0} max={10} value={maxPlayersPerClub} onChange={event => setMaxPlayersPerClub(Math.max(0, Math.min(10, Number(event.target.value) || 0)))} /></label>}
              <label className={styles.field}><span>Team change window</span><select value={cadence} onChange={event => setCadence(event.target.value as FantasyTransferCadence)}><option value="WEEKLY">Weekly once (7-day lock)</option><option value="EVERY_5_ROUNDS">Every 5 rounds</option><option value="EVERY_ROUND">Every round</option></select></label>
              <label className={styles.field}><span>Scoring &amp; round mode</span><select value={roundMode} onChange={event => setRoundMode(event.target.value as FantasyRoundMode)}><option value="CONTINUOUS_WEEKLY">Weekly auto-scoring until tournament ends</option><option value="MANUAL">Manual rounds</option><option value="PER_MATCHDAY">Auto-split every matchday</option></select></label>
              <label className={styles.field}><span>Free transfers per window</span><input required type="number" min={0} max={15} value={free} onChange={event => setFree(Number(event.target.value))} /></label>
              <label className={styles.field}><span>Extra transfer deduction · points</span><input required type="number" min={0} max={20} value={penalty} onChange={event => setPenalty(Number(event.target.value))} /></label>
            </div>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowAdmins} onChange={event => setAllowAdmins(event.target.checked)} /><span><strong>Allow organisers &amp; admins to play</strong><small>League owners and tournament admins can join and build a squad in this contest.</small></span></label>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowLateJoin} onChange={event => setAllowLateJoin(event.target.checked)} /><span><strong>Allow late joiners in later rounds</strong><small>New managers can join during subsequent open rounds.</small></span></label>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowPreFixture} onChange={event => setAllowPreFixture(event.target.checked)} /><span><strong>Open squad selection before fixtures</strong><small>Allow opening Round 1 from approved registrations before fixtures are generated.</small></span></label>
          </div>
        </details>
        <label className={styles.field}><span>Reason for changing settings</span><textarea required minLength={8} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {error && <p role="alert" className={styles.notice} data-tone="error">{error}</p>}
        <button className={styles.button} disabled={busy || reason.trim().length < 8} type="submit" style={{ justifySelf: 'start' }}>{busy ? 'Saving settings…' : 'Save draft settings'}</button>
      </fieldset>
    </form>
  </FcPanel>;
}
