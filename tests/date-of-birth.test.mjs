import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  clearBirthdayBannerDismissal,
  dismissBirthdayBanner,
  formatBirthdayOrdinal,
  getBirthdayStatus,
  isBirthdayBannerDismissed,
  todayForBirthDate,
  validDateOfBirth,
} from '../apps/web/src/lib/date-of-birth.ts';
import { needsRequiredProfile, signedInDestination } from '../apps/web/src/lib/required-profile.ts';

test('birth-date calendar follows the app day across midnight in India', () => {
  assert.equal(todayForBirthDate(new Date('2026-11-06T20:00:00Z')), '2026-11-07');
});
test('birth-date field accepts real date-only values and rejects invalid calendars and future values', () => {
  for (const value of ['1900-01-01', '2000-02-29', '1996-07-18']) assert.equal(validDateOfBirth(value), true);
  for (const value of ['', '1899-12-31', '2001-02-29', '2025-04-31', '2999-01-01', '2000-1-1', '2000-01-01T00:00:00Z']) assert.equal(validDateOfBirth(value), false);
});

test('birthday status matches Asia/Kolkata dates including leap-year fallback and dismissal lifecycle', () => {
  const nov7Ist = new Date('2026-11-06T20:00:00Z');
  const hit = getBirthdayStatus('2001-11-07', nov7Ist);
  assert.equal(hit.isBirthdayToday, true);
  assert.equal(hit.age, 25);
  assert.equal(hit.celebrationKey, '2026:11-07');
  assert.equal(formatBirthdayOrdinal(25), '25th');

  const miss = getBirthdayStatus('2001-11-06', nov7Ist);
  assert.equal(miss.isBirthdayToday, false);
  assert.equal(miss.celebrationKey, null);

  const leapNonLeap = getBirthdayStatus('2000-02-29', new Date('2026-02-28T10:00:00Z'));
  assert.equal(leapNonLeap.isBirthdayToday, true);
  assert.equal(leapNonLeap.age, 26);

  dismissBirthdayBanner('u1', '2026:11-07');
  assert.equal(isBirthdayBannerDismissed('u1', '2026:11-07'), true);
  clearBirthdayBannerDismissal('u1', '2026:11-07');
  assert.equal(isBirthdayBannerDismissed('u1', '2026:11-07'), false);
});

test('DateOfBirthForm syncs cached user DOB and notifies celebration listeners', () => {
  const form = fs.readFileSync('apps/web/src/components/profile/date-of-birth-form.tsx', 'utf8');
  assert.match(form, /syncCurrentUserDateOfBirth/);
  assert.match(form, /clearBirthdayBannerDismissal/);
  assert.match(form, /fc-arena:birth-date-saved/);
  assert.match(form, /fc-arena:notifications-changed/);
});

test('date of birth is the first required profile step until an existing account adds it', () => {
  const missingDate = { dateOfBirth: null, phoneNumber: '+919876543210' };
  assert.equal(needsRequiredProfile(missingDate), true);
  assert.equal(signedInDestination(missingDate), '/profile/date-of-birth');
  assert.equal(
    signedInDestination({ dateOfBirth: null, phoneNumber: null }),
    '/profile/date-of-birth',
  );
});

test('accounts with a saved date but no required phone continue to profile completion', () => {
  assert.equal(
    signedInDestination({ dateOfBirth: '1996-07-18', phoneNumber: null }),
    '/profile/complete',
  );
  assert.equal(
    signedInDestination({
      dateOfBirth: '1996-07-18',
      phoneNumber: '+919876543210',
    }),
    '/dashboard',
  );
});
