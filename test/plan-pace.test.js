'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readingOf, cleanReadings, addReading, paceOf } = require('../plan-pace');

const MIN = 60000;
const HOUR = 60 * MIN;
const T0 = Date.parse('2026-12-22T12:00:00Z');

/** A reading every 5 minutes, the last one at T0. */
const every5 = (percents, resetsAtMs, key = 'five') => percents.map((percent, i) => ({
  atMs: T0 - (percents.length - 1 - i) * 5 * MIN, five: null, week: null, [key]: { percent, resetsAtMs },
}));

test('at a steady pace the limit is met at the time that follows from it', () => {
  const readings = every5([50, 52, 54, 56, 58, 60, 62], T0 + 4 * HOUR);
  // 12 percent in 30 minutes, 38 left: 95 minutes.
  assert.deepEqual(paceOf(readings, 'five', T0), { kind: 'until', atMs: T0 + 95 * MIN });
  assert.deepEqual(paceOf(every5([50, 52, 54, 56, 58, 60, 62], T0 + HOUR), 'five', T0), { kind: 'lasts' });
});

test('only the last 30 minutes count', () => {
  const readings = every5([0, 20, 40, 40, 40, 40, 40, 40, 40, 40], T0 + 3 * HOUR);
  assert.deepEqual(paceOf(readings, 'five', T0), { kind: 'lasts' });
});

test('nothing is said without enough readings, for an old one, or for a span that is over', () => {
  const reset = T0 + 4 * HOUR;
  assert.equal(paceOf([], 'five', T0), null);
  assert.equal(paceOf(every5([10, 40], reset), 'five', T0), null);
  assert.equal(paceOf(every5([10, 20, 30], reset), 'five', T0), null, '10 minutes');
  assert.ok(paceOf(every5([10, 20, 30, 40], reset), 'five', T0), '15 minutes');
  assert.equal(paceOf(every5([10, 20, 30, 40], reset), 'five', T0 + 13 * MIN), null, 'an old reading');
  assert.equal(paceOf(every5([10, 20, 30, 40], T0), 'five', T0), null);
  assert.equal(paceOf(every5([10, 20, 30, 40], reset), 'week', T0), null, 'no such limit');
  assert.equal(paceOf(every5([40, 30, 30, 30], reset), 'five', T0), null, 'it went down');
});

test('whole percents: nothing is said when the rounding alone would decide', () => {
  // One percent in 30 minutes can be nearly none or nearly two: a week is too long for that.
  assert.equal(paceOf(every5([20, 20, 20, 20, 20, 21, 21], T0 + 100 * HOUR, 'week'), 'week', T0), null);
  assert.equal(paceOf(every5([20, 20, 20, 20, 20, 20, 20], T0 + 100 * HOUR, 'week'), 'week', T0), null);
  assert.deepEqual(paceOf(every5([20, 20, 20, 20, 20, 20, 20], T0 + 30 * HOUR, 'week'), 'week', T0), { kind: 'lasts' });
  assert.equal(paceOf(every5([20.1, 20.1, 20.1, 20.1, 20.1, 20.1, 20.6], T0 + 90 * HOUR, 'week'), 'week', T0).kind, 'until');
});

test('a limit that began anew counts from there, also when its end is named a second differently', () => {
  const old = every5([90, 95, 99], T0 - 20 * MIN).map((one) => ({ ...one, atMs: one.atMs - 20 * MIN }));
  const now = every5([1, 2, 3, 4], T0 + 5 * HOUR);
  now[1].five.resetsAtMs += 1000;
  assert.deepEqual(paceOf([...old, ...now], 'five', T0), { kind: 'lasts' });
  assert.deepEqual(paceOf(every5([97, 99, 100], T0 + HOUR), 'five', T0), { kind: 'reached' });
});

test('the readings of the service: both shapes, not those of one model, none without a time', () => {
  const bucket = (key, percent, more) => ({ key, percent, resetsAtMs: T0, ...more });
  assert.deepEqual(readingOf({ fetchedAtMs: 5, buckets: [bucket('five_hour', 12), bucket('seven_day', 30), bucket('session', 13)] }),
    { atMs: 5, five: { percent: 12, resetsAtMs: T0 }, week: { percent: 30, resetsAtMs: T0 } });
  assert.deepEqual(readingOf({ fetchedAtMs: 5, buckets: [bucket('session', 13), bucket('weekly_all', 1, { model: 'Opus' })] }),
    { atMs: 5, five: { percent: 13, resetsAtMs: T0 }, week: null });
  assert.equal(readingOf({ fetchedAtMs: 5, buckets: [bucket('session', 13, { resetsAtMs: null })] }), null);
  assert.equal(readingOf({ kind: 'unknown', reason: 'network' }), null);
});

test('the list keeps eight hours, takes a reading once, and drops what a clock set back made later', () => {
  const one = (atMs) => ({ atMs, five: { percent: 1, resetsAtMs: T0 }, week: null });
  const list = [one(T0 - 9 * HOUR), one(T0 - HOUR)];
  assert.equal(addReading(list, one(T0 - HOUR)), list);
  assert.equal(addReading(list, null), list);
  assert.deepEqual(addReading(list, one(T0)).map((r) => r.atMs), [T0 - HOUR, T0]);
  assert.deepEqual(addReading(list, one(T0 - 2 * HOUR)).map((r) => r.atMs), [T0 - 9 * HOUR, T0 - 2 * HOUR]);
  assert.deepEqual(cleanReadings([one(T0 + 1), one(T0 - 9 * HOUR), null, { atMs: T0, five: 'x' }, one(T0 - 5)], T0), [one(T0 - 5)]);
  assert.deepEqual(cleanReadings('x', T0), []);
});
