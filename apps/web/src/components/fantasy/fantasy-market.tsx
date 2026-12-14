'use client';

import { useMemo, useState } from 'react';
import { FcCrest, FcPanel } from '@/components/fc/fc-ui';
import { FcDialog } from '@/components/fc/fc-dialog';
import { FcIcon } from '@/components/fc/fc-icons';
import { fantasyPoints, type FantasyMarketAsset } from './fantasy-api';
import styles from './fantasy.module.css';

function metric(value: number | null, suffix = '') { return value === null ? 'Not enough data' : `${fantasyPoints(value)}${suffix}`; }
export function FantasyForm({ value }: { value: string }) {
  const results = value.replace(/[^WDL]/gi, '').toUpperCase().slice(-5).split('');
  return results.length ? <span className={styles.form} aria-label={`Recent form: ${results.map(result => result === 'W' ? 'win' : result === 'D' ? 'draw' : 'loss').join(', ')}`}>{results.map((result, i) => <span data-result={result} key={i}>{result}</span>)}</span> : <span>No verified form yet</span>;
}
export function FantasyMarket({ assets, selected, onToggle, locked, remainingBudget, squadFull, selectionLabel }: {
  assets: FantasyMarketAsset[]; selected: string[]; onToggle: (asset: FantasyMarketAsset) => void;
  locked: boolean; remainingBudget: number; squadFull: boolean; selectionLabel: string;
}) {
  const [query, setQuery] = useState('');
  const [clubFilter, setClubFilter] = useState('ALL');
  const [sort, setSort] = useState('rating');
  const [scout, setScout] = useState<FantasyMarketAsset | null>(null);
  const clubs = useMemo(() => [...new Set(assets.map(a => a.clubName).filter((c): c is string => !!c))].sort(), [assets]);
  const visible = useMemo(() => assets
    .filter(asset => clubFilter === 'ALL' || asset.clubName === clubFilter)
    .filter(asset => `${asset.name} ${asset.clubName ?? ''} ${asset.memberNames.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => sort === 'price-low' ? a.price - b.price : sort === 'price-high' ? b.price - a.price : sort === 'points' ? b.points - a.points : b.rating - a.rating), [assets, clubFilter, query, sort]);
  const [availableOnly, setAvailableOnly] = useState(false);
  const filtered = availableOnly ? visible.filter(asset => asset.selectable) : visible;
  function disabledReason(asset: FantasyMarketAsset): string | null {
    if (locked) return 'Selections are locked';
    if (selected.includes(asset.id)) return null;
    if (!asset.selectable) return asset.unavailableReason ?? 'Unavailable for selection';
    if (squadFull) return 'Remove a pick to make space';
    if (asset.price > remainingBudget) return 'Above your remaining budget';
    return null;
  }
  return <FcPanel className={styles.panel} id="fantasy-market">
    <div className={styles.row}><div><p className={styles.kicker}>Scout. Compare. Select.</p><h2 className={styles.sectionTitle}>The {selectionLabel} market</h2></div><span className={styles.muted}>{filtered.length} entries</span></div>
    <p className={styles.sectionCopy}>Open a name to inspect verified performance. Prices are virtual; new entries receive a provisional valuation.</p>
    <div className={styles.toolbar}><label className={styles.field}><span>Search names</span><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder={`Find a ${selectionLabel}`} autoComplete="off" /></label>
      {clubs.length > 1 && <label className={styles.field}><span>Club</span><select value={clubFilter} onChange={event => setClubFilter(event.target.value)}><option value="ALL">All clubs ({clubs.length})</option>{clubs.map(club => <option key={club} value={club}>{club}</option>)}</select></label>}
      <label className={styles.field}><span>Sort by</span><select value={sort} onChange={event => setSort(event.target.value)}><option value="rating">Rating</option><option value="price-low">Price: low to high</option><option value="price-high">Price: high to low</option><option value="points">Fantasy points</option></select></label></div>
    <label className={styles.fixtureCheck}><input type="checkbox" checked={availableOnly} onChange={event => setAvailableOnly(event.target.checked)} /><span>Show selectable entries only</span></label>
    <div className={styles.marketList}>{filtered.map(asset => {
      const picked = selected.includes(asset.id);
      const reason = disabledReason(asset);
      const trend = asset.previousPrice === null ? null : asset.price - asset.previousPrice;
      return <article key={asset.id} className={styles.marketRow} data-selected={picked}>
        <div><div className={styles.assetIdentity}><FcCrest name={asset.clubName ?? asset.name} imageUrl={asset.imageUrl ?? asset.clubLogoUrl} /><div>
          <button type="button" onClick={() => setScout(asset)} aria-label={`Scout ${asset.name}`}>{asset.name}<FcIcon name="chevronRight" size={14} /></button>
          <div className={styles.assetMeta}><FantasyForm value={asset.form} /><span>{fantasyPoints(asset.points)} pts</span><span>{asset.provisional ? 'Provisional' : `${asset.rating} rtg`}</span></div>
        </div></div><p className={styles.assetMeta}>{asset.clubName ? <span>{asset.clubName}</span> : null}{asset.upcomingOpponent ? `vs ${asset.upcomingOpponent}` : 'Opponent TBD'}{asset.unavailableReason ? ` · ${asset.unavailableReason}` : ''}</p></div>
        <div className={styles.marketPickRight}><div><p className={styles.assetPrice}>{asset.price}M</p><p className={styles.trend}>{trend === null ? 'Opening' : trend === 0 ? 'Unchanged' : `${trend > 0 ? '↑ +' : '↓ '}${trend}M`}</p></div>
          <button type="button" className={styles.dreamPickBtn} data-picked={picked}
            disabled={!!reason} title={reason ?? (picked ? 'Remove from squad' : 'Add to squad')} aria-label={`${picked ? 'Remove' : 'Select'} ${asset.name}`} aria-pressed={picked} onClick={() => onToggle(asset)}><FcIcon name={picked ? 'check' : 'plus'} size={18} /></button>
        </div>
        {reason && !picked && <p className={styles.finePrint} style={{ gridColumn: '1 / -1', marginTop: -4 }}>{reason}</p>}
      </article>;
    })}</div>
    {filtered.length === 0 && <div className={styles.notice} style={{ marginTop: 16 }}>No entries match these filters. Try another name or show all entries.</div>}
    <FcDialog open={!!scout} title={scout?.name ?? 'Scouting profile'} description={`${scout?.clubName ? `${scout.clubName} · ` : ''}${scout?.memberNames.join(' · ') || 'Official tournament entry'}`}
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
