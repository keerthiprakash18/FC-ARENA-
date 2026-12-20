export function addDaysToIsoDate(dateStr: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return '';
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day + days));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function formatShortCalendarDate(dateStr: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return dateStr;
  const [year, month, day] = dateStr.split('-').map(Number);
  const d = new Date(Date.UTC(year, month - 1, day, 12, 0, 0));
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  }).format(d);
}

export function buildMatchdayDatePreview(
  startDate: string,
  matchdays: number[],
  intervalDays: number,
  overrides?: Record<number, string>,
): Array<{ matchday: number; date: string; label: string }> {
  const unique = Array.from(new Set(matchdays)).sort((a, b) => a - b);
  return unique
    .map((matchday, index) => {
      const custom = overrides?.[matchday]?.trim();
      const date =
        custom && /^\d{4}-\d{2}-\d{2}$/.test(custom)
          ? custom
          : startDate && /^\d{4}-\d{2}-\d{2}$/.test(startDate)
            ? addDaysToIsoDate(startDate, index * Math.max(0, intervalDays))
            : '';
      return {
        matchday,
        date,
        label: date ? formatShortCalendarDate(date) : '',
      };
    })
    .filter((item) => Boolean(item.date));
}

export function formatFixtureDateShort(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
  }).format(d);
}

export function formatFixtureDateLong(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(d);
}

export function formatFixtureTime(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(d);
}

function localDayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function formatMatchdayDateRange(
  isos: Array<string | null | undefined>,
  compact = false,
): string | null {
  const valid = isos
    .filter((v): v is string => Boolean(v) && !Number.isNaN(new Date(v!).getTime()))
    .sort((a, b) => new Date(a).getTime() - new Date(b).getTime());
  if (!valid.length) return null;

  const firstKey = localDayKey(valid[0]);
  const lastKey = localDayKey(valid[valid.length - 1]);
  if (firstKey === lastKey) {
    return compact ? formatFixtureDateShort(valid[0]) : formatFixtureDateLong(valid[0]);
  }
  const firstLabel = formatFixtureDateShort(valid[0]);
  const lastLabel = compact ? formatFixtureDateShort(valid[valid.length - 1]) : formatFixtureDateLong(valid[valid.length - 1]);
  return `${firstLabel} – ${lastLabel}`;
}
