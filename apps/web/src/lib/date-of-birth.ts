export interface BirthdayStatus {
  isBirthdayToday: boolean;
  age: number | null;
  todayIso: string;
  monthDay: string | null;
  celebrationKey: string | null;
}

const DISMISS_PREFIX = "fc-arena:birthday-dismissed:";
const dismissedFallback = new Set<string>();

function todayPartsForBirthDate(now = new Date()) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const part = (type: string) =>
    parts.find((item) => item.type === type)!.value;
  const yearStr = part("year");
  const monthStr = part("month");
  const dayStr = part("day");
  return {
    year: Number(yearStr),
    month: Number(monthStr),
    day: Number(dayStr),
    isoDay: `${yearStr}-${monthStr}-${dayStr}`,
  };
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export function todayForBirthDate(now = new Date()) {
  return todayPartsForBirthDate(now).isoDay;
}

export function validDateOfBirth(value: string) {
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value < "1900-01-01" ||
    value > todayForBirthDate()
  )
    return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
  );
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

export function getBirthdayStatus(
  dateOfBirth: string | null | undefined,
  now = new Date(),
): BirthdayStatus {
  const today = todayPartsForBirthDate(now);
  if (typeof dateOfBirth !== "string") {
    return {
      isBirthdayToday: false,
      age: null,
      todayIso: today.isoDay,
      monthDay: null,
      celebrationKey: null,
    };
  }
  const trimmed = dateOfBirth.trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return {
      isBirthdayToday: false,
      age: null,
      todayIso: today.isoDay,
      monthDay: null,
      celebrationKey: null,
    };
  }
  const [birthYear, birthMonth, birthDay] = trimmed.split("-").map(Number);
  const exactMatch = birthMonth === today.month && birthDay === today.day;
  const leapFallback =
    !isLeapYear(today.year) &&
    birthMonth === 2 &&
    birthDay === 29 &&
    today.month === 2 &&
    today.day === 28;
  const isBirthdayToday = exactMatch || leapFallback;
  const age = today.year - birthYear;
  const monthDay = `${String(birthMonth).padStart(2, "0")}-${String(birthDay).padStart(2, "0")}`;
  return {
    isBirthdayToday,
    age: age >= 1 ? age : null,
    todayIso: today.isoDay,
    monthDay,
    celebrationKey: isBirthdayToday ? `${today.year}:${monthDay}` : null,
  };
}

export function isBirthdayBannerDismissed(
  userId: string,
  celebrationKey: string,
): boolean {
  const key = `${DISMISS_PREFIX}${userId}:${celebrationKey}`;
  if (dismissedFallback.has(key)) return true;
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(key) === "1";
  } catch {
    return false;
  }
}

export function dismissBirthdayBanner(userId: string, celebrationKey: string) {
  const key = `${DISMISS_PREFIX}${userId}:${celebrationKey}`;
  dismissedFallback.add(key);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(key, "1");
  } catch {
    // Storage may be restricted in hardened WebViews.
  }
}

export function clearBirthdayBannerDismissal(
  userId: string,
  celebrationKey: string,
) {
  const key = `${DISMISS_PREFIX}${userId}:${celebrationKey}`;
  dismissedFallback.delete(key);
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(key);
  } catch {
    // Storage may be restricted in hardened WebViews.
  }
}
