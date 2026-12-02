'use client';

import Link from 'next/link';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { careerHref } from '@/lib/career-scope';
import {
  performanceDate,
  performanceDays,
  type PerformanceDay,
  type PerformanceMatch,
} from '@/lib/player-performance';
import styles from './career.module.css';

type Metric = 'form' | 'winRate' | 'goalBalance';
const metrics: { key: Metric; label: string; name: string; unit: string }[] = [
  { key: 'form', label: 'Form', name: 'Form score', unit: 'of points won' },
  { key: 'winRate', label: 'Win rate', name: 'Win rate', unit: 'matches won' },
  {
    key: 'goalBalance',
    label: 'Goal balance',
    name: 'Team goal balance',
    unit: 'team goal difference',
  },
];
const valueLabel = (value: number, metric: Metric) =>
  metric === 'goalBalance'
    ? `${value > 0 ? '+' : ''}${value}`
    : `${Math.round(value * 10) / 10}%`;
const shortDate = (date: string) =>
  new Date(`${date}T12:00:00`).toLocaleDateString(undefined, {
    day: 'numeric',
    month: 'short',
  });
const dateValue = (date: string) => Date.parse(`${date}T12:00:00Z`);

/** Actual calendar spacing; no invented days or smoothing that changes results. */
function plotGeometry(
  days: PerformanceDay[],
  metric: Metric,
  width: number,
  compact = false,
) {
  const values = days.flatMap((day) =>
    day[metric] === null ? [] : [day[metric]!],
  );
  const min = metric === 'goalBalance' ? Math.min(0, ...values) : 0;
  const max = metric === 'goalBalance' ? Math.max(1, ...values) : 100;
  const left = compact ? 3 : 30,
    right = width - (compact ? 3 : 14);
  const top = compact ? 7 : 20,
    bottom = compact ? 55 : 172;
  const first = days.length ? dateValue(days[0].date) : 0;
  const span = days.length ? dateValue(days.at(-1)!.date) - first : 0;
  const x = (index: number) =>
    span
      ? left + ((dateValue(days[index].date) - first) / span) * (right - left)
      : (left + right) / 2;
  const y = (value: number) =>
    bottom - ((value - min) / (max - min)) * (bottom - top);
  const segments: { index: number; x: number; y: number }[][] = [];
  let segment: { index: number; x: number; y: number }[] = [];
  days.forEach((day, index) => {
    const value = day[metric];
    if (value === null) {
      if (segment.length) segments.push(segment);
      segment = [];
    } else segment.push({ index, x: x(index), y: y(value) });
  });
  if (segment.length) segments.push(segment);
  return { min, max, left, right, top, bottom, x, y, segments };
}

export function PlayerPerformancePreview({
  matches,
  leagueId,
}: {
  matches: PerformanceMatch[];
  leagueId: string | null;
}) {
  const days = useMemo(
    () => performanceDays(matches, null).slice(-12),
    [matches],
  );
  const latest = days.at(-1);
  const plot = plotGeometry(days, 'form', 160, true);
  return (
    <section
      className={styles.preview}
      aria-labelledby="career-progress-preview"
    >
      <div>
        <h2 id="career-progress-preview">Performance over time</h2>
        <p className={styles.previewLabel}>Your recent matchdays</p>
        {latest ? (
          <div className={styles.previewValue}>
            <strong>{valueLabel(latest.form, 'form')}</strong>
            <small>{shortDate(latest.date)} · form</small>
          </div>
        ) : null}
      </div>
      {latest ? (
        <svg
          className={styles.previewPlot}
          viewBox="0 0 160 64"
          preserveAspectRatio="none"
          role="img"
          aria-label="Recent daily form trend"
        >
          {plot.segments.map((segment, index) => (
            <g key={index}>
              <path
                d={`M${segment[0].x},${plot.bottom} ${segment.map((p) => `L${p.x},${p.y}`).join(' ')} L${segment.at(-1)!.x},${plot.bottom}Z`}
                fill="currentColor"
                fillOpacity=".07"
              />
              <polyline
                points={segment.map((p) => `${p.x},${p.y}`).join(' ')}
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            </g>
          ))}
          <circle
            cx={plot.x(days.length - 1)}
            cy={plot.y(latest.form)}
            r="3"
            fill="currentColor"
          />
        </svg>
      ) : (
        <p className={styles.previewEmpty}>
          Your progress starts with your first verified result.
        </p>
      )}
      <Link
        className={styles.previewLink}
        href={careerHref('/career/performance', leagueId)}
      >
        <span>View performance</span>
        <span aria-hidden="true">↗</span>
      </Link>
    </section>
  );
}

export function PlayerPerformance({
  matches,
  totalMatches,
}: {
  matches: PerformanceMatch[];
  totalMatches: number;
}) {
  const id = useId();
  const [range, setRange] = useState<number | null>(30);
  const [metric, setMetric] = useState<Metric>('form');
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const chartContainer = useRef<HTMLDivElement>(null);
  const [chartWidth, setChartWidth] = useState(640);
  useEffect(() => {
    const container = chartContainer.current;
    if (!container) return;
    const observer = new ResizeObserver(([entry]) =>
      setChartWidth(Math.max(180, entry.contentRect.width)),
    );
    observer.observe(container);
    return () => observer.disconnect();
  }, []);
  const days = useMemo(() => performanceDays(matches, range), [matches, range]);
  const selected = days.find((day) => day.date === selectedDate) ?? days.at(-1);
  const selectedIndex = selected ? days.indexOf(selected) : -1;
  const previous = days[selectedIndex - 1];
  const value = selected?.[metric],
    priorValue = previous?.[metric];
  const delta = value != null && priorValue != null ? value - priorValue : null;
  const currentMetric = metrics.find((item) => item.key === metric)!;
  const available = days.filter((day) => day[metric] !== null);
  const best = available.reduce<PerformanceDay | undefined>(
    (result, day) => (!result || day[metric]! > result[metric]! ? day : result),
    undefined,
  );
  const lowest = available.reduce<PerformanceDay | undefined>(
    (result, day) => (!result || day[metric]! < result[metric]! ? day : result),
    undefined,
  );
  const plot = plotGeometry(days, metric, chartWidth);
  const changeDay = (index: number) =>
    setSelectedDate(
      days[Math.max(0, Math.min(days.length - 1, index))]?.date ?? null,
    );
  const selectPoint = (clientX: number) => {
    if (!chartContainer.current || !days.length) return;
    const rect = chartContainer.current.getBoundingClientRect();
    const point = ((clientX - rect.left) / rect.width) * chartWidth;
    let closest = 0;
    days.forEach((_, index) => {
      if (Math.abs(plot.x(index) - point) < Math.abs(plot.x(closest) - point))
        closest = index;
    });
    changeDay(closest);
  };
  const changeLabel =
    delta === null
      ? 'Choose a day to explore your results.'
      : `${Math.abs(Math.round(delta * 10) / 10)} ${metric === 'goalBalance' ? 'goals' : 'percentage points'} ${delta > 0 ? 'up' : delta < 0 ? 'down' : 'change'} from ${shortDate(previous.date)}`;

  return (
    <section className={styles.performance} aria-labelledby={`${id}-title`}>
      <div className={styles.performanceHeader}>
        <h2 id={`${id}-title`}>Performance trend</h2>
        <p>Verified results</p>
      </div>
      <div
        className={styles.metricTabs}
        role="group"
        aria-label="Performance metric"
      >
        {metrics.map((item) => (
          <button
            key={item.key}
            type="button"
            aria-pressed={metric === item.key}
            aria-label={item.name}
            onClick={() => setMetric(item.key)}
          >
            {item.label}
          </button>
        ))}
      </div>
      <div className={styles.rangeRow}>
        <div
          className={styles.rangeButtons}
          role="group"
          aria-label="Performance date range"
        >
          {[7, 30, 90, null].map((period) => (
            <button
              key={period ?? 'all'}
              type="button"
              aria-label={period ? undefined : 'All available history'}
              aria-pressed={range === period}
              onClick={() => {
                setRange(period);
                setSelectedDate(null);
              }}
            >
              {period ? `${period} days` : 'All'}
            </button>
          ))}
        </div>
        <span className={styles.periodLabel}>
          {range ? `Last ${range} days` : 'Available history'}
        </span>
      </div>
      {selected ? (
        <div className={styles.reading}>
          <div>
            <p className={styles.readingValue}>
              <strong>{value != null ? valueLabel(value, metric) : '—'}</strong>
              <span>
                {value != null ? currentMetric.unit : 'Score unavailable'}
              </span>
            </p>
            <span className={styles.readingChange}>{changeLabel}</span>
          </div>
        </div>
      ) : null}
      <p id={`${id}-keys`} className="sr-only">
        Use left and right arrow keys to inspect matchdays, or choose a date
        below the graph.
      </p>
      <div
        ref={chartContainer}
        className={styles.chartHost}
        role="group"
        aria-label="Interactive performance chart"
        aria-describedby={`${id}-keys`}
        tabIndex={days.length ? 0 : undefined}
        onPointerDown={(event) => selectPoint(event.clientX)}
        onPointerMove={(event) => {
          if (event.pointerType === 'mouse') selectPoint(event.clientX);
        }}
        onKeyDown={(event) => {
          const index =
            event.key === 'ArrowLeft'
              ? selectedIndex - 1
              : event.key === 'ArrowRight'
                ? selectedIndex + 1
                : event.key === 'Home'
                  ? 0
                  : event.key === 'End'
                    ? days.length - 1
                    : null;
          if (index !== null) {
            event.preventDefault();
            changeDay(index);
          }
        }}
      >
        {!days.length ? (
          <div className={styles.chartEmpty}>
            <svg
              className={styles.emptyMark}
              width="72"
              height="35"
              viewBox="0 0 72 35"
              aria-hidden="true"
            >
              <path
                d="M2 30h68M6 24l16-9 14 5 15-14 15 5"
                stroke="currentColor"
                strokeWidth="1.5"
                fill="none"
                strokeLinecap="round"
              />
            </svg>
            <strong>No verified results in this period</strong>
            <p>
              Try a longer range. Your chart builds as your match results are
              confirmed.
            </p>
          </div>
        ) : (
          <svg
            className={styles.plot}
            viewBox={`0 0 ${chartWidth} 210`}
            role="img"
            aria-label={`${currentMetric.name} by confirmation date`}
          >
            <title>
              {currentMetric.name} across {days.length} active days
            </title>
            {[
              ...new Set([
                plot.min,
                metric === 'goalBalance' ? 0 : 50,
                plot.max,
              ]),
            ].map((tick) => (
              <g key={tick}>
                <line
                  x1={plot.left}
                  x2={plot.right}
                  y1={plot.y(tick)}
                  y2={plot.y(tick)}
                  stroke="var(--theme-border)"
                  strokeDasharray="3 5"
                />
                <text x="0" y={plot.y(tick) + 3}>
                  {Math.round(tick)}
                </text>
              </g>
            ))}
            {plot.segments.map((segment, index) => (
              <g key={index}>
                <path
                  d={`M${segment[0].x},${plot.y(0)} ${segment.map((p) => `L${p.x},${p.y}`).join(' ')} L${segment.at(-1)!.x},${plot.y(0)}Z`}
                  fill="currentColor"
                  fillOpacity=".07"
                />
                <polyline
                  points={segment.map((p) => `${p.x},${p.y}`).join(' ')}
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.5"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {days.length < 16
                  ? segment.map((p) => (
                      <circle
                        key={p.index}
                        cx={p.x}
                        cy={p.y}
                        r="2.5"
                        fill="currentColor"
                      />
                    ))
                  : null}
              </g>
            ))}
            {selected && value != null ? (
              <g>
                <line
                  x1={plot.x(selectedIndex)}
                  x2={plot.x(selectedIndex)}
                  y1={plot.top}
                  y2={plot.bottom}
                  stroke="currentColor"
                  opacity=".25"
                  strokeDasharray="3 4"
                />
                <circle
                  cx={plot.x(selectedIndex)}
                  cy={plot.y(value)}
                  r="5"
                  fill="var(--theme-surface)"
                  stroke="currentColor"
                  strokeWidth="2.5"
                />
              </g>
            ) : null}
            <text x={plot.left} y="198" textAnchor="start">
              {shortDate(days[0].date)}
            </text>
            {days.length > 1 ? (
              <text x={plot.right} y="198" textAnchor="end">
                {shortDate(days.at(-1)!.date)}
              </text>
            ) : null}
          </svg>
        )}
      </div>
      {selected ? (
        <>
          <div className={styles.dayControl}>
            <label htmlFor={`${id}-date`}>Matchday</label>
            <select
              id={`${id}-date`}
              aria-label="Matchday · Inspect a performance date"
              value={selected.date}
              onChange={(event) => setSelectedDate(event.target.value)}
            >
              {days.map((day) => (
                <option key={day.date} value={day.date}>
                  {performanceDate(day.date)}
                </option>
              ))}
            </select>
          </div>
          <p role="status" className={styles.dayResult}>
            {selected.matches} verified{' '}
            {selected.matches === 1 ? 'match' : 'matches'} · {selected.wins}{' '}
            wins · {selected.draws} draws · {selected.losses} losses
          </p>
          <div className={styles.highlights}>
            {[
              { label: 'Best day', day: best },
              { label: 'Lowest day', day: lowest },
            ].map(({ label, day }) => (
              <div key={label}>
                <p>{label}</p>
                <strong>{day ? valueLabel(day[metric]!, metric) : '—'}</strong>
                <small>
                  {day ? shortDate(day.date) : 'No scores recorded'}
                </small>
              </div>
            ))}
          </div>
          {days.length === 1 ? (
            <p className={styles.caption}>
              Your first matchday is on the chart. More days will reveal your
              trend.
            </p>
          ) : null}
        </>
      ) : null}
      <p className={styles.caption}>
        Up to 100 recent verified results
        {totalMatches > matches.length
          ? ` · ${matches.length} available of ${totalMatches} career matches`
          : ''}
        .{' '}
        {metric === 'goalBalance'
          ? 'DUO / TEAM uses team-side goals.'
          : 'Only matchdays are plotted.'}
      </p>
      <details className={styles.about}>
        <summary>About this chart</summary>
        <p>
          {metric === 'form'
            ? 'Form score = points earned ÷ possible points. Win 3 · Draw 1 · Loss 0.'
            : metric === 'winRate'
              ? 'Win rate is the percentage of verified matches you won on that day.'
              : 'Goal balance is team-side goals scored minus conceded in your verified matches. DUO / TEAM totals include your team’s results.'}
        </p>
        <p>
          Dates use result confirmation time in your device timezone. Days
          without matches are skipped. Missing historical scores are left
          unavailable. This chart uses the recent history returned for your
          selected league.
        </p>
      </details>
    </section>
  );
}
