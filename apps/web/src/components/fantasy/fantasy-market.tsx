'use client';

import { useMemo, useState } from 'react';
import { FcCrest, FcPanel } from '@/components/fc/fc-ui';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcIcon } from '@/components/fc/fc-icons';
import { fantasyPoints, type FantasyFormation, type FantasyMarketAsset, type FantasyPosition } from './fantasy-api';
import styles from './fantasy.module.css';

const POSITIONS: readonly FantasyPosition[] = ['GK', 'DEF', 'MID', 'FWD'];
function metric(value: number | null, suffix = '') { return value === null ? 'Not enough data' : `${fantasyPoints(value)}${suffix}`; }
export function FantasyForm({ value }: { value: string }) {
  const results = value.replace(/[^WDL]/gi, '').toUpperCase().slice(-5).split('');
  return results.length ? <span className={styles.form} aria-label={`Recent form: ${results.map(result => result === 'W' ? 'win' : result === 'D' ? 'draw' : 'loss').join(', ')}`}>{results.map((result, i) => <span data-result={result} key={i}>{result}</span>)}</span> : <span>No verified form yet</span>;
}
export function FantasyMarket({ assets, selected, onToggle, locked, lockReason, remainingBudget, squadFull, selectionLabel, positionFilter, onPositionFilterChange, formation, roleCounts, clubCounts, maxPerClub }: {
  assets: FantasyMarketAsset[]; selected: string[]; onToggle: (asset: FantasyMarketAsset) => void;
  locked: boolean; lockReason?: string; remainingBudget: number; squadFull: boolean; selectionLabel: string;
  positionFilter?: 'ALL' | FantasyPosition; onPositionFilterChange?: (pos: 'ALL' | FantasyPosition) => void;
  formation?: FantasyFormation | null; roleCounts?: Record<FantasyPosition, number>;
  clubCounts?: Map<string, number>; maxPerClub?: number | null;
}) {
  const [query, setQuery] = useState('');
  const [clubFilter, setClubFilter] = useState('ALL');
  const [localPosFilter, setLocalPosFilter] = useState<'ALL' | FantasyPosition>('ALL');
  const activePos = positionFilter ?? localPosFilter;
  const setPos = onPositionFilterChange ?? setLocalPosFilter;
  const [sort, setSort] = useState('price-high');
  const [scout, setScout] = useState<FantasyMarketAsset | null>(null);
  const hasPositions = useMemo(() => assets.some(a => !!a.position), [assets]);
  const clubs = useMemo(() => [...new Set(assets.map(a => a.clubName).filter((c): c is string => !!c))].sort(), [assets]);
  const posTabCounts = useMemo(() => {
    const out: Record<'ALL' | FantasyPosition, number> = { ALL: assets.length, GK: 0, DEF: 0, MID: 0, FWD: 0 };
    for (const a of assets) if (a.position) out[a.position]++;
    return out;
  }, [assets]);
  const visible = useMemo(() => assets
    .filter(asset => !hasPositions || activePos === 'ALL' || asset.position === activePos)
    .filter(asset => clubFilter === 'ALL' || asset.clubName === clubFilter)
    .filter(asset => `${asset.name} ${asset.clubName ?? ''} ${asset.position ?? ''} ${asset.memberNames.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'price-low' ? a.price - b.price : sort === 'price-high' ? b.price - a.price : sort === 'points' ? b.points - a.points : b.rating - a.rating), [assets, hasPositions, activePos, clubFilter, query, sort]);
  const [availableOnly, setAvailableOnly] = useState(false);
  const filtered = availableOnly ? visible.filter(asset => asset.selectable) : visible;
  function disabledReason(asset: FantasyMarketAsset): string | null {
    if (locked) return lockReason ?? 'Selections are locked';
    if (selected.includes(asset.id)) return null;
    if (!asset.selectable) return asset.unavailableReason ?? 'Unavailable for selection';
    if (squadFull) return 'Remove a pick to make space';
    if (maxPerClub && (clubCounts?.get(asset.registrationId) ?? 0) >= maxPerClub) return `Max ${maxPerClub} from ${asset.clubName ?? 'this club'}`;
    if (formation && asset.position && (roleCounts?.[asset.position] ?? 0) >= formation[asset.position].max) return `Max ${formation[asset.position].max} ${asset.position} reached`;
    if (asset.price > remainingBudget) return 'Above your remaining budget';
    return null;
  }
  const activeFilterCount = (clubFilter !== 'ALL' ? 1 : 0) + (sort !== 'price-high' ? 1 : 0) + (availableOnly ? 1 : 0);
  return <FcPanel className={styles.panel} id="fantasy-market">
    <div className={styles.row}><div><p className={styles.kicker}>Player market</p><h2 className={styles.sectionTitle}>The {selectionLabel} market</h2></div><span className={styles.muted}>{filtered.length} entries</span></div>
    <p className={styles.sectionCopy}>Tap + to pick · Tap a name for full stats.</p>
    {hasPositions && <div className={styles.posTabs} role="group" aria-label="Filter by position">{(['ALL', ...POSITIONS] as const).map(tab => <button key={tab} type="button" aria-pressed={activePos === tab} onClick={() => setPos(tab)}>{tab === 'ALL' ? 'All' : tab} ({posTabCounts[tab]})</button>)}</div>}
    <div style={{ marginTop: 10 }}><label className={styles.field}><span className="sr-only">Search names</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={`Search ${selectionLabel}s…`} autoComplete="off" /></label></div>
    <details className={styles.marketFilters}>
      <summary><span>Filters &amp; sort</span>{activeFilterCount > 0 && <span className={styles.marketFilterBadge}>{activeFilterCount} active</span>}</summary>
      <div className={styles.toolbar}>
        {clubs.length > 1 && <label className={styles.field}><span>Club</span><select value={clubFilter} onChange={event => setClubFilter(event.target.value)}><option value="ALL">All clubs ({clubs.length})</option>{clubs.map(club => <option key={club} value={club}>{club}</option>)}</select></label>}
        <label className={styles.field}><span>Sort by</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="price-high">Price: high to low</option><option value="rating">Rating</option><option value="price-low">Price: low to high</option><option value="points">Fantasy points</option></select></label>
      </div>
      <label className={styles.fixtureCheckCompact}><input type="checkbox" checked={availableOnly} onChange={event => setAvailableOnly(event.target.checked)} /><span>Show selectable entries only</span></label>
    </details>
    <div className={styles.marketList}>{filtered.map(asset => {
      const picked = selected.includes(asset.id);
      const reason = disabledReason(asset);
      const trend = asset.previousPrice === null ? null : asset.price - asset.previousPrice;
      const metaParts = [asset.clubName, `${fantasyPoints(asset.points)} pts`, asset.upcomingOpponent ? `vs ${asset.upcomingOpponent}` : null].filter(Boolean);
      return <article key={asset.id} className={styles.marketRow} data-selected={picked}>
        <div><div className={styles.assetIdentity}><FcCrest name={asset.clubName ?? asset.name} imageUrl={asset.imageUrl ?? asset.clubLogoUrl} /><div className={styles.assetCopy}>
          <button type="button" onClick={() => setScout(asset)} aria-label={`Scout ${asset.name}`}>{asset.position && <span className={styles.posTag} data-pos={asset.position} style={{ marginInlineEnd: 4 }}>{asset.position}</span>}<span>{asset.name}</span><FcIcon name="chevronRight" size={14} /></button>
          <div className={styles.assetMeta}><span>{metaParts.join(' · ')}</span>{asset.form && <FantasyForm value={asset.form} />}</div>
        </div></div></div>
        <div className={styles.marketPickRight}><div><p className={styles.assetPrice}>{asset.price}M</p>{trend !== null && trend !== 0 && <p className={styles.trend}>{trend > 0 ? `↑+${trend}M` : `↓${trend}M`}</p>}</div>
          <button type="button" className={styles.dreamPickBtn} data-picked={picked}
            disabled={!!reason} title={reason ?? (picked ? 'Remove from squad' : 'Add to squad')} aria-label={`${picked ? 'Remove' : 'Select'} ${asset.name}`} aria-pressed={picked} onClick={() => onToggle(asset)}><FcIcon name={picked ? 'check' : 'plus'} size={18} /></button>
        </div>
        {reason && !picked && <p className={styles.finePrint} style={{ gridColumn: '1 / -1', marginTop: 2 }}>{reason}</p>}
      </article>;
    })}</div>
    {filtered.length === 0 && <div className={styles.notice} style={{ marginTop: 16 }}>No entries match these filters. Try another name or show all entries.</div>}
    <FcDialog open={!!scout} title={scout?.name ?? 'Scouting profile'} description={`${scout?.position ? `${scout.position} · ` : ''}${scout?.clubName ? `${scout.clubName} · ` : ''}${scout?.memberNames.join(' · ') || 'Official tournament entry'}`}
      confirmLabel="Back to market" hideCancel onCancel={() => setScout(null)} onConfirm={() => setScout(null)} className={styles.guide}>
      {scout && <><div className={styles.row} style={{ marginTop: 20 }}><FcCrest name={scout.clubName ?? scout.name} imageUrl={scout.imageUrl ?? scout.clubLogoUrl} size="lg" /><strong className={styles.assetPrice}>{scout.price}M</strong><FantasyForm value={scout.form} /></div>
        <dl className={styles.statGrid}>{[
          ['Win rate', metric(scout.winRate, '%')], ['Goals / match', metric(scout.goalsPerMatch)], ['Conceded / match', metric(scout.concededPerMatch)],
          ['Clean sheets', metric(scout.cleanSheetRate, '%')], ['Selected by', scout.selectionPercentage === null ? 'Hidden until lock' : `${fantasyPoints(scout.selectionPercentage)}%`], ['Fantasy points', fantasyPoints(scout.points)],
        ].map(([label, value]) => <div className={styles.stat} key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <p className={styles.notice}>{scout.upcomingOpponent ? `Next opponent: ${scout.upcomingOpponent}. ` : ''}{scout.matches} verified {scout.matches === 1 ? 'match' : 'matches'} in the valuation sample. {scout.provisional ? 'Provisional price: limited history is balanced against a fair starting valuation.' : 'Market valuations use verified performance with controlled round price changes.'}</p>
        {!scout.selectable && <p className={styles.notice} style={{ marginTop: 12 }}>{scout.unavailableReason ?? 'This entry cannot be selected.'}</p>}
      </>}
    </FcDialog>
  </FcPanel>;
}
