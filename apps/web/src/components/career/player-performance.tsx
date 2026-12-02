'use client';

import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { FcPanel } from '@/components/fc/fc-ui';
import { performanceDate, performanceDays, type PerformanceMatch } from '@/lib/player-performance';

type Metric = 'form' | 'winRate' | 'goalBalance';
const labels: Record<Metric, string> = { form: 'Form score', winRate: 'Win rate', goalBalance: 'Team goal balance' };
const display = (value: number, metric: Metric) => metric === 'goalBalance' ? `${value > 0 ? '+' : ''}${value}` : `${Math.round(value * 10) / 10}%`;

export function PlayerPerformance({ matches, totalMatches }: { matches: PerformanceMatch[]; totalMatches: number }) {
  const id = useId();
  const [range, setRange] = useState<number | null>(30);
  const [metric, setMetric] = useState<Metric>('form');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const chartContainer = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(640);
  useEffect(() => {
    const container = chartContainer.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) => setChartWidth(entry.contentRect.width));
    observer.observe(container);
    return () => observer.disconnect();
  }, [matches, range]);
  const days = useMemo(() => performanceDays(matches, range), [matches, range]);
  const selected = days.find(day => day.date === selectedDate) ?? days.at(-1);
  const selectedIndex = selected ? days.indexOf(selected) : -1;
  const previous = days[selectedIndex - 1];
  const value = selected?.[metric];
  const priorValue = previous?.[metric];
  const delta = value != null && priorValue != null ? value - priorValue : null;
  const values = days.flatMap(day => day[metric] === null ? [] : [day[metric]!]);
  const best = days.find(day => day[metric] === Math.max(...values));
  const lowest = days.find(day => day[metric] === Math.min(...values));
  const width = Math.max(chartWidth, days.length * 44 + 96);
  const min = metric === 'goalBalance' ? Math.min(0, ...values) : 0;
  const max = metric === 'goalBalance' ? Math.max(1, ...values) : 100;
  const x = (index: number) => days.length === 1 ? width / 2 : 48 + index * (width - 96) / Math.max(1, days.length - 1);
  const y = (n: number) => 192 - (n - min) / (max - min) * 156;
  // Missing historical goal values break the line rather than inventing a zero.
  let connected = false;
  const path = days.map((day, index) => {
    const n = day[metric];
    if (n === null) { connected = false; return ''; }
    const command = connected ? 'L' : 'M'; connected = true;
    return `${command}${x(index)},${y(n)}`;
  }).join(' ');

  return <FcPanel className="p-5 sm:p-6">
    <section aria-labelledby={`${id}-title`} className="min-w-0 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="theme-secondary-text text-xs font-semibold uppercase tracking-wide">Your progress over time</p>
          <h2 id={`${id}-title`} className="theme-text mt-1 text-xl font-bold">Player performance</h2>
          <p className="theme-secondary-text mt-2 max-w-xl text-sm">See your strong days and dips using verified match results.</p>
        </div>
        <label className="theme-secondary-text flex flex-col gap-1 text-xs">Performance metric
          <select aria-label="Performance metric" value={metric} onChange={event => setMetric(event.target.value as Metric)} className="theme-secondary-button min-h-11 max-w-full rounded-xl px-3 py-2 text-sm">
            {Object.entries(labels).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </label>
      </div>
      <div role="group" aria-label="Performance date range" className="flex flex-wrap gap-2">
        {[7, 30, 90, null].map(period => <button key={period ?? 'all'} type="button" aria-pressed={range === period} onClick={() => { setRange(period); setSelectedDate(null); }} className={`min-h-11 rounded-xl border px-3 py-2 text-sm font-semibold ${range === period ? 'border-[var(--theme-primary)] bg-[var(--theme-primary-soft)] text-[var(--theme-text)]' : 'theme-secondary-button'}`}>{period ? `${period} days` : 'Available history'}</button>)}
      </div>
      <p className="theme-secondary-text text-xs leading-5">
        {metric === 'form' ? 'Form score = points earned ÷ possible points. Win 3 · Draw 1 · Loss 0.' : metric === 'winRate' ? 'Win rate = wins ÷ verified matches on that day.' : 'Team-side goals scored minus conceded, across your verified matches. Includes team totals in DUO / TEAM.'}
        {' '}Dates use result confirmation time in your device timezone. Days without matches are skipped.
        {' '}Based on up to 100 recent verified results{totalMatches > matches.length ? ` (${matches.length} available; ${totalMatches} career matches)` : ''}.
      </p>
      {!days.length ? <div className="rounded-xl border border-[var(--theme-border)] p-6 text-center">
        <p className="theme-text font-semibold">No verified results in this period</p>
        <p className="theme-secondary-text mt-2 text-sm">Choose a longer period or complete your first verified match to start your graph.</p>
      </div> : <>
        <div className="grid gap-3 sm:grid-cols-3">
          {[{ title: 'Latest active day', day: days.at(-1) }, { title: 'Best day', day: best }, { title: 'Lowest day', day: lowest }].map(({ title, day }) => <div key={title} className="min-w-0 rounded-xl border border-[var(--theme-border)] p-3">
            <p className="theme-secondary-text text-xs">{title}</p>
            <p className="theme-text mt-1 text-xl font-bold tabular-nums">{day && day[metric] !== null ? display(day[metric]!, metric) : 'Unavailable'}</p>
            <p className="theme-secondary-text mt-1 text-xs">{day ? `${performanceDate(day.date)} · ${day.matches} ${day.matches === 1 ? 'match' : 'matches'}` : 'No recorded team scores'}</p>
          </div>)}
        </div>
        <p className="theme-secondary-text text-xs">Tap a point or choose a date below. Scroll the graph to see more days.</p>
        <div ref={chartContainer} className="max-w-full overflow-x-auto rounded-xl border border-[var(--theme-border)]" tabIndex={0} role="region" aria-label="Scrollable performance graph">
          <svg width={width} height="240" viewBox={`0 0 ${width} 240`} role="group" aria-label={`${labels[metric]} by confirmation date`} className="text-[var(--theme-primary)]">
            <title>{labels[metric]} over {days.length} active days</title>
            {[min, (min + max) / 2, max].map(tick => <g key={tick}>
              <line x1="48" x2={width - 32} y1={y(tick)} y2={y(tick)} stroke="var(--theme-border)" strokeDasharray="4 5" />
              <text x="8" y={y(tick) + 4} fill="var(--theme-text-secondary)" fontSize="11">{Math.round(tick)}</text>
            </g>)}
            <path d={path} fill="none" stroke="currentColor" strokeWidth="3" strokeLinejoin="round" />
            {days.map((day, index) => day[metric] === null ? null : <g key={day.date} role="button" tabIndex={0} aria-pressed={selected?.date === day.date} aria-label={`${performanceDate(day.date)}: ${display(day[metric]!, metric)}, ${day.matches} matches`} onClick={() => setSelectedDate(day.date)} onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelectedDate(day.date); } }} className="cursor-pointer focus:outline-[var(--theme-primary)]">
              <circle cx={x(index)} cy={y(day[metric]!)} r="18" fill="transparent" />
              <circle cx={x(index)} cy={y(day[metric]!)} r={day.date === selected?.date ? 7 : 4} fill="var(--theme-surface)" stroke="currentColor" strokeWidth="3" />
            </g>)}
            {[0, Math.floor((days.length - 1) / 2), days.length - 1].filter((n, index, all) => all.indexOf(n) === index).map(index => <text key={index} x={x(index)} y="224" textAnchor="middle" fill="var(--theme-text-secondary)" fontSize="11">{performanceDate(days[index].date)}</text>)}
          </svg>
        </div>
        <label className="theme-secondary-text flex flex-col gap-2 text-xs">Inspect a performance date
          <select aria-label="Inspect a performance date" value={selected?.date ?? ''} onChange={event => setSelectedDate(event.target.value)} className="theme-secondary-button min-h-11 w-full rounded-xl px-3 py-2 text-sm">
            {days.map(day => <option key={day.date} value={day.date}>{performanceDate(day.date)} · {day.wins}W {day.draws}D {day.losses}L</option>)}
          </select>
        </label>
        {selected ? <div role="status" className="rounded-xl border border-[var(--theme-border)] bg-[var(--theme-primary-soft)] p-4">
          <p className="theme-text font-semibold">{performanceDate(selected.date)} · {value != null ? display(value, metric) : 'Team scores unavailable'}</p>
          <p className="theme-secondary-text mt-1 text-sm">{selected.matches} verified {selected.matches === 1 ? 'match' : 'matches'} · {selected.wins} wins · {selected.draws} draws · {selected.losses} losses</p>
          <p className="theme-secondary-text mt-2 text-sm">{delta === null ? 'A previous active day is needed to compare this metric.' : `${Math.abs(Math.round(delta * 10) / 10)}${metric === 'goalBalance' ? ' goals' : ' percentage points'} ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'change'} from ${performanceDate(previous.date)}.`}</p>
        </div> : null}
        {days.length === 1 ? <p className="theme-secondary-text text-xs">Your first active day is recorded. A trend appears after another day of verified results.</p> : null}
      </>}
    </section>
  </FcPanel>;
}
