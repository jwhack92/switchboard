'use strict';
// The words for a scheduled run (public/schedule-run-text.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const { clockTime, runTime, describeRun } = require('../public/schedule-run-text');

const at = (day, hour, minute = 0) => new Date(2026, 11, day, hour, minute).getTime();
const NOW = at(22, 12);
const clock = (ms) => clockTime(new Date(ms));
const say = (run) => { const { text, more } = describeRun({ times: 1, skipped: 0, ...run }, NOW); return more ? `${text} | ${more}` : text; };

test('a run in a sentence with its time', () => {
  const nine = clock(at(22, 9));
  assert.equal(say({ state: 'working', at: at(22, 9) }), `Started today ${nine}, works still`);
  assert.equal(say({ state: 'working', at: at(22, 9), skipped: 2 }), `Started today ${nine}, works still | 2 starts were left out while it worked.`);
  assert.equal(say({ state: 'waiting', at: at(21, 9) }), `Started yesterday ${nine}, waits for you`);
  assert.equal(say({ state: 'finished', at: at(22, 9), endedAt: at(22, 9, 4), reply: 'All 12 tests pass.' }), `Started today ${nine}, finished ${clock(at(22, 9, 4))} | All 12 tests pass.`);
  assert.equal(say({ state: 'finished', at: at(21, 23), endedAt: at(22, 1) }), `Started yesterday ${clock(at(21, 23))}, finished today ${clock(at(22, 1))}`);
  assert.equal(say({ state: 'finished', at: at(22, 9) }), `Started today ${nine}, finished`);
  assert.equal(say({ state: 'stopped', at: at(22, 9), endedAt: at(22, 9, 4), reason: 'You stopped it.' }), `Started today ${nine}, was stopped ${clock(at(22, 9, 4))} | You stopped it.`);
  assert.equal(say({ state: 'failed', at: at(22, 9), reason: 'No folder.' }), `Did not start today ${nine} | No folder.`);
  assert.equal(say({ state: 'missed', at: at(22, 9), firstAt: at(21, 9), times: 2, madeUpBy: 'x' }), `Missed 2 times, from yesterday ${nine} to today ${nine} | Made up for.`);
  assert.equal(say({ state: 'of a later version', at: at(22, 9) }), `today ${nine}`);
});

test('a day with 23 or 25 hours is still one day', () => {
  const code = `const { runTime } = require(${JSON.stringify(path.join(__dirname, '..', 'public', 'schedule-run-text.js'))});
    const day = (m, d, h) => new Date(2026, m, d, h).getTime();
    console.log([[2, 8], [10, 1]].map(([m, d]) => [runTime(day(m, d + 1, 0), day(m, d, 0)), runTime(day(m, d, 0), day(m, d + 1, 0)), runTime(day(m, d, 23), day(m, d, 0))].map((t) => t.split(' ')[0]).join()).join(';'));`;
  const out = execFileSync(process.execPath, ['-e', code], { env: { ...process.env, TZ: 'America/Los_Angeles' }, encoding: 'utf8' });
  assert.equal(out.trim(), 'tomorrow,yesterday,today;tomorrow,yesterday,today');
  assert.match(runTime(at(1, 9), NOW), /1/);
});
