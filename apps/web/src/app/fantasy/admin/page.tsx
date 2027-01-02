'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcEmptyState, FcErrorState, FcLoadingScreen, FcPageHeader, FcPanel, FcStatusBadge } from '@/components/fc/fc-ui';
import { fantasyRead, fantasyWrite, type FantasyConfig, type FantasyRoundMode, type FantasySelectionMode, type FantasyTransferCadence } from '@/components/fantasy/fantasy-api';
import { useRecoverableLoad } from '@/lib/use-recoverable-load';
import styles from '@/components/fantasy/fantasy.module.css';

export default function FantasyAdminPage() {
  const [config, setConfig] = useState<FantasyConfig | null>(null);
  const load = useRecoverableLoad(async signal => {
    const result = await fantasyRead<FantasyConfig>('/config', signal);
    if (!signal.aborted) setConfig(result);
  }, 'fantasy-admin-config');
  const router = useRouter();
  const existing = config?.manageableContests ?? [];
  const tournaments = (config?.manageableTournaments ?? []).filter(item => !existing.some(contest => contest.tournamentId === item.id));
  const [tournamentId, setTournamentId] = useState('');
  const [name, setName] = useState('');
  const [budget, setBudget] = useState(100);
  const [size, setSize] = useState(5);
  const [free, setFree] = useState(2);
  const [penalty, setPenalty] = useState(4);
  const [cadence, setCadence] = useState<FantasyTransferCadence>('WEEKLY');
  const [selectionMode, setSelectionMode] = useState<FantasySelectionMode>('PLAYERS');
  const [maxPlayersPerClub, setMaxPlayersPerClub] = useState(2);
  const [allowAdmins, setAllowAdmins] = useState(true);
  const [allowLateJoin, setAllowLateJoin] = useState(true);
  const [allowPreFixtureRounds, setAllowPreFixtureRounds] = useState(true);
  const [roundMode, setRoundMode] = useState<FantasyRoundMode>('CONTINUOUS_WEEKLY');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const [deleteConfirmName, setDeleteConfirmName] = useState('');
  const initialized = useRef(false);
  useEffect(() => {
    if (!config || initialized.current) return;
    initialized.current = true;
    const requested = new URLSearchParams(window.location.search).get('tournamentId');
    const available = (config.manageableTournaments ?? []).filter(item => !config.manageableContests?.some(contest => contest.tournamentId === item.id));
    const tournament = requested ? config.manageableTournaments?.find(item => item.id === requested) : available[0];
    setTournamentId(requested ?? tournament?.id ?? '');
    setSize(tournament?.mode === 'SOLO' ? 5 : 7);
  }, [config]);
  const selected = tournaments.some(item => item.id === tournamentId);
  const selectedExisting = existing.find(item => item.tournamentId === tournamentId);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !selected) return;
    setBusy(true); setError('');
    try {
      const result = await fantasyWrite<{ contestId: string }>(`/tournaments/${tournamentId}/contest`, { name: name.trim() || undefined, budget, squadSize: size, freeTransfers: free, transferPenalty: penalty, selectionMode, ...(selectionMode === 'PLAYERS' ? { maxPlayersPerClub } : {}), transferCadence: cadence, allowAdminParticipation: allowAdmins, allowLateJoin, allowPreFixtureRounds, autoCreateRounds: roundMode });
      router.push(`/fantasy/${result.contestId}#admin`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to create this fantasy contest.'); setBusy(false); }
  }
  async function forceDeleteContest() {
    if (!deleteTarget || busy || deleteConfirmName.trim() !== deleteTarget.name) return;
    setBusy(true); setError('');
    try {
      await fantasyWrite(`/contests/${deleteTarget.id}/force-delete`, { confirmationName: deleteConfirmName.trim() }, 'POST');
      setDeleteTarget(null);
      setDeleteConfirmName('');
      await load.reload();
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to delete this contest.'); }
    finally { setBusy(false); }
  }
  if (load.error) return <FcErrorState message={load.error} onRetry={load.retry} />;
  if (!config) return <FcLoadingScreen embedded label="Loading your Fantasy control room…" />;
  return <div className={styles.stack}>
    <Link href="/fantasy" className={styles.textButton} style={{ justifySelf: 'start' }}>← Arena Fantasy</Link>
    <FcPageHeader eyebrow="Authorised organisers" title="Fantasy Admin Centre" subtitle="Manage your contests, prepare rounds and keep every manager informed." action={<button type="button" disabled={busy} className={styles.secondary} onClick={() => void load.reload()}>Refresh contest list</button>} />
    {load.refreshError && <p role="status" className={styles.notice}>{load.refreshError}</p>}
    {selectedExisting && <p className={styles.notice}>This tournament already has a Fantasy contest. <Link className={styles.textButton} href={`/fantasy/${selectedExisting.id}#admin`}>Manage {selectedExisting.name} →</Link></p>}
    {existing.length > 0 && <section className={styles.stack} aria-label="Your managed contests"><div><p className={styles.kicker}>Your control room</p><h2 className={styles.sectionTitle}>Manage existing contests</h2><p className={styles.sectionCopy}>Edit draft settings, prepare rounds, cancel a contest or delete any contest instantly.</p></div><div className={styles.grid}>{existing.map(contest => <FcPanel className={styles.panel} key={contest.id}><div className={styles.row}><p className={styles.kicker}>{contest.tournamentName}</p><FcStatusBadge label={contest.status} /></div><h3 className={styles.sectionTitle} style={{ marginTop: 12 }}>{contest.name}</h3><div className={styles.actions} style={{ marginTop: 16 }}><Link href={`/fantasy/${contest.id}#admin`} className={styles.secondary}>Manage contest →</Link><button type="button" className={styles.danger} disabled={busy} onClick={() => { setError(''); setDeleteConfirmName(''); setDeleteTarget({ id: contest.id, name: contest.name }); }}>Delete</button></div></FcPanel>)}</div></section>}
    <FcDialog open={!!deleteTarget} title="Delete fantasy contest?" description={deleteTarget ? `Permanently delete "${deleteTarget.name}", its rounds, squads, and market data? Official tournament fixtures and results stay intact.` : ''}
      confirmLabel={busy ? 'Deleting…' : 'Delete contest'} confirmDisabled={!deleteTarget || deleteConfirmName.trim() !== deleteTarget.name} busy={busy} onCancel={() => { setDeleteTarget(null); setDeleteConfirmName(''); }} onConfirm={() => void forceDeleteContest()} className={styles.guide} destructive>
      {deleteTarget && <label className={styles.field} style={{ marginTop: 16 }}><span>Type the exact name: {deleteTarget.name}</span><input autoComplete="off" value={deleteConfirmName} onChange={event => setDeleteConfirmName(event.target.value)} maxLength={120} /></label>}
      {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 12 }}>{error}</p>}
    </FcDialog>
    {tournaments.length === 0 ? <FcEmptyState title="No new tournament available" description="Each tournament has one Fantasy contest. Manage an existing contest above, or create one when another eligible tournament is available." actionLabel="View fantasy contests" actionHref="/fantasy" icon="shield" /> : <FcPanel className={styles.panel}>
      <h2 className={styles.sectionTitle}>Create a tournament contest</h2><p className={styles.sectionCopy}>Starts as a draft. Pick the tournament, budget, and squad size — everything else uses safe weekly defaults.</p>
      <form className={styles.stack} onSubmit={event => void create(event)} style={{ marginTop: 18, gap: 16 }}>
        <fieldset disabled={busy} className={styles.stack} style={{ gap: 14 }}>
        <label className={styles.field}><span>Official tournament</span><select required value={selected ? tournamentId : ''} onChange={event => { setTournamentId(event.target.value); const tournament = tournaments.find(item => item.id === event.target.value); setSize(tournament?.mode === 'SOLO' ? 5 : 7); }}><option value="">Select a tournament</option>{tournaments.map(tournament => <option value={tournament.id} key={tournament.id}>{tournament.name}</option>)}</select></label>
        <div className={styles.grid}>
          <label className={styles.field}><span>Contest name (optional)</span><input value={name} maxLength={120} onChange={event => setName(event.target.value)} placeholder="Use the tournament’s fantasy name" autoComplete="off" /></label>
          <label className={styles.field}><span>Pick mode</span><select value={selectionMode} onChange={event => setSelectionMode(event.target.value as FantasySelectionMode)}><option value="PLAYERS">Individual players (Dream11 style)</option><option value="REGISTRATIONS">Whole clubs / entries</option></select></label>
          <label className={styles.field}><span>Virtual budget · M</span><input required type="number" min={20} max={1000} value={budget} onChange={event => setBudget(Number(event.target.value))} /></label>
          <label className={styles.field}><span>Default squad size</span><input required type="number" min={2} max={15} value={size} onChange={event => setSize(Number(event.target.value))} /></label>
        </div>
        <p className={styles.defaultsNote}>Defaults: {roundMode === 'CONTINUOUS_WEEKLY' ? 'Weekly auto-scoring' : roundMode === 'PER_MATCHDAY' ? 'Auto per matchday' : 'Manual rounds'} · {free} free transfers (−{penalty} extra){selectionMode === 'PLAYERS' ? ` · Max ${maxPlayersPerClub || '∞'}/club` : ''} · {allowAdmins ? 'Admins can play' : 'Admins excluded'}.</p>
        <details className={styles.collapsiblePanel}>
          <summary>Advanced rules &amp; defaults</summary>
          <div className={styles.stack} style={{ gap: 12, marginTop: 12 }}>
            <div className={styles.grid}>
              {selectionMode === 'PLAYERS' && <label className={styles.field}><span>Max players per club (0 = unlimited)</span><input type="number" min={0} max={10} value={maxPlayersPerClub} onChange={event => setMaxPlayersPerClub(Math.max(0, Math.min(10, Number(event.target.value) || 0)))} /></label>}
              <label className={styles.field}><span>Team change window</span><select value={cadence} onChange={event => setCadence(event.target.value as FantasyTransferCadence)}><option value="WEEKLY">Weekly once (7-day lock)</option><option value="EVERY_5_ROUNDS">Every 5 rounds</option><option value="EVERY_ROUND">Every round</option></select></label>
              <label className={styles.field}><span>Scoring &amp; round mode</span><select value={roundMode} onChange={event => { const next = event.target.value as FantasyRoundMode; setRoundMode(next); if (next === 'CONTINUOUS_WEEKLY') setCadence('WEEKLY'); }}><option value="CONTINUOUS_WEEKLY">Weekly auto-scoring until tournament ends</option><option value="MANUAL">Manual rounds</option><option value="PER_MATCHDAY">Auto-split every matchday</option></select></label>
              <label className={styles.field}><span>Free transfers per window</span><input required type="number" min={0} max={15} value={free} onChange={event => setFree(Number(event.target.value))} /></label>
              <label className={styles.field}><span>Extra transfer deduction · points</span><input required type="number" min={0} max={20} value={penalty} onChange={event => setPenalty(Number(event.target.value))} /></label>
            </div>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowAdmins} onChange={event => setAllowAdmins(event.target.checked)} /><span><strong>Allow organisers &amp; admins to play</strong><small>League owners and tournament admins can join while self-team selection stays blocked.</small></span></label>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowLateJoin} onChange={event => setAllowLateJoin(event.target.checked)} /><span><strong>Allow late joiners in later rounds</strong><small>New managers can still enter after Round 1 locks.</small></span></label>
            <label className={styles.fixtureCheck}><input type="checkbox" checked={allowPreFixtureRounds} onChange={event => setAllowPreFixtureRounds(event.target.checked)} /><span><strong>Open Week 1 squad selection before fixtures</strong><small>Managers can draft from approved registrations before fixtures are drawn.</small></span></label>
          </div>
        </details>
        {error && <p role="alert" className={styles.notice} data-tone="error">{error}</p>}
        <button type="submit" className={styles.button} disabled={busy || !selected} style={{ justifySelf: 'start' }}>{busy ? 'Creating draft…' : 'Create draft contest'}</button>
        </fieldset>
      </form>
    </FcPanel>}
  </div>;
}
