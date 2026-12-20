import { describe, expect, it } from 'vitest';
import {
  addCalendarDays,
  isValidCalendarDate,
  localDateTimeToUtc,
  resolveMatchdayDateMap,
} from './matchday-schedule.js';

describe('matchday-schedule', () => {
  it('validates real calendar dates and rejects impossible dates', () => {
    expect(isValidCalendarDate('2026-12-20')).toBe(true);
    expect(isValidCalendarDate('2024-02-29')).toBe(true);
    expect(isValidCalendarDate('2026-02-29')).toBe(false);
    expect(isValidCalendarDate('2026-13-01')).toBe(false);
    expect(isValidCalendarDate('20-12-2026')).toBe(false);
  });

  it('adds calendar days across month and year boundaries without DST drift', () => {
    expect(addCalendarDays('2026-12-30', 1)).toBe('2026-12-31');
    expect(addCalendarDays('2026-12-30', 2)).toBe('2027-01-01');
    expect(addCalendarDays('2026-12-20', 0)).toBe('2026-12-20');
  });

  it('converts IST local date and time (offset -330) to exact UTC Date', () => {
    const utc = localDateTimeToUtc('2026-12-20', '20:00', -330);
    expect(utc.toISOString()).toBe('2026-12-20T14:30:00.000Z');
  });

  it('assigns day-by-day dates and applies per-matchday overrides cleanly', () => {
    const map = resolveMatchdayDateMap([3, 1, 2, 1], {
      startDate: '2026-12-20',
      intervalDays: 1,
      defaultMatchTime: '20:00',
      timezoneOffsetMinutes: -330,
      matchdayDates: [{ matchday: 3, date: '2026-12-27', time: '18:30' }],
    });

    expect(map.size).toBe(3);
    expect(map.get(1)?.date).toBe('2026-12-20');
    expect(map.get(1)?.scheduledAt.toISOString()).toBe('2026-12-20T14:30:00.000Z');
    expect(map.get(2)?.date).toBe('2026-12-21');
    expect(map.get(2)?.scheduledAt.toISOString()).toBe('2026-12-21T14:30:00.000Z');
    expect(map.get(3)?.date).toBe('2026-12-27');
    expect(map.get(3)?.scheduledAt.toISOString()).toBe('2026-12-27T13:00:00.000Z');
  });

  it('supports weekly intervals cleanly', () => {
    const map = resolveMatchdayDateMap([1, 2, 3], {
      startDate: '2026-12-20',
      intervalDays: 7,
      defaultMatchTime: '21:00',
      timezoneOffsetMinutes: -330,
    });
    expect(map.get(1)?.date).toBe('2026-12-20');
    expect(map.get(2)?.date).toBe('2026-12-27');
    expect(map.get(3)?.date).toBe('2027-01-03');
  });
});
