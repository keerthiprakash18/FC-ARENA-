export interface MatchdayDateOverride {
  matchday: number;
  date: string;
  time?: string;
}

export interface MatchdayScheduleInput {
  startDate?: string;
  intervalDays?: number;
  defaultMatchTime?: string;
  timezoneOffsetMinutes?: number;
  matchdayDates?: MatchdayDateOverride[];
}

const DEFAULT_MATCH_TIME = '20:00';
const DEFAULT_IST_OFFSET_MINUTES = -330; // IST = UTC+05:30 (matches JS getTimezoneOffset())

export function isValidCalendarDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const [year, month, day] = dateStr.split('-').map(Number);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

/**
 * Converts a local calendar date (`YYYY-MM-DD`) and local clock time (`HH:mm`)
 * using JS getTimezoneOffset() convention (IST = -330) into an exact UTC Date.
 */
export function localDateTimeToUtc(
  dateStr: string,
  timeStr: string,
  timezoneOffsetMinutes: number,
): Date {
  const [year, month, day] = dateStr.split('-').map(Number);
  const [hour, minute] = timeStr.split(':').map(Number);
  const utcMs =
    Date.UTC(year, month - 1, day, hour, minute, 0, 0) +
    timezoneOffsetMinutes * 60_000;
  return new Date(utcMs);
}

export function addCalendarDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + days));
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function resolveMatchdayDateMap(
  matchdays: number[],
  input: MatchdayScheduleInput,
): Map<number, { date: string; time: string; scheduledAt: Date }> {
  const unique = Array.from(new Set(matchdays)).sort((a, b) => a - b);
  const defaultTime = input.defaultMatchTime ?? DEFAULT_MATCH_TIME;
  const interval = input.intervalDays ?? 1;
  const offset = input.timezoneOffsetMinutes ?? DEFAULT_IST_OFFSET_MINUTES;
  const overrides = new Map<number, MatchdayDateOverride>();
  for (const item of input.matchdayDates ?? []) {
    if (isValidCalendarDate(item.date)) {
      overrides.set(item.matchday, item);
    }
  }

  const resolved = new Map<number, { date: string; time: string; scheduledAt: Date }>();
  const baseValid = input.startDate ? isValidCalendarDate(input.startDate) : false;

  unique.forEach((matchday, index) => {
    const override = overrides.get(matchday);
    if (override) {
      const time = override.time ?? defaultTime;
      resolved.set(matchday, {
        date: override.date,
        time,
        scheduledAt: localDateTimeToUtc(override.date, time, offset),
      });
      return;
    }

    if (baseValid && input.startDate) {
      const date = addCalendarDays(input.startDate, index * interval);
      resolved.set(matchday, {
        date,
        time: defaultTime,
        scheduledAt: localDateTimeToUtc(date, defaultTime, offset),
      });
    }
  });

  return resolved;
}
