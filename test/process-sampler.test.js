const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');

const { cpuPercents } = require('../process-table');
const { createProcessSampler, HELPER_SCRIPT, ANSWER_TIMEOUT_MS } = require('../process-sampler');

// Who reads the process list: on Windows one hidden helper that is kept and
// asked over stdin, elsewhere one ps per question. Everything it starts is a
// fake here; that a real PowerShell runs the script has to be seen by hand.

const LIST = 'T\t100\n10\t1\t50\t4096\t1\t1\tclaude.exe\n';

function fakeHelper() {
  const child = new EventEmitter();
  child.asked = 0;
  child.killed = 0;
  child.stdin = Object.assign(new EventEmitter(), {
    ended: false,
    write() { child.asked++; },
    end() { child.stdin.ended = true; },
  });
  child.stdout = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.stderr = Object.assign(new EventEmitter(), { setEncoding() {} });
  child.kill = () => { child.killed++; };
  child.say = (text) => child.stdout.emit('data', text);
  return child;
}

function windows(more = {}) {
  const spawned = [];
  const timers = [];
  const ended = [];
  const sampler = createProcessSampler({
    platform: 'win32',
    env: { SystemRoot: 'C:\\Windows', PSModulePath: 'C:\\pwsh7\\Modules', psmodulepath: 'x', KEEP: '1' },
    spawn: (file, args, options) => {
      const child = fakeHelper();
      spawned.push(Object.assign(child, { file, args, options }));
      return child;
    },
    setTimer: (fn, ms) => { const t = { fn, ms, on: true }; timers.push(t); return t; },
    clearTimer: (t) => { t.on = false; },
    onHelperEnded: (err) => ended.push(err.message),
    ...more,
  });
  return { sampler, spawned, timers, ended };
}

test('windows: one hidden helper, asked again and again', async () => {
  const { sampler, spawned, timers } = windows();
  assert.equal(spawned.length, 0, 'nothing runs before the first question');
  for (let i = 1; i <= 3; i++) {
    const answer = sampler.sample();
    assert.equal(spawned.length, 1);
    assert.equal(spawned[0].asked, i);
    spawned[0].say(LIST + 'END\n');
    assert.equal((await answer).rows[0].name, 'claude.exe');
  }
  const { file, args, options } = spawned[0];
  assert.equal(file, 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'by its full path, not whatever PATH finds first');
  assert.equal(options.windowsHide, true);
  assert.ok(args.includes('-NoProfile') && args.includes('-NonInteractive'));
  assert.equal(args.at(-1), HELPER_SCRIPT);
  // PowerShell 7 leaves its own module folders there, and 5.1 then finds the wrong ones.
  assert.deepEqual(Object.keys(options.env), ['SystemRoot', 'KEEP']);
  assert.deepEqual(timers.filter((t) => t.on), [], 'no timer is left after an answer');
});

test('windows: the script needs no quoting on the command line and ends when its stdin does', () => {
  assert.ok(!HELPER_SCRIPT.includes('"'));
  assert.ok(!/[\r\n]/.test(HELPER_SCRIPT));
  assert.match(HELPER_SCRIPT, /while\(\$null -ne \(\[Console\]::In\.ReadLine\(\)\)\)/);
});

test('windows: an answer in pieces, with the end mark cut in two', async () => {
  const { sampler, spawned } = windows();
  const answer = sampler.sample();
  const text = LIST.replace(/\n/g, '\r\n') + '11\t10\t60\t4096\t1\t1\tEND\r\nEND\r\n';
  for (const piece of [text.slice(0, 9), text.slice(9, -4), text.slice(-4)]) spawned[0].say(piece);
  assert.deepEqual((await answer).rows.map((r) => r.name), ['claude.exe', 'END'], 'a process of that name is not the end mark');
});

test('windows: a helper that cannot start says why, and the next question tries again', async () => {
  const { sampler, spawned, ended } = windows();
  const answer = sampler.sample();
  spawned[0].emit('error', new Error('spawn ENOENT'));
  spawned[0].emit('exit', null);
  await assert.rejects(answer, /spawn ENOENT/);
  assert.deepEqual(ended, [], 'told once: through the question');
  const second = sampler.sample();
  assert.equal(spawned.length, 2);
  spawned[1].say(LIST + 'END\n');
  await second;
});

test('windows: a spawn that throws is a failed question too', async () => {
  const { sampler } = windows({ spawn: () => { throw new Error('EPERM'); } });
  await assert.rejects(sampler.sample(), /EPERM/);
});

test('windows: a child without pipes (out of handles) is a failed question, and its late error is not thrown', async () => {
  const child = new EventEmitter();
  const { sampler, ended } = windows({ spawn: () => child });
  await assert.rejects(sampler.sample(), /could not start/);
  child.emit('error', new Error('EMFILE'));
  assert.deepEqual(ended, []);
});

test('windows: a helper that ends while asked, with what it wrote to stderr', async () => {
  const { sampler, spawned } = windows();
  const answer = sampler.sample();
  spawned[0].stderr.emit('data', 'blocked by policy\r\n');
  spawned[0].emit('exit', 1);
  await assert.rejects(answer, /ended \(code 1\): blocked by policy/);
});

test('windows: a helper that ends between two questions is reported', async () => {
  const { sampler, spawned, ended } = windows();
  const answer = sampler.sample();
  spawned[0].say(LIST + 'END\n');
  await answer;
  spawned[0].stdin.emit('error', new Error('EPIPE')); // must not be thrown
  spawned[0].emit('exit', 5);
  assert.equal(ended.length, 1);
  assert.match(ended[0], /code 5/);
});

test('windows: a helper that says it has no list keeps running', async () => {
  const { sampler, spawned } = windows();
  const answer = sampler.sample();
  spawned[0].say('E\tInvalid class\nEND\n');
  await assert.rejects(answer, /Invalid class/);
  sampler.sample().catch(() => {});
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].killed, 0);
});

test('windows: a helper that does not answer is ended', async () => {
  const { sampler, spawned, timers } = windows();
  const answer = sampler.sample();
  assert.equal(timers[0].ms, ANSWER_TIMEOUT_MS);
  timers[0].fn();
  await assert.rejects(answer, /did not answer/);
  assert.equal(spawned[0].killed, 1);
  const second = sampler.sample();
  spawned[0].say(LIST + 'END\n'); // too late, and from the old one
  spawned[0].emit('exit', 1);
  spawned[1].say(LIST.replace('claude', 'second') + 'END\n');
  assert.equal((await second).rows[0].name, 'second.exe');
});

test('windows: stop ends the helper: stdin closed, and killed in case it is busy; quietly', async () => {
  const { sampler, spawned, ended, timers } = windows();
  sampler.stop(); // nothing to stop
  const answer = sampler.sample();
  sampler.stop();
  await assert.rejects(answer, /stopped/);
  assert.equal(spawned[0].stdin.ended, true);
  assert.equal(spawned[0].killed, 1);
  spawned[0].emit('exit', null);
  assert.deepEqual(ended, []);
  assert.deepEqual(timers.filter((t) => t.on), []);
});

test('elsewhere: one ps per question, in the C locale', async () => {
  const runs = [];
  const sampler = createProcessSampler({
    platform: 'darwin', env: { LANG: 'de_DE.UTF-8' }, now: () => 9000,
    readFile: () => { throw new Error('no /proc here'); },
    spawn: () => { throw new Error('no helper here'); },
    execFile: (file, args, options, done) => {
      runs.push({ file, args, options });
      if (runs.length === 1) done(null, ' 10 1 00:05 4 S 00:00:01 claude\n');
      else done(new Error('spawn ps ENOENT'));
    },
  });
  const s = await sampler.sample();
  assert.equal(s.rows[0].startMs, 4000);
  assert.equal(runs[0].file, 'ps');
  assert.deepEqual(runs[0].args, ['-A', '-o', 'pid=,ppid=,etime=,rss=,stat=,time=,comm=']);
  assert.equal(s.rows[0].cpuMs, 1000);
  assert.equal(runs[0].options.env.LC_ALL, 'C');
  assert.ok(runs[0].options.timeout > 0);
  await assert.rejects(sampler.sample(), /ENOENT/);
  sampler.stop();
});

test('linux: ps has CPU time in whole seconds only, so it is read from /proc: a steady load stays steady', async () => {
  let atMs = 0;
  const used = () => atMs * 0.2; // 20% of one core
  const sampler = createProcessSampler({
    platform: 'linux', env: {}, now: () => atMs,
    execFile: (file, args, options, done) => {
      const clock = (ms) => `00:00:${String(Math.floor(ms / 1000)).padStart(2, '0')}`;
      done(null, ` 10 1 ${clock(atMs)} 4 S ${clock(used())} claude\n 11 1 ${clock(atMs)} 4 S 00:00:09 gone\n`);
    },
    readFile: async (file) => {
      if (file !== '/proc/10/stat') throw new Error('ENOENT');
      return `10 (claude) S 1 10 10 0 -1 4194304 100 0 0 0 ${used() / 10} 0 0 0 20 0 1 0 5 1000 1\n`;
    },
  });
  let before = null;
  const shown = [];
  for (; atMs <= 24000; atMs += 3000) {
    const s = await sampler.sample();
    assert.equal(s.rows[1].cpuMs, null, 'ended meanwhile: no time, not a coarse one');
    if (before) shown.push(Math.round(cpuPercents(before, s, 4).get(10) * 10) / 10);
    before = s;
  }
  assert.deepEqual(shown, Array(8).fill(5));
});
