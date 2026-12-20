'use client';

import { useMemo, useState, type FormEvent } from 'react';
import { authenticatedRequest } from '@/lib/auth-client';
import { FcIcon } from '@/components/fc/fc-icons';
import {
  buildMatchdayDatePreview,
  formatShortCalendarDate,
} from '@/lib/matchday-dates';

interface MatchdayDatesPanelProps {
  tournamentId: string;
  matchdays: number[];
  existingDatesByMatchday: Map<number, string | null>;
  onApplied: (message: string) => Promise<void>;
  onError: (message: string) => void;
}

function todayLocalIsoDate(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

function isoToLocalDateInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function MatchdayDatesPanel({
  tournamentId,
  matchdays,
  existingDatesByMatchday,
  onApplied,
  onError,
}: MatchdayDatesPanelProps) {
  const initialStart = useMemo(() => {
    for (const md of matchdays) {
      const existing = isoToLocalDateInput(existingDatesByMatchday.get(md));
      if (existing) return existing;
    }
    return todayLocalIsoDate();
  }, [matchdays, existingDatesByMatchday]);

  const [startDate, setStartDate] = useState(initialStart);
  const [intervalDays, setIntervalDays] = useState(1);
  const [defaultMatchTime, setDefaultMatchTime] = useState('20:00');
  const [overwriteExisting, setOverwriteExisting] = useState(false);
  const [overrides, setOverrides] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState(false);

  const preview = useMemo(
    () => buildMatchdayDatePreview(startDate, matchdays, intervalDays, overrides),
    [startDate, matchdays, intervalDays, overrides],
  );

  const unscheduledMatchdays = useMemo(
    () => matchdays.filter((md) => !existingDatesByMatchday.get(md)).length,
    [matchdays, existingDatesByMatchday],
  );

  if (matchdays.length === 0) return null;

  async function applyDates(event: FormEvent) {
    event.preventDefault();
    if (busy || !startDate) return;
    setBusy(true);
    onError('');
    try {
      const matchdayDates = Object.entries(overrides)
        .filter(([, date]) => /^\d{4}-\d{2}-\d{2}$/.test(date))
        .map(([md, date]) => ({
          matchday: Number(md),
          date,
          time: defaultMatchTime || '20:00',
        }));

      const res = await authenticatedRequest<{
        data: { message: string; updatedCount: number; skippedCount: number };
      }>(`/tournaments/${tournamentId}/fixtures/schedule-matchdays`, {
        method: 'POST',
        body: JSON.stringify({
          startDate,
          intervalDays,
          defaultMatchTime: defaultMatchTime || '20:00',
          timezoneOffsetMinutes: new Date().getTimezoneOffset(),
          overwriteExisting,
          ...(matchdayDates.length > 0 ? { matchdayDates } : {}),
        }),
      });
      await onApplied(res.data.message);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to apply matchday dates.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="theme-panel rounded-2xl border p-5" aria-label="Matchday dates scheduler">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-1.5 text-xs font-black uppercase tracking-[0.18em] text-[var(--theme-primary)]">
            <FcIcon name="calendar" size={14} />
            Matchday Dates
          </p>
          <h2 className="mt-1 text-xl font-black">Day-by-Day Schedule</h2>
          <p className="theme-secondary-text mt-1 text-xs">
            Assign one date per matchday automatically from your start date. Completed &amp; live matches are never changed.
          </p>
        </div>
        {unscheduledMatchdays > 0 ? (
          <span className="rounded-full border border-amber-500/30 bg-amber-500/10 px-3 py-1 text-xs font-bold text-amber-600 dark:text-amber-300">
            {unscheduledMatchdays} matchday{unscheduledMatchdays === 1 ? '' : 's'} need dates
          </span>
        ) : (
          <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
            All matchdays dated
          </span>
        )}
      </div>

      <form onSubmit={(e) => void applyDates(e)} className="mt-4 grid gap-3 md:grid-cols-3">
        <label className="grid gap-1.5 text-xs font-bold theme-secondary-text">
          START DATE (MATCHDAY {matchdays[0]})
          <input
            type="date"
            required
            value={startDate}
            onChange={(e) => setStartDate(e.target.value)}
            className="theme-input min-h-11 rounded-xl border px-3.5 text-sm font-medium"
          />
        </label>

        <label className="grid gap-1.5 text-xs font-bold theme-secondary-text">
          DAYS BETWEEN MATCHDAYS
          <select
            value={intervalDays}
            onChange={(e) => setIntervalDays(Number(e.target.value))}
            className="theme-input min-h-11 rounded-xl border px-3.5 text-sm font-medium"
          >
            <option value={1}>Every day (1 day)</option>
            <option value={2}>Every 2 days</option>
            <option value={3}>Every 3 days</option>
            <option value={7}>Weekly (7 days)</option>
            <option value={0}>Same day (0 days)</option>
          </select>
        </label>

        <label className="grid gap-1.5 text-xs font-bold theme-secondary-text">
          DEFAULT MATCH TIME
          <input
            type="time"
            required
            value={defaultMatchTime}
            onChange={(e) => setDefaultMatchTime(e.target.value)}
            className="theme-input min-h-11 rounded-xl border px-3.5 text-sm font-medium"
          />
        </label>

        {preview.length > 0 ? (
          <div className="md:col-span-3">
            <p className="theme-secondary-text text-[11px] font-bold uppercase tracking-wider">
              Date preview ({preview[0].label} → {preview[preview.length - 1].label})
            </p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {preview.slice(0, 14).map((item) => (
                <span
                  key={item.matchday}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--theme-border)] bg-[var(--theme-elevated)] px-2.5 py-1 text-xs tabular-nums"
                >
                  <strong className="theme-text">MD {item.matchday}</strong>
                  <span className="theme-secondary-text">{item.label}</span>
                </span>
              ))}
              {preview.length > 14 ? (
                <span className="inline-flex items-center px-2 py-1 text-xs theme-muted">
                  +{preview.length - 14} more
                </span>
              ) : null}
            </div>
          </div>
        ) : null}

        <details className="md:col-span-3 rounded-xl border border-[var(--theme-border)] bg-[var(--theme-elevated)]/50 px-3.5 py-2.5">
          <summary className="cursor-pointer text-xs font-bold theme-text">
            Customize individual matchday dates (optional)
          </summary>
          <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
            {preview.map((item) => (
              <label key={item.matchday} className="grid gap-1 text-xs font-semibold theme-secondary-text">
                <span>
                  MD {item.matchday}{' '}
                  <span className="font-normal theme-muted">({formatShortCalendarDate(item.date)})</span>
                </span>
                <input
                  type="date"
                  value={overrides[item.matchday] ?? item.date}
                  onChange={(e) =>
                    setOverrides((prev) => ({
                      ...prev,
                      [item.matchday]: e.target.value,
                    }))
                  }
                  className="theme-input min-h-10 rounded-lg border px-2.5 text-xs font-medium"
                />
              </label>
            ))}
          </div>
        </details>

        <div className="flex flex-wrap items-center justify-between gap-3 md:col-span-3">
          <label className="inline-flex items-center gap-2 text-xs font-medium theme-secondary-text cursor-pointer">
            <input
              type="checkbox"
              checked={overwriteExisting}
              onChange={(e) => setOverwriteExisting(e.target.checked)}
              className="h-4 w-4 rounded accent-[var(--theme-primary)]"
            />
            Replace already scheduled matchday dates
          </label>

          <button
            type="submit"
            disabled={busy || !startDate}
            className="theme-primary-button inline-flex min-h-11 items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
          >
            <FcIcon name="calendar" size={16} />
            {busy ? 'Applying dates…' : 'Apply Matchday Dates'}
          </button>
        </div>
      </form>
    </section>
  );
}
