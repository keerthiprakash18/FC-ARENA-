'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { FcEmptyState, FcPageHeader, FcPanel } from '@/components/fc/fc-ui';
import { useFantasy } from '@/components/fantasy/fantasy-boundary';
import { fantasyWrite } from '@/components/fantasy/fantasy-api';
import styles from '@/components/fantasy/fantasy.module.css';

export default function FantasyAdminPage() {
  const { config } = useFantasy();
  const router = useRouter();
  const tournaments = config.manageableTournaments ?? [];
  const [tournamentId, setTournamentId] = useState(tournaments[0]?.id ?? '');
  const [name, setName] = useState('');
  const [budget, setBudget] = useState(100);
  const [size, setSize] = useState(tournaments[0]?.mode === 'SOLO' ? 5 : 3);
  const [free, setFree] = useState(2);
  const [penalty, setPenalty] = useState(4);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => { const requested = new URLSearchParams(window.location.search).get('tournamentId'); const tournament = config.manageableTournaments?.find(item => item.id === requested); if (tournament) { setTournamentId(tournament.id); setSize(tournament.mode === 'SOLO' ? 5 : 3); } }, [config.manageableTournaments]);
  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy || !tournamentId) return;
    setBusy(true); setError('');
    try {
      const result = await fantasyWrite<{ contestId: string }>(`/tournaments/${tournamentId}/contest`, { name: name.trim() || undefined, budget, squadSize: size, freeTransfers: free, transferPenalty: penalty });
      router.push(`/fantasy/${result.contestId}#admin`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to create this fantasy contest.'); setBusy(false); }
  }
  return <div className={styles.stack}>
    <Link href="/fantasy" className={styles.textButton} style={{ justifySelf: 'start' }}>← Arena Fantasy</Link>
    <FcPageHeader eyebrow="Authorised organisers" title="Fantasy Admin Centre" subtitle="Open a new way to follow your tournament. Configure a free contest, then prepare its rounds and verified scoring." />
    {tournaments.length === 0 ? <FcEmptyState title="No eligible tournaments to manage" description="Fantasy contests can be enabled by authorised tournament organisers. Existing contest controls are available from each contest’s Admin centre." actionLabel="View fantasy contests" actionHref="/fantasy" icon="shield" /> : <FcPanel className={styles.panel}>
      <h2 className={styles.sectionTitle}>Create a tournament contest</h2><p className={styles.sectionCopy}>The contest starts as a draft. Review official participants and prices, then configure an opening round. Rules {config.rules.version} and settings freeze when the contest opens.</p>
      <form className={styles.stack} onSubmit={event => void create(event)} style={{ marginTop: 24, gap: 20 }}>
        <label className={styles.field}><span>Official tournament</span><select required value={tournamentId} onChange={event => { setTournamentId(event.target.value); const tournament = tournaments.find(item => item.id === event.target.value); setSize(tournament?.mode === 'SOLO' ? 5 : 3); }}><option value="">Select a tournament</option>{tournaments.map(tournament => <option value={tournament.id} key={tournament.id}>{tournament.name}</option>)}</select></label>
        <label className={styles.field}><span>Contest name (optional)</span><input value={name} maxLength={80} onChange={event => setName(event.target.value)} placeholder="Use the tournament’s fantasy name" autoComplete="off" /></label>
        <div className={styles.grid}><label className={styles.field}><span>Virtual budget · M</span><input required type="number" min={20} max={1000} value={budget} onChange={event => setBudget(Number(event.target.value))} /></label><label className={styles.field}><span>Default squad size</span><input required type="number" min={2} max={10} value={size} onChange={event => setSize(Number(event.target.value))} /></label><label className={styles.field}><span>Free transfers per round</span><input required type="number" min={0} max={10} value={free} onChange={event => setFree(Number(event.target.value))} /></label><label className={styles.field}><span>Extra transfer deduction · points</span><input required type="number" min={0} max={20} value={penalty} onChange={event => setPenalty(Number(event.target.value))} /></label></div>
        <p className={styles.notice}>Free to play. All budgets and prices are virtual. Points come only from eligible official results. Captain and vice-captain require at least two selections.</p>
        {error && <p role="alert" className={styles.notice} data-tone="error">{error}</p>}
        <button type="submit" className={styles.button} disabled={busy || !tournamentId} style={{ justifySelf: 'start' }}>{busy ? 'Creating draft…' : 'Create draft contest'}</button>
      </form>
    </FcPanel>}
  </div>;
}
