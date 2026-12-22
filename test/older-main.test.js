'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { watchForOlderMain, LOOK_AFTER_MS } = require('../older-main');

const NOW = 1_800_000_000_000;

/**
 * One start of the app. running: the ids that are alive at the start; later: the
 * ids alive when the look happens; started: what the system says about an id.
 */
async function start(t, { runs, running = [], later = running, started = {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-older-main-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  const file = path.join(dir, 'main-runs.json');
  if (runs !== undefined) fs.writeFileSync(file, typeof runs === 'string' ? runs : JSON.stringify(runs));
  const lines = [];
  const timers = [];
  let alive = new Set(running);
  watchForOlderMain({
    dir, pid: 500, now: () => NOW,
    log: { warn: (...args) => lines.push(args.join(' ')) },
    alive: (pid) => alive.has(pid),
    execFile: (_file, args, _options, done) => {
      const pid = /-Id (\d+)/.exec(args[args.length - 1])[1];
      if (started[pid] === undefined) done(new Error('gone')); else done(null, `${started[pid]}\r\n`);
    },
    setTimer: (fn, ms) => { timers.push({ fn, ms }); },
  });
  alive = new Set(later);
  for (const timer of timers) await timer.fn();
  return { lines, timers, saved: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

test('older main: the first run records itself and looks for nothing', async (t) => {
  for (const runs of [undefined, 'not json', '{"a":1}', [{ pid: 'x' }, null]]) {
    const run = await start(t, { runs });
    assert.deepEqual(run.saved, [{ pid: 500, at: NOW }]);
    assert.deepEqual(run.timers, []);
    assert.deepEqual(run.lines, []);
  }
});

test('older main: a run that ended is dropped from the record', async (t) => {
  const run = await start(t, { runs: [{ pid: 41, at: NOW - 9e6 }] });
  assert.deepEqual(run.saved, [{ pid: 500, at: NOW }]);
  assert.deepEqual(run.timers, []);
});

test('older main: a process still there after the wait gets one line, and stays in the record', async (t) => {
  const at = NOW - 9e6;
  const run = await start(t, { runs: [{ pid: 41, at }], running: [41], started: { 41: at - 3000 } });
  assert.equal(run.timers[0].ms, LOOK_AFTER_MS);
  assert.equal(run.lines.length, 1);
  assert.match(run.lines[0], /older main process is still running: pid=41/);
  assert.deepEqual(run.saved, [{ pid: 41, at }, { pid: 500, at: NOW }]);
});

test('older main: a quit that was only slow is not reported', async (t) => {
  const run = await start(t, { runs: [{ pid: 41, at: NOW - 9e6 }], running: [41], later: [] });
  assert.deepEqual(run.lines, []);
});

test('older main: another program that was given the id is not reported', { skip: process.platform !== 'win32' }, async (t) => {
  const at = NOW - 9e6;
  const later = await start(t, { runs: [{ pid: 41, at }], running: [41], started: { 41: at + 60000 } });
  assert.deepEqual(later.lines, []);
  const earlier = await start(t, { runs: [{ pid: 41, at }], running: [41], started: { 41: at - 5e6 } });
  assert.deepEqual(earlier.lines, []);
});

test('older main: a start time that cannot be read is said in the line', async (t) => {
  const run = await start(t, { runs: [{ pid: 41, at: NOW - 9e6 }], running: [41] });
  assert.equal(run.lines.length, 1);
  assert.match(run.lines[0], /could not be read/);
});

test('older main: a folder that cannot be written is one log line, not a failed start', () => {
  const lines = [];
  watchForOlderMain({ dir: path.join(os.tmpdir(), 'sb-no-such-folder-' + process.pid, 'x'), log: { warn: (...a) => lines.push(a.join(' ')) } });
  assert.equal(lines.length, 1);
});
