import assert from 'node:assert/strict';
import { test } from 'node:test';
import { performanceDays, performanceMatches } from '../apps/web/src/lib/player-performance.ts';

const now = new Date('2026-12-02T18:00:00Z');
const match = (id, confirmedAt, outcome, scored = 2, conceded = 1) => ({ id, confirmedAt, outcome, teamGoalsFor: scored, teamGoalsAgainst: conceded });
const days = (matches, range = null, timezone = 'Asia/Kolkata') => performanceDays(matches, range, now, timezone);

test('sorts dates, aggregates multiple results, and calculates transparent form and win rate', () => {
  const result = days([
    match('c', '2026-12-02T10:00:00Z', 'L', 0, 3),
    match('a', '2026-12-01T10:00:00Z', 'W', 3, 0),
    match('b', '2026-12-01T11:00:00Z', 'D', 1, 1),
  ]);
  assert.deepEqual(result.map(d => d.date), ['2026-12-01', '2026-12-02']);
  assert.equal(result[0].matches, 2);
  assert.equal(result[0].form, 4 / 6 * 100);
  assert.equal(result[0].winRate, 50);
  assert.equal(result[0].goalBalance, 3);
  assert.equal(result[1].form, 0);
  assert.equal(result[1].goalBalance, -3);
});

test('one point per match, including multiple matches on one calendar day', () => {
  const input = [match('b', '2026-12-01T11:00:00Z', 'L'), match('a', '2026-12-01T10:00:00Z', 'W')];
  const points = performanceMatches(input, now);
  assert.deepEqual(points.map(p => [p.sequence, p.id]), [[1, 'a'], [2, 'b']]);
  assert.equal(points[0].form, 100);
  assert.equal(points[1].form, 50);
});

test('supports older Android WebViews without toSorted and preserves input order', () => {
  const original = Array.prototype.toSorted;
  try {
    Array.prototype.toSorted = undefined;
    const input = [match('b', '2026-12-01T11:00:00Z', 'L'), match('a', '2026-12-01T10:00:00Z', 'W')];
    assert.deepEqual(performanceMatches(input, now).map(p => p.id), ['a', 'b']);
    assert.deepEqual(input.map(p => p.id), ['b', 'a']);
  } finally {
    Array.prototype.toSorted = original;
  }
});

test('form uses only the five most recent actual results without padding or resetting at display boundaries', () => {
  const input = ['W','W','W','W','W','L','L'].map((outcome,index) => match(String(index), `2026-11-${20 + index}T10:00:00Z`, outcome));
  const points = performanceMatches(input, now);
  assert.deepEqual(points.map(p => p.sampleSize), [1,2,3,4,5,5,5]);
  assert.equal(points[5].form, 80);
  assert.equal(points[6].form, 60);
  assert.equal(points.slice(-1)[0].form, 60);
  assert.equal(points[6].winRate, 60);
});

test('a draw earns one point and rolling form can rise or fall independently of calendar gaps', () => {
  const points = performanceMatches([match('a','2026-11-01T10:00:00Z','L'),match('b','2026-12-01T10:00:00Z','D'),match('c','2026-12-01T11:00:00Z','W')], now);
  assert.equal(points.length, 3);
  assert.equal(points[0].form, 0);
  assert.equal(points[1].form, 1 / 6 * 100);
  assert.equal(points[2].form, 4 / 9 * 100);
});

test('match timeline excludes duplicate, invalid, future and unverified results', () => {
  const a = match('a','2026-12-01T10:00:00Z','W');
  assert.equal(performanceMatches([a,a,match('bad','not-a-date','L'),match('future','2026-12-03T10:00:00Z','W'),match('pending','2026-12-01T10:00:00Z','PENDING')], now).length, 1);
});

test('missing match scores remain unknown, and same-time matches have deterministic order', () => {
  const input = [{id:'b',confirmedAt:'2026-12-01T10:00:00Z',outcome:'L'}, match('a','2026-12-01T10:00:00Z','W',3,1)];
  const points = performanceMatches(input, now);
  assert.deepEqual(points.map(p=>p.id),['a','b']);
  assert.equal(points[0].goalBalance,2);
  assert.equal(points[1].goalBalance,null);
});

test('uses local confirmation date across UTC midnight and includes the first of seven calendar days', () => {
  const input = [match('a', '2026-11-25T18:30:00Z', 'W'), match('b', '2026-11-25T18:29:00Z', 'L')];
  assert.deepEqual(days(input, 7).map(d => d.date), ['2026-11-26']);
  assert.deepEqual(days(input, 7, 'UTC'), []);
});

test('skips idle days, duplicates, future results, invalid dates and invalid outcomes', () => {
  const input = [match('a', '2026-12-01T12:00:00Z', 'W'), match('a', '2026-12-01T12:00:00Z', 'W'),
    match('future', '2026-12-02T19:00:00Z', 'W'), match('bad', 'invalid', 'L'),
    match('pending', '2026-12-02T10:00:00Z', 'PENDING')];
  assert.equal(days(input).length, 1);
  assert.equal(days(input)[0].matches, 1);
  assert.deepEqual(days([], 30), []);
});

test('never invents a zero goal balance when older API data has no team-side scores', () => {
  const input = [match('a', '2026-12-01T12:00:00Z', 'W'), { id: 'b', confirmedAt: '2026-12-01T13:00:00Z', outcome: 'D' }];
  assert.equal(days(input)[0].goalBalance, null);
  assert.equal(days(input)[0].matches, 2);
});

test('calendar ranges work across daylight saving changes and year boundaries', () => {
  const newYear = new Date('2027-01-02T12:00:00Z');
  const input = [match('a', '2026-12-27T12:00:00Z', 'W'), match('b', '2026-12-26T12:00:00Z', 'L')];
  assert.equal(performanceDays(input, 7, newYear, 'America/New_York').length, 1);
  const dst = new Date('2026-11-02T12:00:00Z');
  assert.deepEqual(performanceDays([match('a', '2026-11-01T05:30:00Z', 'W'), match('b', '2026-11-01T06:30:00Z', 'L')], 7, dst, 'America/New_York').map(d => d.matches), [2]);
});
