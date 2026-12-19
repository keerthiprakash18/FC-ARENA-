'use client';

import type { ReactNode } from 'react';
import { FcIcon } from './fc-icons';

export interface FcFilterOption {
  value: string;
  label: string;
}

export interface FcFilterSelect {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: FcFilterOption[];
}

export interface FcFilterChip {
  value: string;
  label: string;
  count?: number;
}

export interface FcFilterBarProps {
  search?: {
    value: string;
    onChange: (value: string) => void;
    placeholder?: string;
    ariaLabel?: string;
  };
  chips?: {
    ariaLabel: string;
    value: string;
    onChange: (value: string) => void;
    items: FcFilterChip[];
  };
  selects?: FcFilterSelect[];
  sort?: {
    label?: string;
    value: string;
    onChange: (value: string) => void;
    options: FcFilterOption[];
  };
  moreFilters?: {
    activeCount: number;
    label?: string;
    children: ReactNode;
  };
  resultSummary?: string;
  onReset?: () => void;
  hasActiveFilters?: boolean;
  actions?: ReactNode;
  className?: string;
}

/**
 * Compact, unified inline filter, search, chip, sort, and reset bar
 * for FC ARENA directories, fixtures, tournaments, awards, and admin lists.
 */
export function FcFilterBar({
  search,
  chips,
  selects,
  sort,
  moreFilters,
  resultSummary,
  onReset,
  hasActiveFilters,
  actions,
  className = '',
}: FcFilterBarProps) {
  return (
    <section
      aria-label="Filter and search controls"
      className={`fc-filter-bar theme-panel rounded-2xl border p-3 sm:p-3.5 ${className}`}
    >
      <div className="flex flex-col gap-2.5">
        {(search || (selects && selects.length > 0) || sort || actions) ? (
          <div className="fc-filter-row flex flex-wrap items-end gap-2">
            {search ? (
              <div className="relative basis-full sm:min-w-[200px] sm:flex-[2_1_220px]">
                <span className="pointer-events-none absolute inset-y-0 left-3 flex items-center opacity-60">
                  <FcIcon name="search" size={16} />
                </span>
                <input
                  type="search"
                  aria-label={search.ariaLabel ?? search.placeholder ?? 'Search'}
                  value={search.value}
                  onChange={(event) => search.onChange(event.target.value)}
                  placeholder={search.placeholder ?? 'Search...'}
                  className="theme-input min-h-10 w-full rounded-xl border py-2 pl-9 pr-8 text-sm"
                />
                {search.value ? (
                  <button
                    type="button"
                    aria-label="Clear search"
                    onClick={() => search.onChange('')}
                    className="theme-muted absolute inset-y-0 right-2 flex items-center px-1.5 text-sm font-bold hover:opacity-80"
                  >
                    ×
                  </button>
                ) : null}
              </div>
            ) : null}

            {selects?.map((select) => (
              <div
                key={select.id}
                className="grid min-w-[130px] flex-[1_1_130px] gap-1"
              >
                <label
                  htmlFor={select.id}
                  className="theme-muted px-0.5 text-[11px] font-semibold"
                >
                  {select.label}
                </label>
                <select
                  id={select.id}
                  aria-label={select.label}
                  value={select.value}
                  onChange={(event) => select.onChange(event.target.value)}
                  className="theme-input min-h-10 w-full min-w-0 rounded-xl border px-2.5 py-1.5 text-sm font-medium"
                >
                  {select.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            ))}

            {sort ? (
              <div className="grid min-w-[130px] flex-[1_1_130px] gap-1">
                <label
                  htmlFor="fc-filter-sort"
                  className="theme-muted px-0.5 text-[11px] font-semibold"
                >
                  {sort.label ?? 'Sort'}
                </label>
                <select
                  id="fc-filter-sort"
                  aria-label={sort.label ?? 'Sort order'}
                  value={sort.value}
                  onChange={(event) => sort.onChange(event.target.value)}
                  className="theme-input min-h-10 w-full min-w-0 rounded-xl border px-2.5 py-1.5 text-sm font-medium"
                >
                  {sort.options.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}

            {actions}
          </div>
        ) : null}

        {chips && chips.items.length > 0 ? (
          <div
            role="group"
            aria-label={chips.ariaLabel}
            className="fc-filter-chips flex flex-wrap items-center gap-1.5"
          >
            {chips.items.map((item) => {
              const active = chips.value === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chips.onChange(item.value)}
                  className={`fc-filter-chip inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                    active ? 'fc-filter-chip--active' : ''
                  }`}
                >
                  <span>{item.label}</span>
                  {typeof item.count === 'number' ? (
                    <span className="tabular-nums opacity-75">{item.count}</span>
                  ) : null}
                </button>
              );
            })}
          </div>
        ) : null}

        {moreFilters ? (
          <details className="fc-filter-more rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-3 py-2">
            <summary className="flex min-h-8 cursor-pointer items-center justify-between gap-2 text-xs font-semibold">
              <span>
                {moreFilters.label ?? 'Advanced filters'}
                {moreFilters.activeCount > 0 ? ` · ${moreFilters.activeCount} active` : ''}
              </span>
            </summary>
            <div className="mt-2.5 border-t border-[var(--theme-border)] pt-2.5">
              {moreFilters.children}
            </div>
          </details>
        ) : null}

        {(resultSummary || (hasActiveFilters && onReset)) ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--theme-border)] pt-2 text-xs">
            <span role="status" className="theme-secondary-text font-medium tabular-nums">
              {resultSummary ?? ''}
            </span>
            {hasActiveFilters && onReset ? (
              <button
                type="button"
                onClick={onReset}
                className="theme-text-link text-xs font-semibold hover:underline"
              >
                Reset filters
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </section>
  );
}

/**
 * Compact incremental disclosure bar for long leaderboards, fixtures, and award races.
 */
export function FcShowMoreBar({
  shownCount,
  totalCount,
  step = 20,
  noun = 'items',
  onShowMore,
  onShowAll,
}: {
  shownCount: number;
  totalCount: number;
  step?: number;
  noun?: string;
  onShowMore: () => void;
  onShowAll?: () => void;
}) {
  if (shownCount >= totalCount) return null;
  const remaining = totalCount - shownCount;
  return (
    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-surface)] px-3.5 py-2.5 text-xs">
      <span className="theme-secondary-text font-medium tabular-nums">
        Showing {shownCount} of {totalCount} {noun}
      </span>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onShowMore}
          className="theme-secondary-button min-h-9 rounded-lg border px-3 py-1.5 text-xs font-semibold"
        >
          Show {Math.min(step, remaining)} more
        </button>
        {onShowAll && remaining > step ? (
          <button
            type="button"
            onClick={onShowAll}
            className="theme-text-link px-2 py-1 text-xs font-semibold hover:underline"
          >
            View all ({totalCount})
          </button>
        ) : null}
      </div>
    </div>
  );
}
