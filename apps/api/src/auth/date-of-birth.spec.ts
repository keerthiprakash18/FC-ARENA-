import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../database/prisma.service.js';
import {
  DateOfBirthService,
  formatBirthdayOrdinal,
  getBirthdayMatch,
  parseDateOfBirth,
} from './date-of-birth.service.js';

describe('Private date-of-birth validation', () => {
  const now = new Date('2026-11-06T20:00:00Z'); // Already 7 November in India.
  it.each(['1900-01-01', '1996-07-18', '2000-02-29', '2026-11-07'])(
    'preserves date-only value %s without a timezone shift',
    (value) => {
      expect(parseDateOfBirth(value, now).toISOString().slice(0, 10)).toBe(
        value,
      );
    },
  );
  it.each([
    '',
    '1899-12-31',
    '2001-02-29',
    '2025-04-31',
    '2026-11-08',
    '2026-13-01',
    '2000-1-1',
    '2000-01-01T00:00:00Z',
  ])('rejects invalid, impossible or future date %s', (value) => {
    expect.assertions(1);
    try {
      parseDateOfBirth(value, now);
    } catch (error) {
      expect(error).toMatchObject({
        response: { error: { code: 'INVALID_DATE_OF_BIRTH' } },
      });
    }
  });
});

describe('IST birthday calculation and DOB update celebration', () => {
  it('matches birthday in Asia/Kolkata across UTC midnight and handles leap-year Feb 29', () => {
    const istNov7 = new Date('2026-11-06T20:00:00Z'); // 2026-11-07 01:30 IST
    expect(getBirthdayMatch('2000-11-07', istNov7)).toMatchObject({
      isBirthdayToday: true,
      age: 26,
      todayIso: '2026-11-07',
      birthdayKey: '2026:11-07',
    });
    expect(getBirthdayMatch('2000-11-06', istNov7).isBirthdayToday).toBe(false);

    // Non-leap year celebrates Feb 29 on Feb 28 in IST.
    const nonLeapFeb28 = new Date('2026-02-28T10:00:00Z');
    expect(getBirthdayMatch('2000-02-29', nonLeapFeb28)).toMatchObject({
      isBirthdayToday: true,
      age: 26,
      birthdayKey: '2026:02-29',
    });
    // Leap year waits for actual Feb 29.
    const leapFeb28 = new Date('2028-02-28T10:00:00Z');
    expect(getBirthdayMatch('2000-02-29', leapFeb28).isBirthdayToday).toBe(false);

    expect(formatBirthdayOrdinal(21)).toBe('21st');
    expect(formatBirthdayOrdinal(22)).toBe('22nd');
    expect(formatBirthdayOrdinal(23)).toBe('23rd');
    expect(formatBirthdayOrdinal(12)).toBe('12th');
  });

  it('returns birthday confirmation immediately when updated to today in IST', async () => {
    const updateMany = vi.fn(async () => ({ count: 1 }));
    const prisma = { user: { updateMany } } as unknown as PrismaService;
    const service = new DateOfBirthService(prisma);

    const todayMatch = getBirthdayMatch('1999-01-01');
    const [todayYear, todayMonth, todayDay] = todayMatch.todayIso.split('-');
    const birthdayValue = `${Number(todayYear) - 25}-${todayMonth}-${todayDay}`;

    const res = await service.update('player-1', birthdayValue);
    expect(res.data).toMatchObject({
      dateOfBirth: birthdayValue,
      isBirthdayToday: true,
      age: 25,
    });
    expect(res.data.message).toContain('Happy Birthday');
  });
});
