const { test } = require('node:test');
const assert = require('node:assert/strict');
const { formatResetTime, transformUsageResponse } = require('../claude-auth');

// When a usage limit resets, as the status bar and Stats say it. All times are
// local ones, so the test says the same in every time zone.

const now = new Date(2026, 11, 22, 10, 30); // a Tuesday
const at = (...parts) => formatResetTime(new Date(2026, 11, ...parts).toISOString(), now);

test('today, tomorrow, the weekday, and the date from a week on', () => {
  assert.equal(at(22, 14), 'today 14:00');
  assert.equal(at(22, 9, 5), 'today 09:05', 'a time that has just passed');
  assert.equal(at(23, 9), 'tomorrow 09:00');
  assert.equal(at(23, 0), 'tomorrow 00:00', 'less than 24 hours away, and not today');
  assert.equal(at(24, 9), 'Thursday 09:00');
  assert.equal(at(28, 23, 59), 'Monday 23:59');
  assert.equal(at(29, 9), 'Dec 29, 09:00', 'a Tuesday again: its name would say today');
  assert.equal(at(21, 9), 'Dec 21, 09:00');
});

test('late in the evening tomorrow is tomorrow', () => {
  assert.equal(formatResetTime(new Date(2027, 0, 1, 0, 30).toISOString(), new Date(2026, 11, 31, 23, 50)), 'tomorrow 00:30');
});

test('the API is a moment early: 13:59:59.9 is 14:00, also over midnight', () => {
  assert.equal(at(22, 13, 59, 59, 943), 'today 14:00');
  assert.equal(at(22, 23, 59, 59, 943), 'tomorrow 00:00');
  assert.equal(at(22, 14, 0, 0, 120), 'today 14:00');
});

test('seconds, milliseconds, and what is no time', () => {
  const ms = new Date(2026, 11, 22, 14).getTime();
  assert.equal(formatResetTime(ms, now), 'today 14:00');
  assert.equal(formatResetTime(ms / 1000, now), 'today 14:00');
  for (const none of [null, undefined, '', 'soon', NaN]) assert.equal(formatResetTime(none, now), null);
});

test('it is in every row that the page gets', () => {
  const soon = new Date(Date.now() + 86400000 * 3).toISOString();
  const usage = transformUsageResponse({ five_hour: { utilization: 5, resets_at: soon }, limits: [{ kind: 'weekly_all', percent: 9, resets_at: soon }] });
  assert.match(usage.sessionReset, /^[A-Z][a-z]+day \d\d:\d\d$/);
  assert.equal(usage.limits[0].reset, usage.sessionReset);
});

test('a limit that nobody here knows keeps its own name', () => {
  const limits = [{ kind: 'session', percent: 1 }, { kind: 'monthly_all', percent: 2 }, { kind: 'weekly_scoped', percent: 3, scope: { model: { display_name: 'Fable' } } }];
  assert.deepEqual(transformUsageResponse({ limits }).limits.map((one) => one.label), ['Five hours', 'Monthly all', 'Week (Fable)']);
});
