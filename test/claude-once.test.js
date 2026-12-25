'use strict';
// One question to Claude in a process of its own (claude-once.js), with real programs: a stand-in for claude.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createOnce, argsFor, LONGEST_MS, GOES_MS, AGAIN_MS } = require('../claude-once');

const STANDIN = path.join(__dirname, '..', 'test-support', 'claude-once-cli.js');
const RULES = 'Say where it stands.';

function setup(t) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'once-')));
  const h = { dir, spawned: [], alive: new Set(), most: 0, ended: [], forgotten: [], used: [], logged: [], priorities: [], isHalted: false, isDeaf: false, heard: 0, shorter: {} };
  const { spawn } = require('../spawn-off-main');
  h.once = createOnce({
    tag: 'card-texts', launch: (args) => ({ file: process.execPath, args }), env: process.env, record: { dir: 'registry' }, folder: async () => dir,
    spawn: (file, args, { record, ...options }) => {
      const child = spawn(file, [STANDIN, ...args], options);
      h.spawned.push({ args, record, options });
      h.alive.add(child);
      h.most = Math.max(h.most, h.alive.size);
      child.on('exit', () => h.alive.delete(child));
      child.stdout.on('data', () => { h.heard += 1; });
      return child;
    },
    end: (child) => { h.ended.push(child.pid); if (!h.isDeaf) child.kill('SIGKILL'); }, forget: (pid) => h.forgotten.push(pid),
    haltedNow: () => h.isHalted, log: { warn: (text) => h.logged.push(text) }, used: (spent) => h.used.push(spent),
    setPriority: (...args) => h.priorities.push(args),
    later: (fn, ms) => setTimeout(fn, h.shorter[ms] ?? ms),
  });
  h.until = async (is) => { while (!is()) await new Promise((resolve) => setTimeout(resolve, 20)); };
  h.ask = (title) => h.once.ask({ model: 'small', rules: RULES, message: `Title: ${title}` });
  t.after(async () => { h.isDeaf = false; h.once.stop(); for (const child of h.alive) child.kill('SIGKILL'); for (const child of h.alive) await new Promise((resolve) => child.once('exit', resolve)); await new Promise((resolve) => setTimeout(resolve, 200)); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); });
  return h;
}

test('it has no tools, no transcript, no settings and no notes of the user, and an empty folder', async (t) => {
  const args = argsFor('small', RULES);
  assert.deepEqual(args.slice(-2), ['--tools', '']);
  for (const flag of ['-p', '--no-session-persistence', '--restricted', '--strict-mcp-config', '--disable-slash-commands']) assert.ok(args.includes(flag), flag);
  const h = setup(t);
  const { text } = await h.ask('one');
  const said = JSON.parse(text);
  assert.deepEqual([said.where, said.now, said.next, said.args, said.notes], ['About one', h.dir, '1', args, '1']);
  assert.deepEqual(h.spawned[0].record, { dir: 'registry', cwd: h.dir, tag: 'card-texts', cmdlineNeedle: 'claude' });
  assert.deepEqual([h.spawned[0].options.windowsHide, h.priorities.map(([, value]) => value)], [true, [os.constants.priority.PRIORITY_BELOW_NORMAL]], 'no window, below normal');
  assert.deepEqual(h.used, [{ model: 'small', input: 100, cached: 20, written: 10, output: 40, usd: 0.0004 }]);
  assert.deepEqual([h.forgotten.length, h.ended, h.alive.size], [1, [], 0], 'it ended by itself');
});

test('never two at once: also one that answered and does not end holds the next one up', async (t) => {
  const h = setup(t);
  h.shorter[GOES_MS] = 300;
  const first = h.ask('stays');
  assert.equal(await h.ask('two'), null);
  assert.match((await first).text, /About stays/);
  assert.equal(h.ended.length, 1);
  assert.match((await h.ask('three')).text, /About three/, 'each process hears of one session only');
  assert.deepEqual([h.spawned.length, h.most], [2, 1]);
});

test('each way to fail has an end, and says nothing of the session in the log', async (t) => {
  const h = setup(t);
  assert.deepEqual(await h.ask('dies secret-words'), { error: 'died' });
  assert.deepEqual(await h.ask('refused secret-words'), { error: 'refused', isLimit: false, isLogin: true });
  h.shorter[LONGEST_MS] = 400;
  assert.deepEqual(await h.ask('hangs secret-words'), { error: 'long' });
  assert.deepEqual([h.ended.length, h.used.length, h.once.isBusy()], [1, 3, false], 'every run is counted');
  assert.doesNotMatch(h.logged.join(), /secret-words/);
});

test('a stop ends it, also while it is being started, and nothing starts while all is stopped', async (t) => {
  const h = setup(t);
  const asked = h.ask('hangs');
  setTimeout(() => h.once.stop(), 20);
  assert.deepEqual(await asked, { error: 'stopped' });
  const { length } = h.spawned;
  h.isHalted = true;
  assert.deepEqual(await h.ask('one'), { error: 'stopped' });
  assert.equal(h.spawned.length, length);
});

test('a run that was ended before its answer counts what was sent to it', async (t) => {
  const h = setup(t);
  const asked = h.ask('hangs');
  await h.until(() => h.priorities.length); // it runs, and has the message
  h.once.stop();
  await asked;
  const [{ input, usd, ...more }] = h.used;
  assert.equal(input, Math.ceil((RULES.length + 'Title: hangs'.length) / 4));
  assert.deepEqual([usd, more], [null, { model: 'small', cached: 0, written: 0, output: 0 }]);
  // The stop of all starts ends it from outside.
  const other = h.ask('hangs');
  await h.until(() => h.priorities.length > 1);
  h.isHalted = true;
  for (const child of h.alive) child.kill('SIGKILL');
  assert.equal((await other).error, 'stopped');
  assert.equal(h.used.at(-1)?.input, input);
});

test('a process that does not end is ended again, and its late answer is still counted', async (t) => {
  const h = setup(t);
  h.shorter[AGAIN_MS] = 300;
  h.isDeaf = true;
  const asked = h.ask('late');
  await h.until(() => h.priorities.length);
  h.once.stop();
  await h.until(() => h.heard);
  assert.deepEqual([h.ended.length >= 1, h.once.isBusy()], [true, true]);
  const { length } = h.ended;
  h.isDeaf = false;
  assert.deepEqual(await asked, { error: 'stopped' }, 'too late for the card');
  assert.deepEqual([h.ended.length > length, h.once.isBusy(), h.used.map(({ usd }) => usd)], [true, false, [0.0004]]);
});
