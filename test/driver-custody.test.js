const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const store = require('../driver-store');
const custody = require('../driver-custody');
const { quickWaits } = require('../test-support/quick-timers');

// process.pid is guaranteed alive; this is guaranteed not to be ours.
const LIVE = process.pid;
const DEAD = 0x7ffffffe;

/**
 * @param {object} opts
 * @param {object|null} opts.inspectResult what the OS "reports" for a live pid
 * @param {object} [opts.storeOverrides]
 */
function harness({ inspectResult = null, storeOverrides = {} } = {}) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-custody-'));
  const calls = { taskkill: [], inspect: [] };
  store.init({ dir: d, log: { error() {} }, ...storeOverrides });
  custody.init({
    platform: 'win32',
    log: { error() {} },
    execFileSync: (cmd, args) => {
      if (cmd === 'taskkill') { calls.taskkill.push(args); return ''; }
      calls.inspect.push(args);
      return inspectResult === null ? '' : JSON.stringify(inspectResult);
    },
  });
  return { dir: d, calls, cleanup: () => fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }) };
}

/** For a process that does not end: the looks at it, 100 ms apart, come one right after the other. Answers how long it was waited for. */
function noPauses(t) {
  const waited = { ms: 0 };
  t.mock.method(Atomics, 'wait', (_cell, _index, _value, ms) => { waited.ms += ms; return 'timed-out'; });
  return waited;
}

// ---------------------------------------------------------------- registry

test('a child is recorded before it is spawned', () => {
  const h = harness();
  try {
    custody.register({ pid: 4321, startedAtMs: 1000, tag: 'nightly', cwd: 'C:\\repo' });
    const recs = custody.list();
    assert.equal(recs.length, 1);
    assert.equal(recs[0].pid, 4321);
    assert.equal(recs[0].tag, 'nightly');
  } finally { h.cleanup(); }
});

test('the runs that go on without a terminal are told with their folder; not one that has ended, nor a helper of the app', () => {
  const h = harness();
  try {
    custody.register({ pid: LIVE, tag: 'Manual run nightly', cwd: 'C:\\repo\\tree' });
    custody.register({ pid: DEAD, tag: 'ended', cwd: 'C:\\repo' });
    assert.deepEqual(custody.running(), [{ label: 'Manual run nightly', projectPath: 'C:\\repo\\tree' }]);
    for (const tag of ['speech-summary-warm', require('../ask-notes-answer').HELPER, 'card-texts']) {
      custody.register({ pid: LIVE, tag, cwd: 'C:\\' });
      assert.deepEqual(custody.running(), [], tag);
    }
  } finally { h.cleanup(); }
});

test('register THROWS when the registry cannot be written', () => {
  // If we cannot record the child we cannot promise to stop it, so it must not
  // be started. "Log and continue" here is exactly how orphans are made.
  const h = harness({
    storeOverrides: {
      fs: { ...fs, renameSync: () => { const e = new Error('EPERM'); e.code = 'EPERM'; throw e; } },
    },
  });
  try {
    assert.throws(() => custody.register({ pid: 4321, startedAtMs: 1000 }),
      err => err.code === 'ATOMIC_WRITE_FAILED');
  } finally { h.cleanup(); }
});

test('re-registering the same pid replaces rather than duplicates', () => {
  const h = harness();
  try {
    custody.register({ pid: 42, startedAtMs: 1, tag: 'first' });
    custody.register({ pid: 42, startedAtMs: 2, tag: 'second' });
    const recs = custody.list();
    assert.equal(recs.length, 1);
    assert.equal(recs[0].tag, 'second');
  } finally { h.cleanup(); }
});

// ---------------------------------------------------------------- identity

test('a dead pid verifies as not_running', () => {
  const h = harness();
  try {
    const v = custody.verify({ pid: DEAD, startedAtMs: 1000 });
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'not_running');
  } finally { h.cleanup(); }
});

test('a REUSED pid is detected by creation-time drift', () => {
  // The OS says this pid was created hours after we recorded it, so the pid has
  // been recycled onto some unrelated process.
  const h = harness({ inspectResult: { c: 9_000_000, l: 'something-else.exe' } });
  try {
    const v = custody.verify({ pid: LIVE, startedAtMs: 1_000_000 });
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'pid_reused');
    assert.ok(v.driftMs > custody.CREATION_TOLERANCE_MS);
  } finally { h.cleanup(); }
});

test('a command line that does not match verifies as a mismatch', () => {
  const h = harness({ inspectResult: { c: 1_000_000, l: 'C:\\Windows\\notepad.exe' } });
  try {
    const v = custody.verify({ pid: LIVE, startedAtMs: 1_000_000, cmdlineNeedle: 'abc-session-id' });
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'cmdline_mismatch');
  } finally { h.cleanup(); }
});

test('a matching creation time and command line verifies ok', () => {
  const h = harness({ inspectResult: { c: 1_000_000, l: 'claude --session-id abc-session-id -p' } });
  try {
    const v = custody.verify({ pid: LIVE, startedAtMs: 1_000_500, cmdlineNeedle: 'abc-session-id' });
    assert.equal(v.ok, true);
  } finally { h.cleanup(); }
});

test('a process we cannot inspect is not assumed to be ours', () => {
  const h = harness({ inspectResult: null });
  try {
    const v = custody.verify({ pid: LIVE, startedAtMs: 1_000_000 });
    assert.equal(v.ok, false);
    assert.equal(v.reason, 'not_inspectable');
  } finally { h.cleanup(); }
});

// -------------------------------------------------------------------- stop

test('an UNVERIFIED record is dropped and NEVER killed', () => {
  // The whole safety case for having a kill at all. Killing on a reused pid
  // would take down an unrelated process on the user's machine.
  const h = harness({ inspectResult: { c: 9_000_000, l: 'unrelated.exe' } });
  try {
    custody.register({ pid: LIVE, startedAtMs: 1_000_000 });
    const r = custody.stop({ pid: LIVE, startedAtMs: 1_000_000 });
    assert.equal(r.verified, false);
    assert.equal(r.killed, false);
    assert.equal(h.calls.taskkill.length, 0, 'must not issue a kill for a pid it cannot identify');
    assert.equal(custody.list().length, 0, 'and must forget the stale record');
  } finally { h.cleanup(); }
});

test('a verified record is killed as a tree', (t) => {
  const waited = noPauses(t);
  const h = harness({ inspectResult: { c: 1_000_000, l: 'claude -p' } });
  try {
    custody.register({ pid: LIVE, startedAtMs: 1_000_000 });
    custody.stop({ pid: LIVE, startedAtMs: 1_000_000 });
    assert.equal(h.calls.taskkill.length, 1);
    assert.equal(waited.ms, 3000, 'Windows ends a process a moment after it says so');
    const args = h.calls.taskkill[0];
    assert.ok(args.includes('/T'), 'descendants must be included, or subagents survive');
    assert.ok(args.includes('/F'));
    assert.ok(args.includes(String(LIVE)));
  } finally { h.cleanup(); }
});

// -------------------------------------------------------------------- reap

test('reap drops dead records and reports nothing degraded', () => {
  const h = harness();
  try {
    custody.register({ pid: DEAD, startedAtMs: 1000 });
    const r = custody.reap();
    assert.equal(r.degraded, false);
    assert.equal(r.survivors.length, 0);
    assert.equal(custody.list().length, 0);
  } finally { h.cleanup(); }
});

test('a survivor makes the reap DEGRADED rather than silently clean', (t) => {
  const waited = noPauses(t);
  // taskkill "succeeds" but the process is still there. We must not report a
  // clean halt — a paper halt is the failure mode this whole module exists for.
  const h = harness({ inspectResult: { c: 1_000_000, l: 'claude -p' } });
  try {
    custody.register({ pid: LIVE, startedAtMs: 1_000_000, cmdlineNeedle: 'claude' });
    const r = custody.reap();
    assert.equal(r.degraded, true, 'LIVE is this test process, so it cannot actually die');
    assert.equal(waited.ms, 3000);
    assert.equal(r.survivors.length, 1);
    assert.equal(r.survivors[0].pid, LIVE);
    assert.ok(custody.list().some(x => x.pid === LIVE), 'a survivor stays on the books');
  } finally { h.cleanup(); }
});

test('a second Switchboard leaves the runs of the first alone, and the global stop ends them all the same', () => {
  // The process that started this test stands for the other app.
  const other = process.ppid;
  const run = { pid: LIVE, startedAtMs: 1_000_000, app: other };
  const h = harness({ inspectResult: { c: 900_000, l: 'electron' } });
  try {
    store.writeJsonAtomic(store.paths().children, [run]);
    assert.deepEqual(custody.reap().results, []);
    assert.equal(custody.list().length, 1, 'the other one can still stop it');
    // A version that did not write its number down: the one that has the lock.
    store.writeJsonAtomic(store.paths().children, [{ ...run, app: undefined }]);
    store.writeJsonAtomic(store.paths().lock, { pid: other });
    assert.deepEqual(custody.reap().results, []);
    assert.equal(h.calls.taskkill.length, 0);
    custody.haltAndReap('stop all');
    assert.equal(custody.list().length, 0);
  } finally { h.cleanup(); }
});

test('the runs of a Switchboard that is gone are cleared, also when its number belongs to another program now', () => {
  const h = harness({ inspectResult: { c: 5_000_000, l: 'notepad' } });
  try {
    store.writeJsonAtomic(store.paths().children, [{ pid: DEAD, startedAtMs: 1_000_000, app: DEAD }, { pid: DEAD - 4, startedAtMs: 1_000_000, app: process.ppid }]);
    assert.equal(custody.reap().results.length, 2);
    assert.equal(custody.list().length, 0);
  } finally { h.cleanup(); }
});

test('reap on an empty registry is a no-op', () => {
  const h = harness();
  try {
    const r = custody.reap();
    assert.equal(r.degraded, false);
    assert.deepEqual(r.results, []);
  } finally { h.cleanup(); }
});

test('haltAndReap writes the stop before killing', () => {
  const h = harness();
  try {
    custody.register({ pid: DEAD, startedAtMs: 1 });
    custody.haltAndReap('test stop');
    assert.equal(store.isHalted().halted, true);
    assert.equal(store.isHalted().reason, 'test stop');
    assert.equal(custody.list().length, 0);
  } finally { h.cleanup(); }
});

test('isPidAlive is honest about both cases', () => {
  assert.equal(custody.isPidAlive(LIVE), true);
  assert.equal(custody.isPidAlive(DEAD), false);
  assert.equal(custody.isPidAlive(-1), false);
  assert.equal(custody.isPidAlive(undefined), false);
});

test('endChild does not stand still until the child is gone, also for one that ignores the first signal', { timeout: 60000 }, async (t) => {
  const h = harness();
  custody.init({ log: { error() {}, warn() {} } }); // this system, and a real process
  const { once } = require('node:events');
  const child = require('node:child_process').spawn(process.execPath, ['-e', "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000); console.log('up')"], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await once(child.stdout, 'data');
    custody.register({ pid: child.pid, tag: 'helper' });
    const ended = once(child, 'exit');
    const waits = quickWaits(t, [3000]);
    custody.endChild(child);
    assert.deepEqual(waits, process.platform === 'win32' ? [] : [3000], 'so long it has for its own end; Windows has no signal to ask with');
    assert.deepEqual(custody.list().map(({ pid }) => pid), [child.pid], 'a quit still knows of it');
    await ended;
    assert.deepEqual(custody.list(), []);
  } finally { child.kill('SIGKILL'); h.cleanup(); }
});

test('a run nobody could look at in time stays on record, so that a later stop finds it', () => {
  const h = harness();
  try {
    custody.register({ pid: LIVE, startedAtMs: 1000, tag: 'nightly', cwd: 'C:\\repo' });
    const { results } = custody.reap({ all: true });
    assert.deepEqual([results[0].killed, results[0].kept], [false, true]);
    assert.deepEqual(custody.list().map(({ pid }) => pid), [LIVE]);
    assert.deepEqual(h.calls.taskkill, []);
  } finally { h.cleanup(); }
});

test('Windows: a process that ends a moment after taskkill counts as ended', { skip: process.platform === 'win32' && 'the stand-in for taskkill is a shell' }, async (t) => {
  const { spawn } = require('child_process');
  // Not a child of this process: that would stay as a zombie while the thread waits. Its own parent waits
  // for it: without one it is a zombie until the first process of the computer comes to it, seconds in a container.
  const parent = spawn('sh', ['-c', 'sleep 60 >/dev/null 2>&1 & echo $!; wait'], { stdio: ['ignore', 'pipe', 'ignore'] });
  const pid = Number(await new Promise((resolve) => { parent.stdout.once('data', resolve); }));
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  custody.init({ platform: 'win32', log: { error() {} }, execFileSync: () => { spawn('sh', ['-c', `sleep 0.3; kill -9 ${pid}`], { stdio: 'ignore' }); return ''; } });
  assert.deepEqual(custody.killTree(pid), { killed: true });
});

test('two Switchboards that write the list at the same moment lose none of their runs', async () => {
  const h = harness();
  const { spawn } = require('child_process');
  // Real programs: each notes 25 runs, as fast as it can.
  const code = `const store = require('./driver-store'); const custody = require('./driver-custody');
    store.init({ dir: process.argv[1] }); custody.init({ store });
    for (let i = 0; i < 25; i++) custody.register({ pid: Number(process.argv[2]) + i, startedAtMs: 1 });`;
  try {
    const ends = await Promise.all([1000, 2000].map((from) => new Promise((resolve) => {
      spawn(process.execPath, ['-e', code, h.dir, String(from)], { cwd: path.join(__dirname, '..'), stdio: 'inherit' }).on('exit', resolve);
    })));
    assert.deepEqual(ends, [0, 0]);
    assert.equal(custody.list().length, 50);
    assert.equal(fs.existsSync(`${store.paths().children}.lock`), false);
  } finally { h.cleanup(); }
});

test('a lock of the list that a crash left behind does not keep a run from being noted', () => {
  const h = harness();
  try {
    const lock = `${store.paths().children}.lock`;
    fs.writeFileSync(lock, '');
    const old = new Date(Date.now() - 60 * 1000);
    fs.utimesSync(lock, old, old);
    custody.register({ pid: LIVE, startedAtMs: 1 });
    assert.equal(custody.list().length, 1);
    assert.equal(fs.existsSync(lock), false);
  } finally { h.cleanup(); }
});

test('the question before a quit is about the runs of this Switchboard only', () => {
  const h = harness();
  try {
    custody.register({ pid: LIVE, tag: 'mine', cwd: 'C:\\repo' });
    store.changeList(store.paths().children, (all) => [...all, { pid: process.ppid, tag: 'theirs', cwd: 'C:\\repo', app: process.ppid }]);
    assert.deepEqual(custody.running({ mine: true }).map((run) => run.label), ['mine']);
    assert.deepEqual(custody.running().map((run) => run.label), ['mine', 'theirs'], 'a worktree is in use by either');
  } finally { h.cleanup(); }
});

test('on Linux and macOS too a number that was given to the Claude of somebody else is not ended', () => {
  for (const [began, killed] of [[Date.now() - 3600000, false], [Date.now(), true]]) {
    const h = harness();
    const child = require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], { stdio: 'ignore' });
    try {
      const said = new Date(began).toString().replace(/^(\w+ \w+ \d+) (\d+) ([\d:]+).*$/, '$1 $3 $2');
      custody.init({ platform: 'linux', log: { error() {} }, execFileSync: () => `${said} claude -p go\n` });
      custody.register({ pid: child.pid, startedAtMs: Date.now(), cmdlineNeedle: 'claude' });
      const seen = custody.verify(custody.list()[0]);
      assert.deepEqual([seen.ok, seen.reason], killed ? [true, undefined] : [false, 'pid_reused']);
      assert.equal(seen.live.commandLine, 'claude -p go');
    } finally { child.kill('SIGKILL'); h.cleanup(); }
  }
});

test('a registry that is held is not an empty one: a stop says that it ended nothing', () => {
  let isHeld = false;
  const h = harness({ storeOverrides: { fs: { ...fs, readFileSync: (file, ...rest) => {
    if (isHeld && String(file).endsWith('children.json')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return fs.readFileSync(file, ...rest);
  } } } });
  try {
    custody.register({ pid: DEAD, tag: 'nightly' });
    isHeld = true;
    assert.equal(custody.reap().error, 'EBUSY');
    isHeld = false;
    assert.equal(custody.list().length, 1);
    assert.equal(custody.reap().error, undefined);
  } finally { h.cleanup(); }
});
