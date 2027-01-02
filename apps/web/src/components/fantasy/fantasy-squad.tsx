'use client';

import { useEffect, useMemo, useState } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import type { ApiData, PlayerExperience } from '@/lib/player-experience';
import { FcCrest, FcPanel } from '@/components/fc/fc-ui';
import { FcIcon } from '@/components/fc/fc-icons';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FantasyMarket } from './fantasy-market';
import { FantasyManagerCard } from './fantasy-manager-card';
import { useFantasy } from './fantasy-boundary';
import { cadenceLabel, fantasyCountdown, fantasyDate, fantasyPoints, fantasyWrite, type FantasyContestDetail, type FantasyFormation, type FantasyMarketAsset, type FantasyPosition, type FantasyRoundView, type FantasySquadView, type SquadInput } from './fantasy-api';
import styles from './fantasy.module.css';

const POSITIONS: readonly FantasyPosition[] = ['GK', 'DEF', 'MID', 'FWD'];
const POSITION_TITLES: Record<FantasyPosition, string> = { GK: 'Goalkeeper (GK)', DEF: 'Defenders (DEF)', MID: 'Midfielders (MID)', FWD: 'Forwards (FWD)' };

function buildDefaultCounts(size: number, formation: FantasyFormation): Record<FantasyPosition, number> {
  const counts: Record<FantasyPosition, number> = {
    GK: Math.min(formation.GK.min, size),
    DEF: Math.min(formation.DEF.min, size),
    MID: Math.min(formation.MID.min, size),
    FWD: Math.min(formation.FWD.min, size),
  };
  let remaining = size - (counts.GK + counts.DEF + counts.MID + counts.FWD);
  const order: FantasyPosition[] = ['DEF', 'MID', 'FWD', 'GK'];
  let guard = 0;
  while (remaining > 0 && guard < 40) {
    const pos = order[guard % order.length];
    guard++;
    if (counts[pos] < formation[pos].max) {
      counts[pos]++;
      remaining--;
    }
  }
  return counts;
}

function buildFormationPresets(size: number, formation: FantasyFormation) {
  const out: Array<{ key: string; label: string; counts: Record<FantasyPosition, number>; spread: number }> = [];
  for (let gk = formation.GK.min; gk <= formation.GK.max; gk++) {
    for (let def = formation.DEF.min; def <= formation.DEF.max; def++) {
      for (let mid = formation.MID.min; mid <= formation.MID.max; mid++) {
        const fwd = size - gk - def - mid;
        if (fwd >= formation.FWD.min && fwd <= formation.FWD.max) {
          const counts = { GK: gk, DEF: def, MID: mid, FWD: fwd };
          const spread = Math.max(def, mid, fwd) - Math.min(def, mid, fwd);
          out.push({ key: `${gk}-${def}-${mid}-${fwd}`, label: `${gk}-${def}-${mid}-${fwd}`, counts, spread });
        }
      }
    }
  }
  return out.sort((a, b) => a.spread - b.spread || b.counts.DEF - a.counts.DEF || b.counts.MID - a.counts.MID);
}

interface SquadPreview { budgetUsed: number; transfersUsed: number; freeTransfersRemaining: number; transferPenalty: number; outgoingAssetIds: string[]; incomingAssetIds: string[] }
export function FantasySquad({ detail, round, onSaved, onRefresh }: { detail: FantasyContestDetail; round: FantasyRoundView; onSaved: () => Promise<unknown>; onRefresh?: () => Promise<unknown> }) {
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
  const [posFilter, setPosFilter] = useState<'ALL' | FantasyPosition>('ALL');
  const [focusAssetId, setFocusAssetId] = useState<string | null>(null);
  const [pitchTheme, setPitchTheme] = useState<string>('CLASSIC');
  useEffect(() => {
    let active = true;
    authenticatedRequest<ApiData<PlayerExperience>>('/experience/me')
      .then((res) => {
        if (active && res.data?.cosmetics?.pitchTheme) setPitchTheme(res.data.cosmetics.pitchTheme);
      })
      .catch(() => {});
    return () => { active = false; };
  }, []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  const locked = round.status !== 'OPEN' || detail.contest.status !== 'OPEN' || new Date(round.deadlineAt).getTime() <= now || current?.locked === true;
  const eligible = detail.permissions.canJoin;
  const windowInfo = detail.transferWindow;
  const windowLocked = !locked && eligible && !!windowInfo && !windowInfo.allowed;
  const baselineIds = previous?.assetIds ?? current?.assetIds ?? [];
  const countdown = windowInfo?.nextChangeAt ? fantasyCountdown(windowInfo.nextChangeAt, now) : null;
  const deadlineCountdown = fantasyCountdown(round.deadlineAt, now);
  const fixed24h = detail.rules.autoCreateRounds === 'CONTINUOUS_WEEKLY' && detail.rules.weeklyWindowMode === 'FIXED_24H';
  const visibleIds = locked && !current ? [] : ids;
  const selected = visibleIds.map(id => detail.market.find(asset => asset.id === id)).filter((asset): asset is FantasyMarketAsset => !!asset);
  const missingPicks = visibleIds
    .filter(id => !detail.market.some(asset => asset.id === id))
    .map(id => {
      const stored = current?.picks.find(p => p.assetId === id) ?? previous?.picks.find(p => p.assetId === id);
      return { assetId: id, name: stored?.name ?? 'Unavailable player', price: stored?.price ?? 0 };
    });
  const missingSpent = missingPicks.reduce((sum, p) => sum + p.price, 0);
  const roundById = useMemo(() => new Map(detail.rounds.map(item => [item.id, item])), [detail.rounds]);
  const mySquadsOrdered = useMemo(
    () => [...(detail.myEntry?.squads ?? [])].sort((a, b) => (roundById.get(a.roundId)?.number ?? 0) - (roundById.get(b.roundId)?.number ?? 0)),
    [detail.myEntry?.squads, roundById],
  );
  const ownedPriceByAsset = useMemo(() => {
    const map = new Map<string, number>();
    for (const squad of mySquadsOrdered) {
      const rndNum = roundById.get(squad.roundId)?.number ?? Infinity;
      if (rndNum > round.number) continue;
      const pickIds = new Set(squad.picks.map(p => p.assetId));
      for (const key of map.keys()) {
        if (!pickIds.has(key)) map.delete(key);
      }
      for (const pick of squad.picks) {
        if (!map.has(pick.assetId)) map.set(pick.assetId, pick.price);
      }
    }
    return map;
  }, [mySquadsOrdered, roundById, round.number]);
  const effectivePrice = (asset: FantasyMarketAsset) => ownedPriceByAsset.has(asset.id)
    ? Math.min(asset.price, ownedPriceByAsset.get(asset.id)!)
    : asset.price;
  const marketValue = selected.reduce((total, asset) => total + asset.price, 0) + missingSpent;
  const spent = locked ? current?.budgetUsed ?? 0 : selected.reduce((total, asset) => total + effectivePrice(asset), 0) + missingSpent;
  const unavailable = selected.some(asset => !asset.selectable) || missingPicks.length > 0;
  const isPlayersMode = detail.rules.selectionMode === 'PLAYERS';
  const marketAssets = useMemo(
    () => detail.market.map(asset => {
      const eff = ownedPriceByAsset.has(asset.id) ? Math.min(asset.price, ownedPriceByAsset.get(asset.id)!) : asset.price;
      return eff !== asset.price ? { ...asset, price: eff } : asset;
    }),
    [detail.market, ownedPriceByAsset],
  );
  const lineByAsset = new Map((current?.breakdown ?? []).map(line => [line.assetId, line]));
  const scoredCardsAvailable = Boolean(current && (locked || (current.breakdown.some(line => line.appearances > 0 || line.points !== 0))));
  const hasRoundScoreData = (squad: FantasySquadView) => squad.breakdown.length > 0 && (squad.locked || roundById.get(squad.roundId)?.status !== 'OPEN' || squad.breakdown.some(line => line.appearances > 0 || line.points !== 0));
  const activeHistoryAllowed = !locked || !!current;
  const totalByAsset = new Map<string, number>();
  const historyByAsset = new Map<string, Array<{ roundId: string; roundName: string; roundNumber: number; line: FantasySquadView['breakdown'][number] }>>();
  if (activeHistoryAllowed) {
    for (const squad of mySquadsOrdered) {
      if (!hasRoundScoreData(squad)) continue;
      const meta = roundById.get(squad.roundId);
      for (const line of squad.breakdown) {
        totalByAsset.set(line.assetId, (totalByAsset.get(line.assetId) ?? 0) + line.points);
        const list = historyByAsset.get(line.assetId) ?? [];
        list.push({ roundId: squad.roundId, roundName: meta?.name ?? 'Round', roundNumber: meta?.number ?? 0, line });
        historyByAsset.set(line.assetId, list);
      }
    }
  }
  const latestScoredSquad = activeHistoryAllowed ? [...mySquadsOrdered].reverse().find(hasRoundScoreData) : undefined;
  const breakdownSquad = current && hasRoundScoreData(current) ? current : latestScoredSquad;
  const breakdownRound = breakdownSquad ? roundById.get(breakdownSquad.roundId) : undefined;
  const breakdownAssetIds = breakdownSquad
    ? Array.from(new Set([...(current ? visibleIds : []), ...breakdownSquad.breakdown.map(line => line.assetId)]))
    : activeHistoryAllowed && totalByAsset.size > 0
      ? visibleIds.filter(id => totalByAsset.has(id))
      : [];
  const formation = isPlayersMode ? (detail.formation ?? null) : null;
  const maxPerClub = isPlayersMode ? (detail.maxPlayersPerClub ?? null) : null;
  const [customCounts, setCustomCounts] = useState<Record<FantasyPosition, number>>(() => {
    if (!formation) return { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    const counts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    for (const id of (initial?.assetIds.slice(0, round.squadSize) ?? [])) {
      const pos = detail.market.find(a => a.id === id)?.position;
      if (pos) counts[pos]++;
    }
    const sum = counts.GK + counts.DEF + counts.MID + counts.FWD;
    const okInitial = sum === round.squadSize && POSITIONS.every(p => counts[p] >= formation[p].min && counts[p] <= formation[p].max);
    return okInitial ? counts : buildDefaultCounts(round.squadSize, formation);
  });
  const roleCounts: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
  const clubCounts = new Map<string, number>();
  for (const asset of selected) {
    if (asset.position) roleCounts[asset.position]++;
    clubCounts.set(asset.registrationId, (clubCounts.get(asset.registrationId) ?? 0) + 1);
  }
  const clubCapValid = !maxPerClub || [...clubCounts.values()].every(count => count <= maxPerClub);
  const targetCounts: Record<FantasyPosition, number> = (() => {
    if (!formation) return { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    const totalCustom = customCounts.GK + customCounts.DEF + customCounts.MID + customCounts.FWD;
    const validCustom = totalCustom === round.squadSize && POSITIONS.every(p => customCounts[p] >= formation[p].min && customCounts[p] <= formation[p].max);
    return validCustom ? customCounts : buildDefaultCounts(round.squadSize, formation);
  })();
  const presets = formation ? buildFormationPresets(round.squadSize, formation) : [];
  const formationKey = formation ? `${targetCounts.GK}-${targetCounts.DEF}-${targetCounts.MID}-${targetCounts.FWD}` : '';
  const positionValid = !formation || POSITIONS.every(pos => roleCounts[pos] >= formation[pos].min && roleCounts[pos] <= formation[pos].max);
  const lockedUnavailableIds = new Set(
    (previous?.picks ?? current?.picks ?? [])
      .filter(p => {
        const m = detail.market.find(a => a.id === p.assetId);
        return !m || !m.selectable;
      })
      .map(p => p.assetId),
  );
  const healthyBaselinePicks = (previous?.picks ?? []).filter(p => !lockedUnavailableIds.has(p.assetId));
  const healthyBaselineIds = new Set(healthyBaselinePicks.map(p => p.assetId));
  const healthyBaselineCost = healthyBaselinePicks.reduce((sum, p) => {
    const m = detail.market.find(a => a.id === p.assetId);
    return sum + (m ? effectivePrice(m) : p.price);
  }, 0);
  const candidateReplacementPrices = detail.market
    .filter(asset => asset.selectable && !healthyBaselineIds.has(asset.id))
    .map(asset => effectivePrice(asset))
    .sort((a, b) => a - b);
  const neededSlots = Math.max(0, round.squadSize - healthyBaselinePicks.length);
  const cheapestReplacement = candidateReplacementPrices[0] ?? Infinity;
  const minCompletionCost = candidateReplacementPrices.length >= neededSlots
    ? healthyBaselineCost + candidateReplacementPrices.slice(0, neededSlots).reduce((sum, price) => sum + price, 0)
    : Infinity;
  const hasMissingEmergency = missingPicks.length > 0 || lockedUnavailableIds.size > 0 || selected.some(asset => !asset.selectable);
  const emergencyAllowed = Boolean(windowInfo?.emergencyOnly || hasMissingEmergency);
  const needsBudgetRelief = windowLocked && emergencyAllowed && lockedUnavailableIds.size > 0 && minCompletionCost > detail.contest.budget;
  const valid = eligible && !locked && (!windowLocked || emergencyAllowed || !unavailable) && ids.length === round.squadSize && selected.length === ids.length && spent <= detail.contest.budget &&
    positionValid && clubCapValid && ids.includes(captain) && ids.includes(vice) && captain !== vice && name.trim().length >= 3 && !unavailable;
  const selectionLabel = isPlayersMode ? 'player' : detail.contest.mode === 'SOLO' ? 'player' : detail.contest.mode === 'DUO' ? 'partnership' : 'team';
  const input: SquadInput = { roundId: round.id, name: name.trim(), assetIds: ids, captainAssetId: captain, viceCaptainAssetId: vice, expectedRevision: current?.revision ?? 0 };
  const changed = !!current && (name.trim() !== detail.myEntry?.name || captain !== current.captainAssetId || vice !== current.viceCaptainAssetId || ids.join(',') !== current.assetIds.join(','));
  const selectionName = (id: string) => locked ? current?.picks.find(pick => pick.assetId === id)?.name : detail.market.find(asset => asset.id === id)?.name;
  function removeMissingPick(id: string) {
    setError(''); setSaved(''); setPreview(null);
    setIds(prev => prev.filter(item => item !== id));
    if (captain === id) setCaptain('');
    if (vice === id) setVice('');
  }
  function removeAllMissing() {
    const gone = new Set(missingPicks.map(p => p.assetId));
    setError(''); setSaved(''); setPreview(null);
    setIds(prev => prev.filter(item => !gone.has(item)));
    if (gone.has(captain)) setCaptain('');
    if (gone.has(vice)) setVice('');
  }
  function toggle(asset: FantasyMarketAsset) {
    setError(''); setSaved(''); setPreview(null);
    if (windowLocked && baselineIds.includes(asset.id) && asset.selectable && !needsBudgetRelief) {
      setError(windowInfo?.reason ?? 'Your weekly locked picks cannot be removed right now.');
      return;
    }
    if (windowLocked && !emergencyAllowed) {
      setError(windowInfo?.reason ?? 'Team changes are locked for this cycle.');
      return;
    }
    if (ids.includes(asset.id)) {
      setIds(ids.filter(id => id !== asset.id));
      if (captain === asset.id) setCaptain('');
      if (vice === asset.id) setVice('');
      return;
    }
    if (!asset.selectable) {
      setError(asset.unavailableReason ?? `${asset.name} is not available for this round.`);
      return;
    }
    if (ids.length >= round.squadSize) {
      setError(`Squad is full (${round.squadSize}/${round.squadSize}). Remove a pick first before adding ${asset.name}.`);
      return;
    }
    if (formation && asset.position && roleCounts[asset.position] >= formation[asset.position].max) {
      setError(`You can pick at most ${formation[asset.position].max} ${asset.position} player${formation[asset.position].max === 1 ? '' : 's'}.`);
      return;
    }
    if (maxPerClub && (clubCounts.get(asset.registrationId) ?? 0) >= maxPerClub) {
      setError(`Max ${maxPerClub} player${maxPerClub === 1 ? '' : 's'} from ${asset.clubName ?? 'this club'}.`);
      return;
    }
    const needed = spent + effectivePrice(asset) - detail.contest.budget;
    if (needed > 0) {
      setError(`Not enough budget for ${asset.name} — free up ${needed}M more.`);
      return;
    }
    if (formation && asset.position && roleCounts[asset.position] >= targetCounts[asset.position]) {
      const donor = [...POSITIONS]
        .filter(p => p !== asset.position && targetCounts[p] > Math.max(formation[p].min, roleCounts[p]))
        .sort((a, b) => (targetCounts[b] - Math.max(formation[b].min, roleCounts[b])) - (targetCounts[a] - Math.max(formation[a].min, roleCounts[a])))[0];
      if (!donor) {
        setError(`Your current formation has room for ${targetCounts[asset.position]} ${asset.position}. Remove a pick from another line or adjust formation.`);
        return;
      }
      setCustomCounts({ ...targetCounts, [asset.position]: targetCounts[asset.position] + 1, [donor]: targetCounts[donor] - 1 });
    }
    setIds([...ids, asset.id]);
  }
  function applyPreset(key: string) {
    const preset = presets.find(p => p.key === key);
    if (!preset || locked || !formation) return;
    setError(''); setSaved(''); setPreview(null);
    setCustomCounts(preset.counts);
    const trimmed: string[] = [];
    const keptPerRole: Record<FantasyPosition, number> = { GK: 0, DEF: 0, MID: 0, FWD: 0 };
    const orderedIds = [...ids].sort((a, b) => {
      const aRank = a === captain ? 0 : a === vice ? 1 : 2;
      const bRank = b === captain ? 0 : b === vice ? 1 : 2;
      return aRank - bRank;
    });
    for (const id of orderedIds) {
      const pos = detail.market.find(a => a.id === id)?.position;
      if (!pos || keptPerRole[pos] < preset.counts[pos]) {
        if (pos) keptPerRole[pos]++;
        trimmed.push(id);
      }
    }
    if (trimmed.length !== ids.length) {
      setIds(trimmed);
      if (!trimmed.includes(captain)) setCaptain('');
      if (!trimmed.includes(vice)) setVice('');
    }
  }
  function adjustFormationSlot(pos: FantasyPosition, delta: 1 | -1) {
    if (!formation || locked || !eligible) return;
    setError(''); setSaved(''); setPreview(null);
    if (delta === 1) {
      if (targetCounts[pos] >= formation[pos].max) return;
      const donor = [...POSITIONS]
        .filter(p => p !== pos && targetCounts[p] > Math.max(formation[p].min, roleCounts[p]))
        .sort((a, b) => (targetCounts[b] - Math.max(formation[b].min, roleCounts[b])) - (targetCounts[a] - Math.max(formation[a].min, roleCounts[a])))[0];
      if (!donor) {
        setError(`Remove an existing pick from another line before adding another ${pos} slot.`);
        return;
      }
      setCustomCounts({ ...targetCounts, [pos]: targetCounts[pos] + 1, [donor]: targetCounts[donor] - 1 });
      return;
    }
    if (targetCounts[pos] <= Math.max(formation[pos].min, roleCounts[pos])) return;
    const recipient = [...POSITIONS]
      .filter(p => p !== pos && targetCounts[p] < formation[p].max)
      .sort((a, b) => (a === 'GK' ? 1 : 0) - (b === 'GK' ? 1 : 0) || targetCounts[a] - targetCounts[b])[0];
    if (!recipient) return;
    setCustomCounts({ ...targetCounts, [pos]: targetCounts[pos] - 1, [recipient]: targetCounts[recipient] + 1 });
  }
  const prevCaptainAvailable = Boolean(previous?.captainAssetId && detail.market.find(a => a.id === previous.captainAssetId)?.selectable);
  const prevViceAvailable = Boolean(previous?.viceCaptainAssetId && detail.market.find(a => a.id === previous.viceCaptainAssetId)?.selectable);
  function setArmband(id: string, role: 'captain' | 'vice') {
    if (windowLocked && !needsBudgetRelief) {
      const blockedRole = role === 'captain' ? prevCaptainAvailable : prevViceAvailable;
      if (!emergencyAllowed || blockedRole) {
        setError(windowInfo?.reason ?? 'Captain and vice-captain stay locked until the next change window.');
        return;
      }
      if ((role === 'captain' && vice === id && prevViceAvailable) || (role === 'vice' && captain === id && prevCaptainAvailable)) {
        setError('Your other armband holder is locked for this cycle and cannot be swapped right now.');
        return;
      }
    }
    setError(''); setSaved(''); setPreview(null);
    if (role === 'captain') {
      if (vice === id) setVice(captain && captain !== id && ids.includes(captain) ? captain : '');
      setCaptain(id);
    } else {
      if (captain === id) setCaptain(vice && vice !== id && ids.includes(vice) ? vice : '');
      setVice(id);
    }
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
    } catch (caught) {
      const msg = caught instanceof Error ? caught.message : 'Unable to save your squad. Please retry.';
      if (/another save|review again|another session|refresh|extended|deadline/i.test(msg)) setPreview(null);
      setError(msg);
    }
    finally { setBusy(false); }
  }
  function pickRoleCard(asset: FantasyMarketAsset, idxKey: string) {
    const pick = current?.picks.find(item => item.assetId === asset.id);
    const line = lineByAsset.get(asset.id);
    const pickName = locked ? pick?.name ?? asset.name : asset.name;
    const pickPrice = locked ? pick?.price ?? asset.price : asset.price;
    const history = activeHistoryAllowed ? (historyByAsset.get(asset.id) ?? []) : [];
    const totalPts = activeHistoryAllowed ? totalByAsset.get(asset.id) : undefined;
    const hasScore = Boolean(line && (scoredCardsAvailable || line.appearances > 0 || line.points !== 0));
    const hasTotalScore = totalPts !== undefined && history.length > 0;
    const face = <>
      <span className={styles.pickRole}>{captain === asset.id ? 'C · 2×' : vice === asset.id ? 'VC' : formation && asset.position ? asset.position : selectionLabel}</span>
      <FcCrest name={pickName} imageUrl={asset.imageUrl ?? asset.clubLogoUrl} />
      <span className={styles.pickName}>{pickName}</span>
      {hasScore ? (
        <>
          <span className={styles.pickPoints}>{fantasyPoints(line!.points)} pts</span>
          <span className={styles.pickPrice}>{hasTotalScore && history.length > 1 ? `${fantasyPoints(totalPts!)} tot · ${pickPrice}M` : `${pickPrice}M`}</span>
        </>
      ) : hasTotalScore ? (
        <>
          <span className={styles.pickPoints}>{fantasyPoints(totalPts!)} pts</span>
          <span className={styles.pickPrice}>{pickPrice}M</span>
        </>
      ) : (
        <span className={styles.pickPrice}>{pickPrice}M</span>
      )}
      {asset.clubName && <span className={styles.pickFixture}>{asset.clubName}</span>}
    </>;
    return <div className={styles.pick} key={idxKey} data-captain={captain === asset.id} data-vice={vice === asset.id} data-focused={focusAssetId === asset.id}>
      {line || history.length > 0 ? (
        <button type="button" className={`${styles.pickFace} ${styles.pickFaceBtn}`} onClick={() => setFocusAssetId(prev => prev === asset.id ? null : asset.id)} aria-pressed={focusAssetId === asset.id}>
          {face}
        </button>
      ) : (
        <div className={styles.pickFace}>{face}</div>
      )}
      <div className={styles.armbands}><button type="button" disabled={locked || (windowLocked && !needsBudgetRelief && (!emergencyAllowed || prevCaptainAvailable))} aria-label={`C 2× · Make ${asset.name} captain`} aria-pressed={captain === asset.id} onClick={() => setArmband(asset.id, 'captain')}>C {captain === asset.id ? '2×' : ''}</button><button type="button" disabled={locked || (windowLocked && !needsBudgetRelief && (!emergencyAllowed || prevViceAvailable))} aria-label={`VC · Make ${asset.name} vice-captain`} aria-pressed={vice === asset.id} onClick={() => setArmband(asset.id, 'vice')}>VC</button>{!locked && (!windowLocked || needsBudgetRelief || !asset.selectable || !baselineIds.includes(asset.id)) && <button type="button" aria-label={`Remove ${asset.name}`} onClick={() => toggle(asset)}>×</button>}</div>
    </div>;
  }
  function emptyRoleSlot(label: string, targetPos: 'ALL' | FantasyPosition, key: string) {
    return <div className={styles.pick} key={key}>
      <div className={styles.pickFace}>
        <span className={styles.pickRole}>{targetPos === 'ALL' ? selectionLabel : targetPos}</span>
        {locked ? <span className={styles.emptySlot} aria-hidden="true">—</span> : <a href="#fantasy-market" className={styles.emptySlot} aria-label={label} onClick={() => setPosFilter(targetPos)}><FcIcon name="plus" size={20} /></a>}
        <span className={styles.pickName}>{label}</span>
        <span className={styles.pickPrice}>Tap + below</span>
      </div>
    </div>;
  }
  return <div className={styles.stack}>
    {!locked && eligible && <section className={styles.dreamBar} aria-label="Team selection progress">
      <div className={styles.row}><div><span className={styles.dreamBarKicker}>{round.name}</span><strong>{visibleIds.length} / {round.squadSize} Picks</strong></div><div className={styles.dreamCredits}><span>Budget left</span><strong>{detail.contest.budget - spent}M</strong></div></div>
      <div className={styles.dreamSegments} aria-hidden="true">{Array.from({ length: round.squadSize }, (_, idx) => <span key={idx} data-filled={idx < visibleIds.length} />)}</div>
      <div className={styles.dreamBarMeta}>
        <span style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
          <span>Closes {fantasyDate(round.deadlineAt)}</span>
          {deadlineCountdown && <span className={styles.windowPill}>{deadlineCountdown}</span>}
        </span>
        {formation ? <div className={styles.roleQuotas} aria-label="Position requirements">{POSITIONS.map(pos => {
          const c = roleCounts[pos]; const target = targetCounts[pos]; const req = formation[pos];
          const met = c === target && c >= req.min && c <= req.max;
          const over = c > req.max;
          return <span key={pos} className={styles.roleQuota} data-met={met} data-over={over || undefined}>{pos} {c}/{selected.length >= round.squadSize && c === target ? c : target}</span>;
        })}</div> : maxPerClub ? <span className={styles.roleQuota} data-met={clubCapValid}>Max {maxPerClub} per club</span> : <span>{detail.myEntry ? 'Transfer window open' : 'Free to play'}</span>}
      </div>
      <div className={styles.dreamBarMeta} style={{ marginTop: 4, opacity: 0.9 }}>
        <span>{fixed24h ? '6 days locked · 7th day open 24h for everyone · Auto-closes & notifies 2h before lock' : 'Auto-closes at deadline or first kickoff · Notifies 2h before lock'}</span>
      </div>
    </section>}
    <div className={styles.workspace}>
    <div className={styles.squadColumn} id="dream-pitch-stage">
      {(locked || !eligible) && <div className={styles.deadline} data-expired={locked}><div><strong>{round.name}</strong><p>{locked ? 'Selections locked' : 'Selection deadline'}</p></div><span>{fantasyDate(round.deadlineAt)}</span></div>}
      {windowInfo && eligible && !locked && (windowLocked || windowInfo.emergencyOnly) && <div className={styles.windowBanner} data-locked={windowLocked} data-emergency={windowInfo.emergencyOnly}>
        <div><strong>{cadenceLabel(windowInfo.cadence)}</strong><p>{windowLocked ? windowInfo.reason : 'Emergency replacement available for unavailable picks.'}</p></div>
        {windowLocked && <span className={styles.windowPill}>{countdown ?? (windowInfo.nextChangeRoundNumber ? `Round ${windowInfo.nextChangeRoundNumber}` : 'Locked')}</span>}
      </div>}
      {(eligible || detail.myEntry) && <FantasyManagerCard managerName={user.player?.identity?.inGameName || user.fullName} imageUrl={user.player?.profileImageUrl}
        squadName={name.trim()} roundName={round.name} status={locked ? current ? 'Locked' : 'No squad saved' : current ? changed ? 'Unsaved changes' : 'Saved' : 'Draft'}
        points={current?.points ?? null} totalPoints={detail.myEntry?.totalPoints ?? null} captainName={selectionName(captain)} viceCaptainName={selectionName(vice)} />}
      <FcPanel className={`${styles.panel} ${styles.pitchPanel}`}>
        <div className={styles.row}><h2 className={styles.sectionTitle}>{current ? 'My squad' : locked ? 'No saved squad for this round' : previous ? 'Prepare next round' : 'Build your squad'}</h2><div className={styles.actions}><span className={styles.muted}>{visibleIds.length} / {round.squadSize}</span><a href="#leaderboard" className={styles.textButton}>Board →</a></div></div>
        {!locked && <p className={styles.sectionCopy}>{previous && !current ? 'Previous picks carried in — review and save.' : `Pick ${round.squadSize} ${selectionLabel}${round.squadSize === 1 ? '' : 's'}, tap C (2×) & VC, then save.`}</p>}
        {(locked || !eligible) && <><div className={styles.budget}><span>Budget used</span><strong>{spent}M <small className={styles.muted}>/ {detail.contest.budget}M</small></strong></div>
        <div className={styles.budgetTrack} aria-hidden="true"><span style={{ transform: `scaleX(${Math.min(1, Math.max(0, spent / detail.contest.budget))})` }} /></div></>}
        {!locked && needsBudgetRelief && (
          <div role="status" className={styles.notice} data-tone="error" style={{ marginBottom: 12 }}>
            {Number.isFinite(cheapestReplacement)
              ? <>Not enough remaining budget ({detail.contest.budget - spent}M) for the cheapest replacement ({cheapestReplacement}M). Tap <strong>×</strong> on any squad player below to free up budget.</>
              : <>No eligible replacement fits right now. Tap <strong>×</strong> on any squad player below to adjust your squad.</>}
          </div>
        )}
        {!locked && missingPicks.length > 0 && (
          <div role="alert" className={styles.notice} data-tone="error" style={{ marginBottom: 12 }}>
            <div className={styles.stack} style={{ gap: 8, width: '100%' }}>
              <strong>{missingPicks.length === 1 ? `${missingPicks[0].name} is no longer in this tournament` : `${missingPicks.length} picks are no longer in this tournament`}</strong>
              <p className={styles.finePrint}>Remove unavailable pick{missingPicks.length === 1 ? '' : 's'} below to free {missingSpent}M and select a free replacement (no transfer penalty).</p>
              <div className={styles.actions}>
                {missingPicks.map(mp => (
                  <button key={mp.assetId} type="button" className={styles.danger} onClick={() => removeMissingPick(mp.assetId)}>
                    Remove {mp.name} ({mp.price}M) ×
                  </button>
                ))}
                {missingPicks.length > 1 && (
                  <button type="button" className={styles.secondary} onClick={removeAllMissing}>Remove all unavailable</button>
                )}
              </div>
            </div>
          </div>
        )}
        <div className={styles.pitchHeading}>
          <span>{formation ? `FORMATION · ${selected.length >= round.squadSize ? `${roleCounts.GK}-${roleCounts.DEF}-${roleCounts.MID}-${roleCounts.FWD}` : formationKey}` : 'STARTING SQUAD · FREE PICK'}</span>
          {formation && presets.length > 1 ? (
            <select aria-label="Custom formation" className={styles.formationSelect} disabled={locked || !eligible || (windowLocked && !needsBudgetRelief)} value={formationKey} onChange={e => applyPreset(e.target.value)}>
              {presets.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
            </select>
          ) : isPlayersMode && !formation && detail.permissions.canManage && !locked ? (
            <a href="#admin" className={styles.formationHintLink}>Enable formations →</a>
          ) : <span>C = 2× · VC = Cover</span>}
        </div>
        {formation ? <div className={styles.pitch} data-formation="true" data-pitch-theme={pitchTheme} aria-label="Your fantasy selections">{POSITIONS.map(pos => {
          const pickedHere = selected.filter(asset => (asset.position ?? 'MID') === pos);
          const slotCount = targetCounts[pos];
          const emptyCount = (locked && current) || selected.length >= round.squadSize ? 0 : Math.max(0, slotCount - pickedHere.length);
          const canDec = !locked && eligible && slotCount > Math.max(formation[pos].min, roleCounts[pos]);
          const canInc = !locked && eligible && slotCount < formation[pos].max && POSITIONS.some(p => p !== pos && targetCounts[p] > Math.max(formation[p].min, roleCounts[p]));
          const adjustable = !locked && eligible && formation[pos].max > formation[pos].min;
          return <div className={styles.formationRow} key={pos}>
            <div className={styles.formationLabel}>
              <span>{POSITION_TITLES[pos]}</span>
              {adjustable && <span className={styles.formationStep}>
                <button type="button" aria-label={`Decrease ${pos} slots`} disabled={!canDec} onClick={() => adjustFormationSlot(pos, -1)}>−</button>
                <b>{slotCount}</b>
                <button type="button" aria-label={`Increase ${pos} slots`} disabled={!canInc} onClick={() => adjustFormationSlot(pos, 1)}>+</button>
              </span>}
            </div>
            <div className={styles.formationSlots}>
              {pickedHere.map(asset => pickRoleCard(asset, asset.id))}
              {Array.from({ length: emptyCount }, (_, i) => emptyRoleSlot(`Add ${pos}`, pos, `empty-${pos}-${i}`))}
            </div>
          </div>;
        })}</div>
        : <div className={styles.pitch} data-compact={isPlayersMode ? 'true' : undefined} data-pitch-theme={pitchTheme} aria-label="Your fantasy selections">{Array.from({ length: round.squadSize }, (_, index) => {
          const id = visibleIds[index]; const asset = selected.find(item => item.id === id);
          if (asset) return pickRoleCard(asset, id);
          const pick = current?.picks.find(item => item.assetId === id);
          return <div className={styles.pick} key={id ?? `empty-${index}`}>
            <div className={styles.pickFace}>
            <span className={styles.pickRole}>{selectionLabel}</span>
            {pick?.name ? <FcCrest name={pick.name} imageUrl={pick.imageUrl} size="lg" /> : locked ? <span className={styles.emptySlot} aria-hidden="true">—</span> : <a href="#fantasy-market" className={styles.emptySlot} aria-label={`Choose ${selectionLabel} ${index + 1}`}><FcIcon name="plus" size={22} /></a>}
            <span className={styles.pickName}>{pick?.name ?? `Pick ${index + 1}`}</span>
            <span className={styles.pickPrice}>{pick?.price !== undefined ? `${pick.price}M` : 'Your next selection'}</span>
            </div>
          </div>;
        })}</div>}
        {!locked && <div className={styles.stack} style={{ marginTop: 14, gap: 12 }}>
          <label className={styles.field}><span>Squad name</span><input name="squad-name" value={name} onChange={event => { setName(event.target.value); setSaved(''); }} placeholder="Give your squad a name" minLength={3} maxLength={40} autoComplete="off" /></label>
          <ul className={styles.checklist}>
            <li data-done={ids.length === round.squadSize}><FcIcon name={ids.length === round.squadSize ? 'check' : 'team'} size={14} />{ids.length}/{round.squadSize} picks · {spent}/{detail.contest.budget}M</li>
            {formation && <li data-done={positionValid}><FcIcon name={positionValid ? 'check' : 'team'} size={14} />Formation valid</li>}
            {!formation && maxPerClub && <li data-done={clubCapValid}><FcIcon name={clubCapValid ? 'check' : 'team'} size={14} />Max {maxPerClub}/club</li>}
            <li data-done={!!captain && !!vice && captain !== vice}><FcIcon name={captain && vice && captain !== vice ? 'check' : 'award'} size={14} />C &amp; VC set</li>
            <li data-done={name.trim().length >= 3}><FcIcon name={name.trim().length >= 3 ? 'check' : 'document'} size={14} />Name (3+ chars)</li>
          </ul>
          <button type="button" disabled={!valid || busy} className={styles.button} onClick={() => void review()}>{busy ? 'Reviewing…' : current ? 'Review changes' : 'Review & save squad'}<FcIcon name="chevronRight" size={18} /></button>
          {error && !preview && <div role="alert" className={styles.notice} data-tone="error"><span>{error}</span>{/another session|Refresh|extended/i.test(error) && <button type="button" className={styles.textButton} onClick={() => { setError(''); void (onRefresh ?? onSaved)(); }}>Refresh squad</button>}</div>}
          <p className={styles.finePrint}>{current ? `${current.freeTransfersRemaining} free transfers left` : previous ? `${detail.freeTransfers} free transfers` : 'First squad is free'} · Extra transfers: −{detail.transferPenalty} pts{!locked && marketValue > spent ? ` · Squad value ${marketValue}M` : ''}.</p>
        </div>}
        {locked && <p className={styles.notice} style={{ marginTop: 14 }}><FcIcon name="lock" size={16} /> Selections are locked for this round.</p>}
        {activeHistoryAllowed && breakdownAssetIds.length > 0 && <details className={`${styles.squadBreakdown} ${styles.breakdownToggle}`} id="squad-breakdown" open={locked}>
          <summary>
            <strong>
              {current && breakdownSquad?.id === current.id
                ? `Player points · ${round.name}`
                : breakdownRound
                  ? `Player points · ${breakdownRound.name} & total`
                  : 'Player points · Total'}
            </strong>
            <span className={styles.muted}>
              {detail.myEntry && mySquadsOrdered.length > 1
                ? `${fantasyPoints(breakdownSquad?.points ?? 0)} rd · ${fantasyPoints(detail.myEntry.totalPoints)} tot`
                : `${fantasyPoints(breakdownSquad?.points ?? 0)} pts`}
            </span>
          </summary>
          {[...breakdownAssetIds].map(assetId => {
            const line = breakdownSquad?.breakdown.find(item => item.assetId === assetId);
            const history = historyByAsset.get(assetId) ?? [];
            const totalPts = totalByAsset.get(assetId) ?? line?.points ?? 0;
            const labelName = line?.name ?? selectionName(assetId) ?? 'Player';
            const shownPts = current && breakdownSquad?.id === current.id ? (line?.points ?? 0) : totalPts;
            return { assetId, line, history, totalPts, labelName, shownPts };
          }).sort((a, b) => b.shownPts - a.shownPts || b.totalPts - a.totalPts || a.labelName.localeCompare(b.labelName)).map(item => (
            <div key={item.assetId} className={styles.breakdownRow} data-focused={focusAssetId === item.assetId}>
              <div>
                <strong>{item.labelName}{item.assetId === captain ? ' · C 2×' : item.assetId === vice ? ' · VC' : ''}</strong>
                <p className={styles.finePrint}>
                  {item.line?.fixtures.length
                    ? item.line.fixtures.map(fx => `${detail.fixtures.find(f => f.id === fx.fixtureId)?.name ?? 'Match'}: ${fx.explanation}`).join(' | ')
                    : item.history.length
                      ? item.history.map(h => `${h.roundName}: ${fantasyPoints(h.line.points)} pts`).join(' · ')
                      : `${item.line?.appearances ?? 0} appearances · Awaiting match score`}
                </p>
                {item.history.length > 1 && item.line?.fixtures.length ? (
                  <p className={styles.finePrint}>{item.history.map(h => `${h.roundName}: ${fantasyPoints(h.line.points)}`).join(' · ')}</p>
                ) : null}
              </div>
              <div className={styles.breakdownPts}>
                <strong>{fantasyPoints(item.shownPts)} pts</strong>
                {current && breakdownSquad?.id === current.id ? (
                  <>
                    {item.line && item.line.multiplier > 1 && <span className={styles.finePrint}>{fantasyPoints(item.line.basePoints)} × {item.line.multiplier}</span>}
                    {item.history.length > 1 && <span className={styles.finePrint}>{fantasyPoints(item.totalPts)} total</span>}
                  </>
                ) : (
                  item.line && <span className={styles.finePrint}>{fantasyPoints(item.line.points)} {breakdownRound?.name ?? 'last rd'}</span>
                )}
              </div>
            </div>
          ))}
        </details>}
        {!eligible && <div role="status" className={styles.notice} data-tone="error" style={{ marginTop: 16 }}>
          <span>{detail.permissions.joinBlockedReason ?? 'You cannot join this contest at the moment.'}</span>
          {detail.permissions.canManage && round.status === 'OPEN' && <a href="#admin" className={styles.textButton}>Extend deadline in Admin centre →</a>}
        </div>}
        {unavailable && !locked && <p className={styles.notice} style={{ marginTop: 16 }}>Replace unavailable entries before saving this round.</p>}
        {locked && error && <p role="alert" className={styles.notice} data-tone="error" style={{ marginTop: 16 }}>{error}</p>}
        {saved && <p role="status" className={styles.notice} data-tone="success" style={{ marginTop: 16 }}>{saved}</p>}
      </FcPanel>
    </div>
    <div className={styles.marketCol}>
      <FantasyMarket assets={marketAssets} selected={visibleIds} onToggle={toggle} locked={locked || !eligible || (windowLocked && !emergencyAllowed)} lockReason={windowLocked && !emergencyAllowed ? 'Weekly lock active' : 'Selections are locked'} remainingBudget={detail.contest.budget - spent} squadFull={visibleIds.length >= round.squadSize} selectionLabel={selectionLabel} positionFilter={posFilter} onPositionFilterChange={setPosFilter} formation={formation} roleCounts={roleCounts} clubCounts={clubCounts} maxPerClub={maxPerClub} />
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
        <dl className={styles.metrics}><div className={styles.metric}><dt>Squad value</dt><dd>{preview?.budgetUsed ?? spent}M</dd></div><div className={styles.metric}><dt>Transfers</dt><dd>{preview?.transfersUsed ?? 0}</dd></div><div className={styles.metric}><dt>Points deduction</dt><dd>{preview?.transferPenalty ? `−${fantasyPoints(preview.transferPenalty)}` : '0'}</dd></div></dl>
        {error && <p role="alert" className={styles.notice} data-tone="error">{error}</p>}
        <p className={styles.finePrint}>Your squad remains editable until {fantasyDate(round.deadlineAt)}. If another save or the deadline changes eligibility, the server will ask you to reload.</p>
      </div>
    </FcDialog>
  </div>;
}
