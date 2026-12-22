// What a cron line from a schedule-*.md file means: when it is due, what the
// page says about the next run, and which missed run is caught up.

const test = require('node:test');
const assert = require('node:assert/strict');

const { nextDueAt, missedRun, cronMatches } = require('../public/schedule-time');

const NOON = new Date(2026, 11, 2, 12, 0).getTime(); // a Wednesday
const cron = (line, more = {}) => ({ every: 'cron', cron: line, ...more });
const next = (line, from = NOON) => {
  const due = nextDueAt(cron(line), from);
  if (due === null) return null;
  const d = new Date(due);
  return [d.getMonth() + 1, d.getDate(), d.getHours(), d.getMinutes()];
};

test('Sunday is 0 and 7, and days and months have names', () => {
  assert.deepEqual(next('0 9 * * 7'), [12, 6, 9, 0]);
  assert.ok(cronMatches('0 9 * * 5-7', new Date(2026, 11, 6, 9, 0)), 'Friday to Sunday has a Sunday');
  assert.deepEqual(next('0 9 * * MON-FRI'), [12, 3, 9, 0]);
  assert.deepEqual(next('0 9 * * sun'), [12, 6, 9, 0]);
  assert.deepEqual(next('0 9 4 DEC *'), [12, 4, 9, 0]);
});

test('a range can have a step, and a list can hold one', () => {
  assert.deepEqual(next('5-35/10 * * * *'), [12, 2, 12, 5]);
  assert.deepEqual(next('5-35/10 * * * *', NOON + 5 * 60000), [12, 2, 12, 15]);
  assert.deepEqual(next('7,*/20 * * * *'), [12, 2, 12, 7]);
  assert.ok(cronMatches('*/20,7 * * * *', new Date(2026, 11, 2, 12, 7)));
});

test('a field that is not understood is never due, not due at the number it starts with', () => {
  for (const line of ['0 9 * * 1#1', '0 9 15W * *', '0 9 * * 5L', '61 9 * * *', '0 25 * * *', '0 9 31 2 *', '*/0 * * * *']) {
    assert.equal(next(line), null, line);
  }
});

test('the next run of a monthly or yearly schedule is found', () => {
  assert.deepEqual(next('0 9 1 * *'), [1, 1, 9, 0]);
  assert.deepEqual(next('30 6 31 * *'), [12, 31, 6, 30]);
  assert.deepEqual(next('0 0 1 7 *'), [7, 1, 0, 0]);
  assert.equal(new Date(nextDueAt(cron('0 9 29 2 *'), NOON)).getFullYear(), 2028);
});

test('a monthly run that was missed is caught up', () => {
  const lastRunAt = new Date(2026, 10, 1, 9, 0, 5).toISOString();
  assert.equal(missedRun(cron('0 9 1 * *', { catchUp: true, lastRunAt }), NOON), true);
  assert.equal(missedRun(cron('0 9 3 * *', { catchUp: true, lastRunAt: new Date(2026, 10, 3, 9, 0, 5).toISOString() }), NOON), false);
});

test('the day of the next run is the calendar day, also on the days the clock changes', () => {
  const { execFileSync } = require('node:child_process');
  const probe = `const { describeNextRun } = require('./public/schedule-time');
    const at = (...a) => new Date(...a).getTime();
    console.log(JSON.stringify([describeNextRun(at(2026, 10, 1, 23, 30), at(2026, 10, 1, 12)), describeNextRun(at(2026, 2, 9, 0, 30), at(2026, 2, 8, 12))]));`;
  const [longDay, shortDay] = JSON.parse(execFileSync(process.execPath, ['-e', probe], {
    cwd: require('node:path').join(__dirname, '..'), env: { ...process.env, TZ: 'America/Los_Angeles' }, encoding: 'utf8',
  }));
  assert.match(longDay, /^today /);
  assert.match(shortDay, /^tomorrow /);
});

test('a start with a step goes on to the end of the field, not only to its start', () => {
  assert.deepEqual(next('0/15 * * * *', NOON), [12, 2, 12, 15]);
  assert.deepEqual(next('5/20 * * * *', NOON + 5 * 60000), [12, 2, 12, 25]);
  assert.deepEqual(next('0 8/4 * * *', NOON), [12, 2, 16, 0]);
  assert.equal(next('0 25/2 * * *'), null);
});

test('a range of days may end on Sunday by its name', () => {
  assert.deepEqual(next('0 9 * * SAT-SUN'), [12, 5, 9, 0]);
  assert.deepEqual(next('0 9 * * sat-sun', new Date(2026, 11, 5, 12).getTime()), [12, 6, 9, 0]);
  assert.deepEqual(next('0 9 * * fri-sun', new Date(2026, 11, 5, 12).getTime()), [12, 6, 9, 0]);
  assert.equal(cronMatches('0 9 * * sat-sun', new Date(2026, 11, 7, 9, 0)), false);
  assert.ok(cronMatches('0 9 * * sun-tue', new Date(2026, 11, 7, 9, 0)));
  assert.equal(cronMatches('0 9 * * sun-tue', new Date(2026, 11, 9, 9, 0)), false);
});
