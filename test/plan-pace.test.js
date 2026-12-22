'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readingOf, cleanReadings, addReading, paceOf, averageOf } = require('../plan-pace');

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
  assert.deepEqual(paceOf(readings, 'five', T0), { kind: 'until', atMs: T0 + 95 * MIN, spanMs: 30 * MIN });
  assert.deepEqual(paceOf(every5([50, 52, 54, 56, 58, 60, 62], T0 + HOUR), 'five', T0), { kind: 'lasts', spanMs: 30 * MIN });
});

test('only the last hour counts', () => {
  const readings = every5([0, 20, ...Array(13).fill(40)], T0 + 3 * HOUR);
  assert.deepEqual(paceOf(readings, 'five', T0), { kind: 'lasts', spanMs: HOUR });
  const short = every5([0, 20, ...Array(7).fill(40)], T0 + 3 * HOUR);
  assert.equal(paceOf(short, 'five', T0).kind, 'until', 'half an hour ago it still rose');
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
  // Two percent can be one or three: the time could be half or three times as far away.
  assert.equal(paceOf(every5([92, 92, 92, 93, 93, 93, 94], T0 + 4 * HOUR), 'five', T0), null);
  assert.equal(paceOf(every5([89, 89, 90, 90, 91, 91, 92], T0 + 4 * HOUR), 'five', T0).kind, 'until');
});

test('an hour says nothing about the days after it', () => {
  const days = (percents, hours) => paceOf(every5(percents, T0 + hours * HOUR, 'week'), 'week', T0);
  assert.equal(days([20, 21, 22, 23, 24, 25, 26], 100), null, 'a busy half hour: used up in 6 hours, if the user never slept');
  assert.equal(days([20.1, 20.1, 20.1, 20.1, 20.1, 20.1, 20.6], 90), null);
  assert.equal(days([20, 20, 20, 20, 20, 20, 20], 30), null, 'a break: it need not last');
  assert.equal(days([60, 62, 64, 66, 68, 70, 72], 100).kind, 'until');
  assert.deepEqual(days([20, 20, 20, 20, 20, 20, 20], 4), { kind: 'lasts', spanMs: 30 * MIN });
});

test('nothing is said over a reading that went down in between, or for one from the future', () => {
  assert.equal(paceOf(every5([50, 60, 70, 40, 50, 60, 70], T0 + 4 * HOUR), 'five', T0), null);
  assert.equal(paceOf(every5([50, 52, 54, 56, 58, 60, 62], T0 + 4 * HOUR), 'five', T0 - HOUR), null, 'the clock was set back');
});

test('a limit that began anew counts from there, also when its end is named a second differently', () => {
  const old = every5([90, 95, 99], T0 - 20 * MIN).map((one) => ({ ...one, atMs: one.atMs - 20 * MIN }));
  const now = every5([1, 2, 3, 4], T0 + 5 * HOUR);
  now[1].five.resetsAtMs += 1000;
  assert.deepEqual(paceOf([...old, ...now], 'five', T0), { kind: 'lasts', spanMs: 15 * MIN });
  assert.deepEqual(paceOf(every5([97, 99, 100], T0 + HOUR), 'five', T0), { kind: 'reached' });
});

test('the readings of the service: both shapes, not those of one model, none without a time', () => {
  const bucket = (key, percent, more) => ({ key, percent, resetsAtMs: T0, ...more });
  assert.deepEqual(readingOf({ fetchedAtMs: 5, buckets: [bucket('five_hour', 12), bucket('seven_day', 30), bucket('session', 13)] }),
    { atMs: 5, five: { percent: 12, resetsAtMs: T0 }, week: { percent: 30, resetsAtMs: T0 } });
  assert.deepEqual(readingOf({ fetchedAtMs: 5, buckets: [bucket('session', 13), bucket('weekly_all', 1, { model: 'Opus' })] }),
    { atMs: 5, five: { percent: 13, resetsAtMs: T0 }, week: null, others: [{ key: 'weekly_all:Opus', name: 'Week (Opus)', percent: 1, resetsAtMs: T0 }] });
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

test('a plan with more limits than two: each is there once, under a name that can be read, and has a pace', () => {
  const bucket = (key, percent, more) => ({ key, percent, resetsAtMs: T0 + 4 * HOUR, source: 'limits', ...more });
  const others = (buckets) => readingOf({ fetchedAtMs: T0, buckets }).others?.map((one) => [one.name, one.percent]);
  assert.equal(others([bucket('session', 5), bucket('weekly_all', 6)]), undefined);
  assert.deepEqual(others([
    bucket('five_hour', 5, { source: 'top-level' }), bucket('session', 5), bucket('weekly_scoped', 40, { model: 'Fable' }), bucket('weekly_scoped', 50, { model: 'Opus' }),
    bucket('seven_day_opus', 49.6, { source: 'top-level' }), bucket('seven_day_apps', 7, { source: 'top-level' }), bucket('monthly_all', 8), bucket('daily', 9, { model: 'Opus' }),
    bucket('no_end', 9, { resetsAtMs: null }),
  ]), [['Week (Fable)', 40], ['Week (Opus)', 50], ['Monthly all', 8], ['Opus (Daily)', 9], ['Week (Apps)', 7]]);
  const readings = [50, 60, 70, 80].map((percent, i) => ({ atMs: T0 - (3 - i) * 5 * MIN, five: null, week: null, others: [{ key: 'x', name: 'X', percent, resetsAtMs: T0 + 4 * HOUR }] }));
  assert.deepEqual(paceOf(readings, 'x', T0), { kind: 'until', atMs: T0 + 10 * MIN, spanMs: 15 * MIN });
  assert.equal(paceOf(readings, 'y', T0), null);
  assert.equal(cleanReadings(readings, T0).length, 4);
  assert.deepEqual(cleanReadings([{ ...readings[0], others: [{ key: 'x' }] }, { ...readings[0], others: 'x' }], T0), []);
});

test('five hours that have not begun are at 0 percent, and only when the service says so', () => {
  const week = { key: 'seven_day', percent: 6, resetsAtMs: T0 };
  assert.equal(readingOf({ fetchedAtMs: 5, buckets: [week, { key: 'five_hour', percent: 0, resetsAtMs: null }] }).fiveRests, true);
  assert.equal(readingOf({ fetchedAtMs: 5, buckets: [week] }).fiveRests, undefined);
  assert.equal(readingOf({ fetchedAtMs: 5, buckets: [week, { key: 'five_hour', percent: 9, resetsAtMs: null }] }).fiveRests, undefined);
});

test('a week, when the rest of it goes like what has passed', () => {
  const DAY = 24 * HOUR;
  const after = (days, percent, key = 'week', nowMs = T0) => averageOf([{ atMs: T0, five: null, week: { percent, resetsAtMs: T0 + (7 - days) * DAY } }], key, nowMs);
  assert.deepEqual(after(3.5, 40), { kind: 'lasts', percent: 80, isWhole: true });
  assert.deepEqual(after(3, 60), { kind: 'until', atMs: T0 + 2 * DAY, isWhole: true }); // 20 a day
  assert.equal(after(0.9, 60), null, 'the first day says nothing about the others');
  assert.equal(after(3.5, 50), null, '49 lasts, 51 does not: the rounding would decide');
  assert.deepEqual(after(3.5, 50.5)?.kind, 'until', 'an exact number');
  assert.equal(after(3, 100), null, 'used up');
  assert.equal(after(3, 60, 'five'), null);
  assert.equal(after(3, 60, 'week', T0 - MIN), null, 'the clock was set back');
  assert.equal(after(3, 60, 'week', T0 + 13 * MIN), null, 'an old reading');
  assert.equal(after(7, 60), null, 'it has begun anew');
  assert.equal(averageOf([], 'week', T0), null);
});
