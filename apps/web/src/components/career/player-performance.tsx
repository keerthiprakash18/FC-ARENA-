"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { careerHref } from "@/lib/career-scope";
import {
  performanceMatches,
  type PerformancePoint,
  type PerformanceMatch,
} from "@/lib/player-performance";
import styles from "./career.module.css";

type Metric = "form" | "winRate" | "goalBalance";
const metrics: { key: Metric; label: string; name: string; unit: string }[] = [
  { key: "form", label: "Form", name: "Form score", unit: "recent form" },
  {
    key: "winRate",
    label: "Win rate",
    name: "Win rate",
    unit: "recent win rate",
  },
  {
    key: "goalBalance",
    label: "Goal balance",
    name: "Team goal balance",
    unit: "this match · team goals",
  },
];
const rounded = (value: number) => Math.round(value * 10) / 10;
const valueLabel = (value: number, metric: Metric) =>
  metric === "goalBalance"
    ? `${value > 0 ? "+" : ""}${value}`
    : `${rounded(value)}%`;
const outcomeLabel = { W: "Win", D: "Draw", L: "Loss" };
const changeTone = (delta: number) =>
  delta > 0.00001
    ? "var(--theme-success)"
    : delta < -0.00001
      ? "var(--theme-danger)"
      : "var(--theme-text-secondary)";
const deltaBetween = (
  point: PerformancePoint,
  previous: PerformancePoint | undefined,
  metric: Metric,
) =>
  previous && point[metric] !== null && previous[metric] !== null
    ? rounded(point[metric]! - previous[metric]!)
    : null;

function plotGeometry(
  points: PerformancePoint[],
  metric: Metric,
  width: number,
  compact = false,
) {
  const values = points.flatMap((point) =>
    point[metric] === null ? [] : [point[metric]!],
  );
  const min = metric === "goalBalance" ? Math.min(0, ...values) : 0;
  const max = metric === "goalBalance" ? Math.max(1, ...values) : 100;
  const left = compact ? 3 : 30,
    right = width - (compact ? 3 : 14);
  const top = compact ? 7 : 22,
    bottom = compact ? 55 : 166;
  const x = (index: number) =>
    points.length < 2
      ? (left + right) / 2
      : left + (index / (points.length - 1)) * (right - left);
  const y = (value: number) =>
    bottom - ((value - min) / (max - min)) * (bottom - top);
  return { min, max, left, right, top, bottom, x, y };
}

function MatchLine({
  points,
  metric,
  width,
  compact = false,
  selectedIndex = -1,
}: {
  points: PerformancePoint[];
  metric: Metric;
  width: number;
  compact?: boolean;
  selectedIndex?: number;
}) {
  const plot = plotGeometry(points, metric, width, compact);
  const labelCount = points.length <= 10 ? points.length : 6;
  const labels = Array.from({ length: labelCount }, (_, index) =>
    Math.round((index * (points.length - 1)) / Math.max(1, labelCount - 1)),
  );
  return (
    <>
      {!compact
        ? [
            ...new Set([plot.min, metric === "goalBalance" ? 0 : 50, plot.max]),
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
          ))
        : null}
      {points.map((point, index) => {
        const previous = points[index - 1],
          value = point[metric];
        if (value === null) return null;
        const delta = deltaBetween(point, previous, metric);
        const color =
          delta === null ? "var(--theme-primary)" : changeTone(delta);
        return (
          <g key={point.id}>
            {previous && previous[metric] !== null ? (
              <line
                x1={plot.x(index - 1)}
                x2={plot.x(index)}
                y1={plot.y(previous[metric]!)}
                y2={plot.y(value)}
                stroke={color}
                strokeWidth={compact ? 2.5 : 3}
                strokeLinecap="round"
              />
            ) : null}
            {!compact || points.length === 1 ? (
              <circle
                cx={plot.x(index)}
                cy={plot.y(value)}
                r={
                  compact
                    ? 2.5
                    : index === selectedIndex
                      ? 5.5
                      : points.length <= 20
                        ? 3.5
                        : 2
                }
                fill={index === selectedIndex ? "var(--theme-surface)" : color}
                stroke={color}
                strokeWidth="2"
              />
            ) : null}
          </g>
        );
      })}
      {!compact && selectedIndex >= 0 ? (
        <line
          x1={plot.x(selectedIndex)}
          x2={plot.x(selectedIndex)}
          y1={plot.top}
          y2={plot.bottom}
          stroke="var(--theme-text-secondary)"
          opacity=".35"
          strokeDasharray="3 4"
        />
      ) : null}
      {!compact
        ? labels.map((index) => (
            <text
              key={index}
              x={plot.x(index)}
              y="192"
              textAnchor={
                index === 0
                  ? "start"
                  : index === points.length - 1
                    ? "end"
                    : "middle"
              }
            >
              M{points[index].sequence}
            </text>
          ))
        : null}
    </>
  );
}

export function PlayerPerformancePreview({
  matches,
  leagueId,
}: {
  matches: PerformanceMatch[];
  leagueId: string | null;
}) {
  const points = useMemo(
    () => performanceMatches(matches).slice(-10),
    [matches],
  );
  const latest = points.at(-1);
  return (
    <section
      className={styles.preview}
      aria-labelledby="career-progress-preview"
    >
      <div>
        <h2 id="career-progress-preview">Performance over time</h2>
        <p className={styles.previewLabel}>Match by match · recent form</p>
        {latest ? (
          <div className={styles.previewValue}>
            <strong>{valueLabel(latest.form, "form")}</strong>
            <small>after Match {latest.sequence}</small>
          </div>
        ) : null}
      </div>
      {latest ? (
        <svg
          className={styles.previewPlot}
          viewBox="0 0 160 64"
          preserveAspectRatio="none"
          role="img"
          aria-label="Match-by-match form trend"
        >
          <MatchLine points={points} metric="form" width={160} compact />
        </svg>
      ) : (
        <p className={styles.previewEmpty}>
          Your progress starts with your first verified result.
        </p>
      )}
      <Link
        className={styles.previewLink}
        href={careerHref("/career/performance", leagueId)}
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
  const [limit, setLimit] = useState<number | null>(10);
  const [metric, setMetric] = useState<Metric>("form");
  const [selectedId, setSelectedId] = useState<string | null>(null);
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
  const all = useMemo(() => performanceMatches(matches), [matches]);
  const points = limit ? all.slice(-limit) : all;
  const selected =
    points.find((point) => point.id === selectedId) ?? points.at(-1);
  const selectedIndex = selected ? points.indexOf(selected) : -1;
  const previous = selected ? all[selected.sequence - 2] : undefined;
  const value = selected?.[metric];
  const delta = selected ? deltaBetween(selected, previous, metric) : null;
  const currentMetric = metrics.find((item) => item.key === metric)!;
  const changes = points
    .slice(1)
    .map((point) => ({
      point,
      previous: all[point.sequence - 2],
      delta: deltaBetween(point, all[point.sequence - 2], metric),
    }))
    .filter((item) => item.delta !== null);
  const rise = changes
    .filter((item) => item.delta! > 0)
    .sort((a, b) => b.delta! - a.delta!)[0];
  const drop = changes
    .filter((item) => item.delta! < 0)
    .sort((a, b) => a.delta! - b.delta!)[0];
  const changeMatch = (index: number) =>
    setSelectedId(
      points[Math.max(0, Math.min(points.length - 1, index))]?.id ?? null,
    );
  const selectPoint = (clientX: number) => {
    if (!chartContainer.current || !points.length) return;
    const rect = chartContainer.current.getBoundingClientRect();
    const plot = plotGeometry(points, metric, chartWidth);
    const x = ((clientX - rect.left) / rect.width) * chartWidth;
    changeMatch(
      Math.round(
        ((x - plot.left) / (plot.right - plot.left)) *
          Math.max(0, points.length - 1),
      ),
    );
  };

  return (
    <section className={styles.performance} aria-labelledby={`${id}-title`}>
      <div className={styles.performanceHeader}>
        <h2 id={`${id}-title`}>Performance trend</h2>
        <p>Match by match</p>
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
          aria-label="Match history range"
        >
          {[5, 10, 20, null].map((count) => (
            <button
              key={count ?? "all"}
              type="button"
              aria-pressed={limit === count}
              aria-label={count ? undefined : "All available matches"}
              onClick={() => {
                setLimit(count);
                setSelectedId(null);
              }}
            >
              {count ? `${count} matches` : "All"}
            </button>
          ))}
        </div>
      </div>
      {selected ? (
        <div className={styles.reading}>
          <div>
            <p className={styles.matchKicker}>Match {selected.sequence}</p>
            <p className={styles.readingValue}>
              <strong>{value != null ? valueLabel(value, metric) : "—"}</strong>
              <span>
                {value != null ? currentMetric.unit : "Score unavailable"}
              </span>
            </p>
            <p
              className={styles.readingChange}
              style={delta !== null ? { color: changeTone(delta) } : undefined}
            >
              {delta === null
                ? previous
                  ? "Previous score unavailable"
                  : "Your first available verified match"
                : `${delta > 0 ? "↑" : delta < 0 ? "↓" : "→"} ${Math.abs(delta)} ${metric === "goalBalance" ? "goals" : "pts"} ${delta > 0 ? "up" : delta < 0 ? "down" : "change"} from Match ${previous!.sequence}`}
            </p>
          </div>
          {metric !== "goalBalance" ? (
            <span className={styles.periodLabel}>
              Last {selected.sampleSize}{" "}
              {selected.sampleSize === 1 ? "result" : "results"}
            </span>
          ) : null}
        </div>
      ) : null}
      <div className={styles.trendLegend} aria-label="Trend colors">
        <span>↑ Improving</span>
        <span>↓ Dropping</span>
        <span>→ Steady</span>
      </div>
      <p id={`${id}-keys`} className="sr-only">
        Use left and right arrow keys to inspect each match, or choose a match
        below the graph.
      </p>
      <div
        ref={chartContainer}
        className={styles.chartHost}
        role="group"
        aria-label="Interactive performance chart"
        aria-describedby={`${id}-keys`}
        tabIndex={points.length ? 0 : undefined}
        onPointerDown={(event) => selectPoint(event.clientX)}
        onPointerMove={(event) => {
          if (event.pointerType === "mouse") selectPoint(event.clientX);
        }}
        onKeyDown={(event) => {
          const index =
            event.key === "ArrowLeft"
              ? selectedIndex - 1
              : event.key === "ArrowRight"
                ? selectedIndex + 1
                : event.key === "Home"
                  ? 0
                  : event.key === "End"
                    ? points.length - 1
                    : null;
          if (index !== null) {
            event.preventDefault();
            changeMatch(index);
          }
        }}
      >
        {points.length ? (
          <svg
            className={styles.plot}
            viewBox={`0 0 ${chartWidth} 210`}
            role="img"
            aria-label={`${currentMetric.name} by match`}
          >
            <title>One point per verified match, oldest to newest</title>
            <MatchLine
              points={points}
              metric={metric}
              width={chartWidth}
              selectedIndex={selectedIndex}
            />
          </svg>
        ) : (
          <div className={styles.chartEmpty}>
            <strong>No verified matches yet</strong>
            <p>
              Every confirmed match will add its own point to your performance
              history.
            </p>
          </div>
        )}
      </div>
      {selected ? (
        <>
          <div className={styles.dayControl}>
            <label htmlFor={`${id}-match`}>Inspect match</label>
            <select
              id={`${id}-match`}
              value={selected.id}
              onChange={(event) => setSelectedId(event.target.value)}
            >
              {points.map((point) => (
                <option key={point.id} value={point.id}>
                  Match {point.sequence} · {outcomeLabel[point.match.outcome]}
                </option>
              ))}
            </select>
          </div>
          <div className={styles.matchResult} role="status">
            <strong>
              Match {selected.sequence} · {outcomeLabel[selected.match.outcome]}
            </strong>
            <p>
              {selected.goalBalance !== null
                ? `${selected.match.teamGoalsFor}–${selected.match.teamGoalsAgainst}`
                : "Team score unavailable"}
              {selected.match.opponent?.name
                ? ` vs ${selected.match.opponent.name}`
                : ""}
            </p>
            <p>
              {selected.match.tournament?.name
                ? `${selected.match.tournament.name} · `
                : ""}
              Confirmed{" "}
              {new Date(selected.match.confirmedAt).toLocaleDateString()}
            </p>
            <span className="sr-only">
              {currentMetric.name}:{" "}
              {value !== null && value !== undefined
                ? valueLabel(value, metric)
                : "unavailable"}
            </span>
            <Link href={`/matches/${selected.id}`}>View match →</Link>
          </div>
          <div className={styles.highlights}>
            {[
              { label: "Biggest rise", change: rise },
              { label: "Biggest drop", change: drop },
            ].map(({ label, change }) => (
              <div key={label}>
                <p>{label}</p>
                <strong>
                  {change
                    ? `${change.delta! > 0 ? "+" : ""}${change.delta} ${metric === "goalBalance" ? "goals" : "pts"}`
                    : "—"}
                </strong>
                <small>
                  {change
                    ? `M${change.previous!.sequence} → M${change.point.sequence}`
                    : "No change recorded"}
                </small>
              </div>
            ))}
          </div>
        </>
      ) : null}
      <p className={styles.caption}>
        Each point is one verified match. Up to 100 recent results
        {totalMatches > all.length
          ? ` · ${all.length} available of ${totalMatches} career matches`
          : ""}
        .{" "}
        {metric === "goalBalance"
          ? "DUO / TEAM uses team-side goals."
          : "Form and win rate use up to 5 recent matches."}
      </p>
      <details className={styles.about}>
        <summary>About this chart</summary>
        <p>
          Matches are ordered by result confirmation time, oldest to newest.
          Same-day matches stay separate. Match numbers refer to the available
          verified history, not a complete lifetime count.
        </p>
        <p>
          {metric === "goalBalance"
            ? "Goal balance is team-side goals scored minus conceded in that match. Missing scores stay unavailable."
            : "At each match, form is points earned ÷ possible points across that match and up to four preceding results: Win 3 · Draw 1 · Loss 0. Win rate uses the same window. With fewer than five results, only recorded matches count. Changing the displayed range never resets the form calculation."}
        </p>
      </details>
    </section>
  );
}
