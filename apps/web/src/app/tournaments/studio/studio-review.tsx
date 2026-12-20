'use client';

import Link from 'next/link';
import { useRef, useState } from 'react';
import { FcIcon } from '@/components/fc/fc-icons';
import { authenticatedRequest } from '@/lib/auth-client';
import { Roster } from './draw-studio';
import { entryName, estimate, formats, modes, type Studio } from './studio-model';
import styles from '../cup.module.css';

export function StudioReview({ studio, endpoint, reload, onBack }: {
  studio: Studio; endpoint: string; reload: () => Promise<Studio>; onBack: () => void;
}) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [qualifiers, setQualifiers] = useState<number | ''>(studio.tournament.qualifiersPerGroup ?? 2);
  const [visible, setVisible] = useState(20);
  const lock = useRef(false);
  const { tournament, entries, fixtures, revision } = studio;
  const approved = entries.filter(entry => entry.status === 'APPROVED');
  const pending = entries.length - approved.length;
  const format = tournament.competitionFormat;
  const grouped = tournament.groupMode === 'MULTIPLE_GROUPS';
  const knockout = format === 'SINGLE_ELIMINATION';
  const active = ['ACTIVE', 'COMPLETED', 'CANCELLED'].includes(tournament.status);
  const stageMatches = estimate(tournament, approved);
  const sizes = tournament.groups.map(group => approved.filter(entry => entry.groupId === group.id).length);
  const groupReady = !grouped || (sizes.length >= 2 && Math.min(...sizes) >= 2 && Math.max(...sizes) - Math.min(...sizes) <= 1 && sizes.reduce((sum, count) => sum + count, 0) === approved.length);
  const configured = (!grouped || Boolean(tournament.qualifiersPerGroup)) && (!knockout || Boolean(tournament.playoffQualifiersTotal));
  const blockers = [
    approved.length < 2 && 'Add at least 2 players or teams in Step 2.',
    pending > 0 && 'Approve or reject pending registrations first.',
    approved.some(entry => !entry.valid) && 'Fix incomplete or ineligible entries.',
    !groupReady && 'Complete a balanced group draw.',
    tournament.status === 'REGISTRATION_OPEN' && 'Close registration before starting the tournament.',
  ].filter(Boolean);
  const names = new Map(entries.map(entry => [entry.id, entryName(entry)]));
  const canOneTapStart = !active && blockers.length === 0 && (fixtures.length > 0 || tournament.fixtureMode !== 'MANUAL');

  async function action(label: string, work: () => Promise<unknown>, refresh = true) {
    if (lock.current) return;
    lock.current = true; setBusy(label); setError('');
    try { await work(); if (refresh) await reload(); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Something went wrong. Please retry.'); }
    finally { lock.current = false; setBusy(''); }
  }

  async function saveQualification() {
    await authenticatedRequest(endpoint + '/wizard/qualification', {
      method: 'PATCH', body: JSON.stringify({
        playoffFormat: 'GLOBAL_SEEDED', playoffSource: 'AUTO', playoffSeedingBasis: 'AUTO',
        ...(grouped ? { qualifiersPerGroup: Number(qualifiers) } : { playoffQualifiersTotal: approved.length }),
        avoidSameGroupEarly: grouped,
      }),
    });
  }

  async function oneTapStart() {
    if (lock.current) return;
    lock.current = true;
    setError('');
    try {
      let currentRevision = revision;
      if (!configured && (grouped || knockout)) {
        setBusy('Setting qualification rules…');
        await saveQualification();
        const afterQual = await reload();
        currentRevision = afterQual.revision;
      }
      if (!fixtures.length && tournament.fixtureMode !== 'MANUAL') {
        setBusy('Generating match schedule…');
        await authenticatedRequest(endpoint + '/wizard/fixture-preview/generate', { method: 'POST', body: '{}' });
        const afterGen = await reload();
        currentRevision = afterGen.revision;
      }
      setBusy('Starting tournament…');
      await authenticatedRequest(endpoint + '/studio/publish', {
        method: 'POST', body: JSON.stringify({ revision: currentRevision, confirmed: true }),
      });
      await reload();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Unable to start tournament. Please retry.');
    } finally {
      lock.current = false;
      setBusy('');
    }
  }

  return <div className={styles.formStack}>
    <div className={styles.reviewStats}>
      <div><span>Format</span><strong>{formats[format]}</strong></div>
      <div><span>{modes[tournament.mode].label} entries</span><strong>{approved.length} / {tournament.maxEntries}</strong></div>
      <div><span>{grouped ? 'Group matches' : 'Matches'}</span><strong>{fixtures.length || stageMatches || 'Auto'}</strong></div>
    </div>

    {error && <p className={styles.error} role="alert">{error}</p>}

    {active ? (
      <div className={styles.publishBox} role="status">
        <h3>{tournament.status === 'ACTIVE' ? 'Tournament is live!' : 'Tournament is ' + tournament.status.toLowerCase() + '.'}</h3>
        <p className={styles.muted}>Players can now see the schedule and start playing.</p>
        <div className={styles.inlineActions}>
          <Link href={endpoint} className={styles.goldButton}>Open tournament →</Link>
          <Link href={endpoint + '/fixtures'} className={styles.subButton}>Set match dates</Link>
        </div>
      </div>
    ) : (
      <>
        {blockers.length > 0 && (
          <ul className={styles.checklist}>{blockers.map(text => <li key={String(text)}>{text}</li>)}</ul>
        )}
        <div className={styles.inlineActions}>
          {pending > 0 && <Link href={endpoint + '/registration'} className={styles.subButton}>Review pending registrations</Link>}
          {tournament.status === 'REGISTRATION_OPEN' && (
            <button type="button" className={styles.subButton} disabled={Boolean(busy)}
              onClick={() => void action('Closing registration…', () => authenticatedRequest(endpoint + '/close-registration', { method: 'POST' }))}>
              Close registration
            </button>
          )}
        </div>

        {canOneTapStart && (
          <div className={styles.publishBox}>
            <p className="text-sm font-semibold">
              {fixtures.length
                ? `All ${fixtures.length} matches are ready. Tap below to go live.`
                : 'Tap below to automatically create the match schedule and start.'}
            </p>
            <button
              type="button"
              className={styles.goldButton}
              disabled={Boolean(busy)}
              onClick={() => void oneTapStart()}
            >
              <FcIcon name="check" /> {busy || 'Start Tournament'}
            </button>
          </div>
        )}

        <Roster entries={entries} groups={tournament.groups} duo={tournament.mode === 'DUO'} />

        <details className={styles.formatList} open={fixtures.length > 0 && fixtures.length <= 16 ? true : undefined}>
          <summary>{fixtures.length ? `Preview matches (${fixtures.length})` : 'Preview matches before starting'}</summary>
          <div className={`${styles.formStack} pb-3`}>
            {fixtures.length ? (
              <>
                <ol className={styles.fixtures}>{fixtures.slice(0, visible).map(fixture => (
                  <li key={fixture.id}><small>{fixture.roundName}</small><span>
                    {names.get(fixture.homeRegistrationId ?? '') ?? 'To be decided'} <b>vs</b> {names.get(fixture.awayRegistrationId ?? '') ?? 'To be decided'}
                  </span></li>
                ))}</ol>
                {fixtures.length > visible && (
                  <button className={styles.subButton} type="button" onClick={() => setVisible(count => count + 40)}>Show more matches</button>
                )}
              </>
            ) : (
              <p className={styles.muted}>Generate a preview first if you want to check every pairing before going live.</p>
            )}
            <div className={styles.inlineActions}>
              {tournament.fixtureMode !== 'MANUAL' && !fixtures.length && (
                <button className={styles.subButton} type="button"
                  disabled={Boolean(busy) || Boolean(blockers.length)}
                  onClick={() => void action('Generating match preview…', async () => {
                    if (!configured && (grouped || knockout)) await saveQualification();
                    await authenticatedRequest(endpoint + '/wizard/fixture-preview/generate', { method: 'POST', body: '{}' });
                  })}>
                  Generate preview
                </button>
              )}
              <Link className={styles.subButton} href={endpoint + '/wizard/fixture-preview'}>Edit matches</Link>
            </div>
          </div>
        </details>

        <details className={styles.formatList}>
          <summary>Advanced options</summary>
          <div className={`${styles.formStack} pb-3`}>
            {['DUO', 'TEAM'].includes(tournament.mode) && (
              <div className={styles.notice} role="note">
                <strong>{tournament.duoAggregateEnabled ? `Aggregate ${tournament.mode === 'TEAM' ? 'Team' : 'Duo'} scoring` : `Legacy ${tournament.mode === 'TEAM' ? 'Team' : 'Duo'} scoring`}</strong>
                <p>{tournament.duoAggregateEnabled
                  ? tournament.mode === 'DUO' && tournament.duoGamesPerFixture === 4
                    ? 'Each player faces both opponents. Enter all four scores and add the goals on each side to decide the team result.'
                    : `Each ${tournament.mode === 'TEAM' ? 'team' : 'Duo'} contains ${tournament.teamSize} players. Combined goals decide the match winner.`
                  : 'This existing tournament retains its original scoring rules.'}</p>
              </div>
            )}
            {(grouped || knockout || format === 'ELITE_CUP' || format === 'UCL_CUP') && (
              <section className={styles.reviewPart}>
                <h3>Qualification</h3>
                {!configured && (grouped || knockout) && (
                  <form className={styles.formStack} onSubmit={event => {
                    event.preventDefault(); void action('Saving qualification…', saveQualification);
                  }}>
                    {grouped && (
                      <label>Qualifiers per group
                        <input type="number" required min={1} max={Math.max(1, Math.min(64, ...sizes))} value={qualifiers}
                          onChange={event => setQualifiers(event.target.value ? Number(event.target.value) : '')} />
                      </label>
                    )}
                    <button className={styles.subButton} type="submit" disabled={Boolean(busy) || Boolean(blockers.length)}>Save qualification</button>
                  </form>
                )}
                <Link className={styles.subButton} href={endpoint + '/wizard/qualification'}>Advanced qualification</Link>
              </section>
            )}
            {['DUO', 'TEAM'].includes(tournament.mode) && approved.length > 0 && (
              <Link href={endpoint + '/teams#tournament-teams'} className={styles.subButton}>
                Assign clubs to {tournament.mode === 'DUO' ? 'Duo ' : ''}teams
              </Link>
            )}
          </div>
        </details>
      </>
    )}

    <div className={styles.footerActions}>
      <button type="button" className={styles.subButton} onClick={onBack} disabled={Boolean(busy)}>Back</button>
      <button type="button" className={styles.subButton} onClick={() => void action('Refreshing…', reload, false)} disabled={Boolean(busy)}>Refresh</button>
    </div>
    {busy && <p className={styles.notice} role="status">{busy}</p>}
  </div>;
}
