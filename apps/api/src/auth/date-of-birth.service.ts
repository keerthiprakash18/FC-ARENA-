import {
  BadRequestException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from '../database/prisma.service.js';

export interface BirthdayMatchResult {
  isBirthdayToday: boolean;
  age: number | null;
  todayIso: string;
  monthDay: string | null;
  birthdayKey: string | null;
  eventAt: Date;
}

function todayPartsInIndia(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)!.value;
  const yearStr = part('year');
  const monthStr = part('month');
  const dayStr = part('day');
  return {
    year: Number(yearStr),
    month: Number(monthStr),
    day: Number(dayStr),
    isoDay: `${yearStr}-${monthStr}-${dayStr}`,
    monthDay: `${monthStr}-${dayStr}`,
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function formatBirthdayOrdinal(age: number): string {
  const mod100 = age % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${age}th`;
  switch (age % 10) {
    case 1:
      return `${age}st`;
    case 2:
      return `${age}nd`;
    case 3:
      return `${age}rd`;
    default:
      return `${age}th`;
  }
}

export function getBirthdayMatch(
  dateOfBirth: Date | string | null | undefined,
  now = new Date(),
): BirthdayMatchResult {
  const today = todayPartsInIndia(now);
  const eventAt = new Date(`${today.isoDay}T00:00:00.000+05:30`);
  if (!dateOfBirth) {
    return {
      isBirthdayToday: false,
      age: null,
      todayIso: today.isoDay,
      monthDay: null,
      birthdayKey: null,
      eventAt,
    };
  }
  const isoDob =
    dateOfBirth instanceof Date
      ? dateOfBirth.toISOString().slice(0, 10)
      : dateOfBirth.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(isoDob)) {
    return {
      isBirthdayToday: false,
      age: null,
      todayIso: today.isoDay,
      monthDay: null,
      birthdayKey: null,
      eventAt,
    };
  }
  const [birthYear, birthMonth, birthDay] = isoDob.split('-').map(Number);
  const exactMatch = birthMonth === today.month && birthDay === today.day;
  const leapFallback =
    !isLeapYear(today.year) &&
    birthMonth === 2 &&
    birthDay === 29 &&
    today.month === 2 &&
    today.day === 28;
  const isBirthdayToday = exactMatch || leapFallback;
  const age = today.year - birthYear;
  const monthDay = `${String(birthMonth).padStart(2, '0')}-${String(birthDay).padStart(2, '0')}`;
  return {
    isBirthdayToday,
    age: age >= 1 ? age : null,
    todayIso: today.isoDay,
    monthDay,
    birthdayKey: isBirthdayToday ? `${today.year}:${monthDay}` : null,
    eventAt,
  };
}

export function parseDateOfBirth(value: string, now = new Date()): Date {
  const { isoDay: today } = todayPartsInIndia(now);
  const date = new Date(`${value}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    !Number.isFinite(date.getTime()) ||
    date.toISOString().slice(0, 10) !== value ||
    value < '1900-01-01' ||
    value > today
  ) {
    throw new BadRequestException({
      success: false,
      data: null,
      error: {
        code: 'INVALID_DATE_OF_BIRTH',
        message: 'Enter a real date of birth between 1 January 1900 and today.',
      },
    });
  }
  return date;
}

@Injectable()
export class DateOfBirthService {
  constructor(private readonly prisma: PrismaService) {}

  async update(userId: string, value: string) {
    const dateOfBirth = parseDateOfBirth(value);
    const result = await this.prisma.user.updateMany({
      // An in-flight request must not restore personal data after account deletion.
      where: { id: userId, status: 'ACTIVE' },
      data: { dateOfBirth },
    });
    if (result.count !== 1)
      throw new UnauthorizedException({
        success: false,
        data: null,
        error: {
          code: 'ACCOUNT_NOT_ACTIVE',
          message:
            'Sign in to an active account before updating your date of birth.',
        },
      });
    const birthday = getBirthdayMatch(dateOfBirth);
    return {
      success: true,
      data: {
        dateOfBirth: dateOfBirth.toISOString().slice(0, 10),
        isBirthdayToday: birthday.isBirthdayToday,
        age: birthday.age,
        message: birthday.isBirthdayToday
          ? 'Date of birth saved. Happy Birthday!'
          : 'Date of birth saved.',
      },
      error: null,
    };
  }
}
