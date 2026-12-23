'use strict';
// "What used my limit": what main asks and tells (limit-why.js), and the words of the page (public/limit-why.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { spanOf, lastRise, isFast } = require('../limit-why');
const { familyOf, canSay, shareText, linesOf, marksOf, riseText } = require('../public/limit-why');
const { boot, T0 } = require('../test-support/plan-use-boot');

const MIN = 60000, HOUR = 60 * MIN, DAY = 24 * HOUR;
const RESETS = T0 + 3 * DAY;
const settle = () => new Promise((resolve) => setImmediate(resolve));

test('a limit of one model counts only that model; one that names none is not asked about', () => {
  assert.deepEqual(['five', 'week', 'seven_day_opus', 'weekly_scoped:Sonnet 5.5', 'weekly_scoped:Opus', 'seven_day_oauth_apps'].map(familyOf), ['', '', 'opus', 'sonnet-5-5', 'opus', '']);
  assert.deepEqual(['five', 'week', 'seven_day_opus', 'seven_day_oauth_apps'].map(canSay), [true, true, true, false]);
});

test('the spans: since the limit began, whole steps, and nothing that is no span', () => {
  const reading = { atMs: T0, five: { percent: 1, resetsAtMs: T0 + HOUR + 20 * MIN }, week: { percent: 1, resetsAtMs: RESETS }, others: [{ key: 'seven_day_opus', percent: 1, resetsAtMs: RESETS + DAY }] };
  const five = spanOf('five', 'five', reading, T0);
  assert.deepEqual([five.fromMs, five.exact, five.stepMs], [T0 + HOUR + 20 * MIN - 5 * HOUR, true, 15 * MIN]);
  assert.equal(five.binsFromMs, five.fromMs - 5 * MIN, 'a quarter of an hour begins at a quarter');
  assert.equal(spanOf('week', 'week', reading, T0).fromMs, RESETS - 7 * DAY);
  assert.equal(spanOf('week', 'seven_day_opus', reading, T0).fromMs, RESETS - 6 * DAY);
  assert.deepEqual([spanOf('week', 'week', undefined, T0).exact, spanOf('hour', 'week', reading, T0).fromMs], [false, T0 - HOUR]);
  for (const wrong of [{}, { fromMs: 2, toMs: 1 }, { fromMs: 'x', toMs: 5 }, { fromMs: 0, toMs: 30 * DAY }]) assert.equal(spanOf(wrong, 'week', reading, T0), null);
});

test('the rise of the last hour is counted from where it began', () => {
  const readings = [38, 38, 38, 41, 47].map((percent, i) => ({ atMs: T0 + i * 5 * MIN, week: { percent, resetsAtMs: RESETS + i } }));
  assert.deepEqual(lastRise(readings, 'week'), { points: 9, fromMs: T0 + 10 * MIN, toMs: T0 + 20 * MIN });
  assert.equal(lastRise(readings.slice(0, 3), 'week'), null);
  assert.equal(lastRise([], 'week'), null);
  assert.deepEqual([isFast(9, 'week', 2), isFast(9, 'week', 4), isFast(3, 'week', 0.1), isFast(7, 'week', null), isFast(8, 'week', null)], [true, false, false, false, true]);
});

test('a number that went down, or another account, is no rise of the last hour', () => {
  const of = (...all) => all.map(([percent, resetsAtMs = RESETS], i) => ({ atMs: T0 + i * 5 * MIN, week: { percent, resetsAtMs } }));
  assert.equal(lastRise(of([60], [0], [60]), 'week'), null);
  assert.equal(lastRise(of([60], [58], [64]), 'week'), null);
  assert.equal(lastRise(of([60], [70, RESETS + DAY], [66]), 'week'), null, 'what the other account did lies between');
  assert.equal(lastRise(of([60], [2, RESETS + DAY], [7, RESETS + DAY]), 'week').points, 5);
});

function told({ usual = 1, outside = 0, sessions = [{ sessionId: 's1', share: 0.6, title: null }], ...more } = {}) {
  const h = boot({ rise: true, limit: async () => ({ usual, outside }), recent: async () => ({ sessions }), ...more });
  h.rises = () => h.sent.filter(([, channel]) => channel === 'plan-use-rise').map(([to, , rise]) => ({ to, ...rise }));
  h.step = async (percent) => { h.T += 5 * MIN; h.read([10, T0 + 4 * HOUR], [percent, RESETS]); await settle(); await settle(); await settle(); };
  return h;
}

test('a fast rise is told once, in the window the user is in, with the session it most likely was', async () => {
  const h = told();
  for (const percent of [38, 38, 41]) await h.step(percent);
  assert.deepEqual(h.rises(), [], '3 points are not worth a line');
  await h.step(44);
  const [rise, ...others] = h.rises();
  assert.equal(others.length, 0);
  assert.deepEqual([rise.to, rise.key, rise.points, rise.toMs - rise.fromMs, rise.session], [2, 'week', 6, 10 * MIN, { sessionId: 's1', title: 'title of s1', share: 0.6 }]);
  for (let i = 0; i < 10; i++) await h.step(45 + i);
  assert.equal(h.rises().length, 1, 'not again within the hour');
  for (let i = 0; i < 3; i++) await h.step(56 + i);
  assert.equal(h.rises().length, 2);
  assert.ok(h.saved.told.rise > T0, 'a new start does not tell it again');
});

test('nothing is told when it is usual, when the notice is off, when there is no window, and when the store has no answer', async () => {
  for (const more of [{ usual: 4 }, { rise: false }, { limit: async () => ({ error: 'off' }) }]) {
    const h = told(more);
    for (const percent of [38, 44]) await h.step(percent);
    assert.deepEqual(h.rises(), []);
  }
  const h = told();
  h.windows = [];
  for (const percent of [38, 44]) await h.step(percent);
  h.windows = [1];
  await h.step(44);
  assert.equal(h.rises().length, 1, 'told when there is a window again');
});

test('what rose while the app was closed is not told at the start', async () => {
  const readings = [38, 38].map((percent, i) => ({ atMs: T0 - (40 - i * 5) * MIN, five: null, week: { percent, resetsAtMs: RESETS } }));
  const h = told({ saved: { readings } });
  for (const percent of [50, 50]) await h.step(percent);
  assert.deepEqual(h.rises(), []);
  await h.step(56);
  assert.equal(h.rises()[0].points, 6, 'only what rose since');
});

test('what the tokens here do not explain is told with the next reading: they can be written late', async () => {
  let isLate = true;
  const h = told({ limit: async () => ({ usual: 1, outside: isLate ? 6 : 0 }), recent: async () => ({ sessions: [{ sessionId: isLate ? 's1' : 's2', share: 1 }] }) });
  for (const percent of [38, 44]) await h.step(percent);
  assert.deepEqual(h.rises(), []);
  isLate = false;
  await h.step(45);
  assert.deepEqual(h.rises().map(({ points, session, outside }) => [points, session.sessionId, outside]), [[6, 's2', 0]]);
  // It fell in between: nothing.
  const other = told({ outside: 6 });
  for (const percent of [38, 44, 20]) await other.step(percent);
  assert.deepEqual(other.rises(), []);
  const none = told({ sessions: [] });
  for (const percent of [38, 44]) await none.step(percent);
  assert.deepEqual(none.rises(), []);
  await none.step(44);
  assert.equal(none.rises()[0].session, null);
});

test('while the tokens are still being counted nothing is told, and nothing is said to be from elsewhere', async () => {
  const h = told({ limit: async () => ({ usual: 1, outside: 6, here: 0, scan: { isCounted: false } }) });
  for (const percent of [38, 44, 44, 45]) await h.step(percent);
  assert.deepEqual(h.rises(), []);
  const { here, outside } = await h.heard.get('plan-use-limit')({}, 'hour', 'week');
  assert.deepEqual([here, outside], [null, null]);
});

test('with the clock set back it is still once an hour', async () => {
  const h = told();
  for (const percent of [38, 44]) await h.step(percent);
  h.T -= 30 * MIN;
  for (const percent of [44, 50, 56]) await h.step(percent);
  assert.equal(h.rises().length, 1);
});

test('each new reading goes into the history, five hours that rest at 0', async () => {
  const kept = [];
  const h = boot({ noteLimits: (parts, atMs) => kept.push([atMs, parts]) });
  h.read([10, T0 + HOUR], [38, RESETS]);
  h.read([10, T0 + HOUR], [38, RESETS]); // the same one, for another window
  h.T += 5 * MIN;
  h.plan.noteUsage({ kind: 'ok', fetchedAtMs: h.T, buckets: [{ key: 'five_hour', percent: 0, resetsAtMs: null }, { key: 'seven_day', percent: 39, resetsAtMs: RESETS }] });
  assert.deepEqual(kept, [
    [T0, [{ key: 'five', percent: 10, resetsAtMs: T0 + HOUR }, { key: 'week', percent: 38, resetsAtMs: RESETS }]],
    [T0 + 5 * MIN, [{ key: 'week', percent: 39, resetsAtMs: RESETS }, { key: 'five', percent: 0, resetsAtMs: null }]],
  ]);
});

const time = (ms) => `t${ms / HOUR}`;
test('the words never say more than is known', () => {
  const lines = (data) => linesOf({ outside: null, gaps: [], ...data }, 'The limit of the week', time);
  assert.match(lines({ points: null })[0], /is not known/);
  assert.deepEqual(lines({ points: 0 }), ['The limit of the week did not go up in this time.']);
  assert.deepEqual(lines({ points: 0.4 }), ['The limit of the week went up by less than 1 point in this time.']);
  assert.deepEqual(lines({ points: 9, outside: 3 }), ['The limit of the week went up by 9 points in this time.', 'Not from this computer: about 3 points. That is another computer, the web, the cloud or the Claude app.']);
  assert.match(lines({ points: 9.2 })[0], /by about 9 points/);
  assert.match(lines({ points: 9 })[1], /cannot be told/);
  const open = { fromMs: 0, toMs: 8 * HOUR, points: 0, isLost: true };
  assert.deepEqual(lines({ points: 0, gaps: [open] }), ['The limit of the week did not go up while it was read.', 'The history has a gap from t0 to t8: Switchboard was not running, or got no answer.']);
  assert.match(lines({ points: 9, isOther: true })[2], /Another account or plan/);
  assert.match(lines({ points: 9, outside: 0 })[1], /roughly fits what was used on this computer/);
  assert.match(lines({ points: 9, gaps: [{ fromMs: 0, toMs: 8 * HOUR, points: 4, isLost: false }] })[2], /a gap from t0 to t8: .* went up by 4 points in it/);
  assert.match(lines({ points: 9, gaps: [{ fromMs: 0, toMs: 8 * HOUR, points: 4, isLost: true }, { fromMs: 9 * HOUR, toMs: 10 * HOUR, points: 1, isLost: false }] })[2], /2 gaps, the longest from t0 to t8.*at least 5 points in them/);
  assert.deepEqual([shareText(0.5, 9), shareText(0.05, 9), shareText(0.5, null)], ['about 5 points', '', '']);
});

test('the jumps get their number: twice what the other hours of work have, and none that would touch another', () => {
  const bins = (points) => Array.from({ length: 100 }, (_, i) => ({ points: points[i] || 0, share: points[i] ? 0.1 : 0 }));
  assert.deepEqual(marksOf(bins({ 10: 9, 12: 8, 50: 5, 80: 2, 82: 2, 84: 2, 86: 1 })), [10, 50]);
  assert.deepEqual(marksOf(bins({ 10: 2, 30: 2, 50: 2 })), [], 'an even day has none');
  assert.deepEqual(marksOf(bins({ 10: 6 })), [10]);
});

test('the line in the status bar names the session, or that it was none here', () => {
  const rise = { key: 'week', points: 9, fromMs: 0, toMs: 50 * MIN, outside: 0, session: { share: 0.6 } };
  assert.equal(riseText(rise, 'Fix it'), 'The limit of the week rose 9 points in 50 minutes, most likely through “Fix it”.');
  assert.match(riseText({ ...rise, session: { share: 0.1 } }, 'Fix it'), /: several sessions had a part in it, “Fix it” the largest\.$/);
  assert.match(riseText({ ...rise, session: { share: 0.4 } }, 'Fix it'), /: several sessions/, 'another can have the same share');
  assert.match(riseText(rise, ''), /most likely through a session that is not in the list\.$/);
  assert.match(riseText({ ...rise, outside: 6 }, 'Fix it'), /, mostly not from this computer\.$/);
  assert.match(riseText({ ...rise, session: null }, ''), /, and no session here used it\.$/);
});
