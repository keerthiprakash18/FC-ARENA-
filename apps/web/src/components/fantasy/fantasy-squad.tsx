'use client';

import { useEffect, useState } from 'react';
import { FcCrest, FcPanel } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FantasyMarket } from './fantasy-market';
import { FantasyManagerCard } from './fantasy-manager-card';
import { useFantasy } from './fantasy-boundary';
import { cadenceLabel, fantasyCountdown, fantasyDate, fantasyPoints, fantasyWrite, type FantasyContestDetail, type FantasyMarketAsset, type FantasyRoundView, type FantasySquadView, type SquadInput } from './fantasy-api';
import styles from './fantasy.module.css';

interface SquadPreview { budgetUsed: number; transfersUsed: number; freeTransfersRemaining: number; transferPenalty: number; outgoingAssetIds: string[]; incomingAssetIds: string[] }
export function FantasySquad({ detail, round, onSaved }: { detail: FantasyContestDetail; round: FantasyRoundView; onSaved: () => Promise<unknown> }) {
  const { user } = useFantasy();
  const current = detail.myEntry?.squads.find(squad => squad.roundId === round.id);
  const previous = detail.myEntry?.squads.filter(squad => (detail.rounds.find(item => item.id === squad.roundId)?.number ?? Infinity) < round.number)
    .sort((a, b) => (detail.rounds.find(item => item.id === b.roundId)?.number ?? 0) - (detail.rounds.find(item => item.id === a.roundId)?.number ?? 0))[0];
  const initial = current ?? (round.status === 'OPEN' ? previous : undefined);
  const [ids, setIds] = useState<string[]>(initial?.assetIds.slice(0, round.squadSize) ?? []);
  const [captain, setCaptain] = useState(initial?.captainAssetId ?? '');
  const [vice, setVice] = useState(initial?.viceCaptainAssetId ?? '');
  const [name, setName] = useState(detail.myEntry?.name ?? '');
  const [now, setNow] = useState(() => Date.now());
  const [error, setError] = useState('');
  const [saved, setSaved] = useState('');
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<SquadPreview | null>(null);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  const locked = round.status !== 'OPEN' || detail.contest.status !== 'OPEN' || new Date(round.deadlineAt).getTime() <= now || current?.locked === true;
  const eligible = detail.permissions.canJoin;
  const windowInfo = detail.transferWindow;
  const windowLocked = !locked && eligible && !!windowInfo && !windowInfo.allowed;
  const baselineIds = previous?.assetIds ?? current?.assetIds ?? [];
  const countdown = windowInfo?.nextChangeAt ? fantasyCountdown(windowInfo.nextChangeAt, now) : null;
  const visibleIds = locked && !current ? [] : ids;
  const selected = visibleIds.map(id => detail.market.find(asset => asset.id === id)).filter((asset): asset is FantasyMarketAsset => !!asset);
  const spent = locked ? current?.budgetUsed ?? 0 : selected.reduce((total, asset) => total + asset.price, 0);
  const unavailable = selected.some(asset => !asset.selectable);
  const valid = eligible && !locked && (!windowLocked || windowInfo?.emergencyOnly || !unavailable) && ids.length === round.squadSize && selected.length === ids.length && spent <= detail.contest.budget &&
    ids.includes(captain) && ids.includes(vice) && captain !== vice && name.trim().length >= 3 && !unavailable;
  const selectionLabel = detail.rules.selectionMode === 'PLAYERS' ? 'player' : detail.contest.mode === 'SOLO' ? 'player' : detail.contest.mode === 'DUO' ? 'partnership' : 'team';
  const input: SquadInput = { roundId: round.id, name: name.trim(), assetIds: ids, captainAssetId: captain, viceCaptainAssetId: vice, expectedRevision: current?.revision ?? 0 };
  const changed = !!current && (name.trim() !== detail.myEntry?.name || captain !== current.captainAssetId || vice !== current.viceCaptainAssetId || ids.join(',') !== current.assetIds.join(','));
  const selectionName = (id: string) => locked ? current?.picks.find(pick => pick.assetId === id)?.name : detail.market.find(asset => asset.id === id)?.name;
  function toggle(asset: FantasyMarketAsset) {
    setError(''); setSaved(''); setPreview(null);
    if (windowLocked && baselineIds.includes(asset.id) && asset.selectable) {
      setError(windowInfo?.reason ?? 'Your weekly locked picks cannot be removed right now.');
      return;
    }
    if (windowLocked && !windowInfo?.emergencyOnly) {
      setError(windowInfo?.reason ?? 'Team changes are locked for this cycle.');
      return;
    }
    if (ids.includes(asset.id)) { setIds(ids.filter(id => id !== asset.id)); if (captain === asset.id) setCaptain(''); if (vice === asset.id) setVice(''); }
    else if (ids.length < round.squadSize && asset.selectable && spent + asset.price <= detail.contest.budget) setIds([...ids, asset.id]);
  }
  function setArmband(id: string, role: 'captain' | 'vice') {
    if (windowLocked && !windowInfo?.emergencyOnly) {
      setError(windowInfo?.reason ?? 'Captain and vice-captain stay locked until the next change window.');
      return;
    }
    setSaved(''); setPreview(null);
    if (role === 'captain') { setCaptain(id); if (vice === id) setVice(captain); }
    else { setVice(id); if (captain === id) setCaptain(vice); }
  }
  async function review() {
    if (!valid || busy) return;
    setBusy(true); setError('');
    try { setPreview(await fantasyWrite<SquadPreview>(`/contests/${detail.contest.id}/squad/preview`, input)); }
    catch (caught) { setError(caught instanceof Error ? caught.message : 'Unable to review your squad. Please retry.'); }
    finally { setBusy(false); }
  }
  async function save() {
    if (!valid || busy) return;
    setBusy(true); setError('');
    try {
      const result = await fantasyWrite<{ squad: FantasySquadView }>(`/contests/${detail.contest.id}/squad`, input, 'PUT');
      setPreview(null); setSaved(`Squad saved for ${round.name}. ${fantasyPoints(result.squad.points)} points so far.`);
      await onSaved();
    } catch (caught) { setPreview(null); setError(caught instanceof Error ? caught.message : 'Unable to save your squad. Please retry.'); }
    finally { setBusy(false); }
  }
  return <div className={styles.stack}>
    {!locked && eligible && <section className={styles.dreamBar} aria-label="Team selection progress">
      <div className={styles.row}><div><span className={styles.dreamBarKicker}>BUILD YOUR TEAM</span><strong>{visibleIds.length} / {round.squadSize} Picks</strong></div><div className={styles.dreamCredits}><span>Credits Left</span><strong>{detail.contest.budget - spent}M</strong></div></div>
      <div className={styles.dreamSegments} aria-hidden="true">{Array.from({ length: round.squadSize }, (_, idx) => <span key={idx} data-filled={idx < visibleIds.length} />)}</div>
    </section>}
    <div className={styles.workspace}>
    <div className={styles.squadColumn} id="dream-pitch-stage">
      <div className={styles.deadline} data-expired={locked}><div><strong>{round.name}</strong><p>{locked ? 'Selections locked' : 'Selection deadline'}</p></div><span>{fantasyDate(round.deadlineAt)}</span></div>
      {windowInfo && eligible && !locked && <div className={styles.windowBanner} data-locked={windowLocked} data-emergency={windowInfo.emergencyOnly}>
        <div><strong>{cadenceLabel(windowInfo.cadence)}</strong><p>{windowLocked ? windowInfo.reason : detail.myEntry ? 'Transfer window open · Make your weekly squad adjustments before deadline.' : 'Set your starting squad · Your picks lock once this round starts.'}</p></div>
        {windowLocked && <span className={styles.windowPill}>{countdown ?? (windowInfo.nextChangeRoundNumber ? `Round ${windowInfo.nextChangeRoundNumber}` : 'Locked')}</span>}
      </div>}
      {(eligible || detail.myEntry) && <FantasyManagerCard managerName={user.player?.identity?.inGameName || user.fullName} imageUrl={user.player?.profileImageUrl}
        squadName={name.trim()} roundName={round.name} status={locked ? current ? 'Locked' : 'No squad saved' : current ? changed ? 'Unsaved changes' : 'Saved' : 'Draft'}
        points={current?.points ?? null} totalPoints={detail.myEntry?.totalPoints ?? null} captainName={selectionName(captain)} viceCaptainName={selectionName(vice)} />}
      <FcPanel className={styles.panel}>
        <div className={styles.row}><h2 className={styles.sectionTitle}>{current ? 'My squad' : locked ? 'No saved squad for this round' : previous ? 'Prepare next round' : 'Build your first squad'}</h2><span className={styles.muted}>{visibleIds.length} / {round.squadSize} picks</span></div>
        {!locked && <p className={styles.sectionCopy}>{previous && !current ? 'Your previous picks are carried into this draft. Review their availability and save for the new round.' : `Pick ${round.squadSize} ${selectionLabel}${round.squadSize === 1 ? '' : 's'} below, then tap C (2×) & VC on your pitch cards.`}</p>}
        <div className={styles.budget}><span>Virtual budget remaining</span><strong>{detail.contest.budget - spent}M <small className={styles.muted}>/ {detail.contest.budget}M</small></strong></div>
        <div className={styles.budgetTrack} aria-hidden="true"><span style={{ transform: `scaleX(${Math.min(1, spent / detail.contest.budget)})` }} /></div>
        <div className={styles.pitchHeading}><span>STARTING SQUAD · PITCH VIEW</span><span>C = 2× · VC = Cover</span></div>
        <div className={styles.pitch} aria-label="Your fantasy selections">{Array.from({ length: round.squadSize }, (_, index) => {
          const id = visibleIds[index]; const asset = selected.find(item => item.id === id);
          const pick = current?.picks.find(item => item.assetId === id);
          const pickName = locked ? pick?.name ?? asset?.name : asset?.name;
          const pickPrice = locked ? pick?.price ?? asset?.price : asset?.price;
          return <div className={styles.pick} key={id ?? `empty-${index}`} data-captain={!!id && captain === id} data-vice={!!id && vice === id}>
            <div className={styles.pickFace}>
            <span className={styles.pickRole}>{id && captain === id ? 'CAPTAIN · 2×' : id && vice === id ? 'VICE-CAPTAIN' : selectionLabel}</span>
            {pickName ? <FcCrest name={pickName} imageUrl={asset?.imageUrl ?? asset?.clubLogoUrl} size="lg" /> : locked ? <span className={styles.emptySlot} aria-hidden="true">—</span> : <a href="#fantasy-market" className={styles.emptySlot} aria-label={`Choose ${selectionLabel} ${index + 1}`}><FcIcon name="plus" size={22} /></a>}
            <span className={styles.pickName}>{pickName ?? `Pick ${index + 1}`}</span>
            <span className={styles.pickPrice}>{pickPrice !== undefined ? `${pickPrice}M` : 'Your next selection'}</span>
            {asset?.clubName && <span className={styles.pickFixture}>{asset.clubName}</span>}
            {asset?.upcomingOpponent && <span className={styles.pickFixture}>vs {asset.upcomingOpponent}</span>}
            </div>
            {asset && <div className={styles.armbands}><button type="button" disabled={locked || (windowLocked && !windowInfo?.emergencyOnly)} aria-label={`C 2× · Make ${asset.name} captain`} aria-pressed={captain === id} onClick={() => setArmband(id, 'captain')}>C {captain === id ? '2×' : ''}</button><button type="button" disabled={locked || (windowLocked && !windowInfo?.emergencyOnly)} aria-label={`VC · Make ${asset.name} vice-captain`} aria-pressed={vice === id} onClick={() => setArmband(id, 'vice')}>VC</button>{!locked && (!windowLocked || !asset.selectable || !baselineIds.includes(id)) && <button type="button" aria-label={`Remove ${asset.name}`} onClick={() => toggle(asset)}>×</button>}</div>}
          </div>;
        })}</div>
        {!locked && <div className={styles.stack} style={{ marginTop: 20, gap: 16 }}>
          <label className={styles.field}><span>Squad name</span><input name="squad-name" value={name} onChange={event => { setName(event.target.value); setSaved(''); }} placeholder="Give your squad a name" minLength={3} maxLength={40} autoComplete="off" /></label>
          <ul className={styles.checklist}><li data-done={ids.length === round.squadSize}><FcIcon name={ids.length === round.squadSize ? 'check' : 'team'} size={16} />{round.squadSize} picks within {detail.contest.budget}M</li><li data-done={!!captain && !!vice && captain !== vice}><FcIcon name={captain && vice && captain !== vice ? 'check' : 'award'} size={16} />Captain and a different vice-captain</li><li data-done={name.trim().length >= 3}><FcIcon name={name.trim().length >= 3 ? 'check' : 'document'} size={16} />Squad name · at least 3 characters</li></ul>
          <button type="button" disabled={!valid || busy} className={styles.button} onClick={() => void review()}>{busy ? 'Reviewing…' : current ? 'Review changes' : 'Review & save squad'}<FcIcon name="chevronRight" size={18} /></button>
          <p className={styles.finePrint}>{current ? `${current.freeTransfersRemaining} free transfers remaining.` : previous ? `${detail.freeTransfers} free transfers for this round.` : 'Your first squad is free.'} Additional transfers cost {detail.transferPenalty} points each. Review the exact deduction before saving.</p>
        </div>}
        {locked && <p className={styles.notice} style={{ marginTop: 18 }}><FcIcon name="lock" size={16} /> Your saved selections are fixed for this round. Follow verified results in Points & matches.</p>}
        {!eligible && <p className={styles.notice} style={{ marginTop: 16 }}>{detail.permissions.joinBlockedReason ?? 'You cannot join this contest at the moment.'}</p>}
        {unavailable && !locked && <p className={styles.notice} style={{ marginTop: 16 }}>Replace unavailable entries before saving this round.</p>}
        {error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 16 }}>{error}</p>}
        {saved && <p role="status" className={styles.notice} data-tone="success" style={{ marginTop: 16 }}>{saved}</p>}
      </FcPanel>
    </div>
    <div className={styles.marketCol}>
      <FantasyMarket assets={detail.market} selected={visibleIds} onToggle={toggle} locked={locked || !eligible || (windowLocked && !windowInfo?.emergencyOnly)} remainingBudget={detail.contest.budget - spent} squadFull={visibleIds.length >= round.squadSize} selectionLabel={selectionLabel} />
      {!locked && eligible && <div className={styles.dreamBottomBar}>
        <a href="#dream-pitch-stage" className={styles.secondary}>Preview pitch</a>
        <a href="#dream-pitch-stage" className={styles.button} aria-disabled={visibleIds.length < round.squadSize}>{visibleIds.length < round.squadSize ? `Pick ${round.squadSize - visibleIds.length} more` : 'Next (C / VC) →'}</a>
      </div>}
    </div>
    </div>
    <FcDialog open={!!preview} title="Ready for the round?" description={`${name.trim()} · ${round.name}. Check your selections and transfer cost, then save before the deadline.`}
      confirmLabel={busy ? 'Saving…' : 'Save squad'} busy={busy} confirmDisabled={!valid} onCancel={() => setPreview(null)} onConfirm={() => void save()} className={styles.guide}>
      <div className={styles.stack} style={{ marginTop: 20, gap: 14 }}>
        <p className={styles.notice}>{selected.map(asset => `${asset.name}${asset.id === captain ? ' (C)' : asset.id === vice ? ' (VC)' : ''}`).join(' · ')}</p>
        <dl className={styles.metrics}><div className={styles.metric}><dt>Squad value</dt><dd>{preview?.budgetUsed ?? spent}M</dd></div><div className={styles.metric}><dt>Transfers</dt><dd>{preview?.incomingAssetIds.length ?? 0}</dd></div><div className={styles.metric}><dt>Points deduction</dt><dd>{preview?.transferPenalty ? `−${fantasyPoints(preview.transferPenalty)}` : '0'}</dd></div></dl>
        <p className={styles.finePrint}>Your squad remains editable until {fantasyDate(round.deadlineAt)}. If another save or the deadline changes eligibility, the server will ask you to reload.</p>
      </div>
    </FcDialog>
  </div>;
}
