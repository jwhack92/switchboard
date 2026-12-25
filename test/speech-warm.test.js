const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const path = require('path');

// The warm summarizer holds one long-lived `claude` process and feeds it prompts
// over stream-json. These pin the lifecycle rules that make that safe: it is
// reused, it is recycled before context grows without bound, it does not outlive
// idleness, and a HALT or a death never leaves a caller hanging or a pid
// unregistered.
//
// A fake child stands in for the CLI, so nothing spawns and nothing is billed.

function loadModule({ halted = false, startFails = false, byHand = false, planClaude } = {}) {
  const modPath = require.resolve('../speech-ipc');
  const cpPath = require.resolve('../spawn-off-main');
  const electronPath = require.resolve('electron');

  const spawned = [];
  const custodyCalls = { register: [], unregister: [], killTree: [] };
  const events = [];
  const errors = [];

  class FakeChild extends EventEmitter {
    constructor(pid) {
      super();
      this.pid = pid;
      this.written = [];
      this.stdout = new EventEmitter();
      this.stderr = new EventEmitter();
      this.stdin = Object.assign(new EventEmitter(), { write: (d) => { this.written.push(d); return true; }, end() {} });
    }
    /** Emit the stream-json a real turn produces. */
    reply(text) {
      this.stdout.emit('data', Buffer.from(
        JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } }) + '\n'
      ));
      this.stdout.emit('data', Buffer.from(
        JSON.stringify({ type: 'result', subtype: 'success', num_turns: 1 }) + '\n'
      ));
    }
  }

  const realCp = require.cache[cpPath];
  const realElectron = require.cache[electronPath];
  let nextPid = 1000;

  require.cache[cpPath] = {
    id: cpPath, filename: cpPath, loaded: true,
    exports: {
      spawn: (bin, args, { record }) => {
        const c = new FakeChild(startFails ? undefined : nextPid++);
        // As workers/spawn.js: it is in the registry before anybody hears that it runs.
        if (record?.dir === 'the registry' && record.cmdlineNeedle === 'claude' && c.pid) custodyCalls.register.push(c.pid);
        spawned.push({ bin, args, child: c });
        if (!byHand) process.nextTick(() => (startFails ? c.emit('error', new Error('spawn claude ENOENT')) : c.emit('spawn')));
        return c;
      },
    },
  };
  require.cache[electronPath] = {
    id: electronPath, filename: electronPath, loaded: true,
    exports: { ipcMain: { handle() {} } },
  };

  delete require.cache[modPath];
  const mod = require(modPath);

  let isHalted = halted;
  const used = [];
  mod.init({
    log: { info() {}, warn() {}, error: (...args) => errors.push(args.join(' ')) },
    cleanEnv: {}, planClaude, used: (spent) => used.push(spent),
    PROJECTS_DIR: path.join(__dirname, 'nowhere'),
    getCachedFolder: () => 'folder',
    driverStore: {
      isHalted: () => (isHalted ? { halted: true, reason: 'test stop' } : { halted: false }),
      appendEvent: (t, d) => events.push({ type: t, data: d }), paths: () => ({ dir: 'the registry' }),
    },
    custody: {
      unregister: (pid) => custodyCalls.unregister.push(pid),
      killTree: (pid) => custodyCalls.killTree.push(pid),
      endChild: ({ pid }) => { custodyCalls.killTree.push(pid); custodyCalls.unregister.push(pid); },
    },
  });

  if (realCp) require.cache[cpPath] = realCp; else delete require.cache[cpPath];
  if (realElectron) require.cache[electronPath] = realElectron; else delete require.cache[electronPath];

  return {
    mod, spawned, custodyCalls, events, errors, used,
    setHalted: (v) => { isHalted = v; },
    last: () => spawned[spawned.length - 1].child,
  };
}

/** Let the pending promise chain advance before asserting. */
const tick = () => new Promise(r => setImmediate(r));

test('a second summary reuses the running process instead of spawning another', async () => {
  const h = loadModule();
  const p1 = h.mod.summarize('first reply text', 40);
  await tick();
  h.last().reply('first summary');
  assert.equal((await p1).summary, 'first summary');

  const p2 = h.mod.summarize('second reply text', 40);
  await tick();
  h.last().reply('second summary');
  assert.equal((await p2).summary, 'second summary');

  assert.equal(h.spawned.length, 1, 'one process served both turns');
  assert.equal(h.custodyCalls.register.length, 1, 'registered once');
});

test('the process is launched with tools off', async () => {
  const h = loadModule();
  const p = h.mod.summarize('text', 40);
  await tick();
  h.last().reply('ok');
  await p;

  const args = h.spawned[0].args;
  for (const flag of ['--restricted', '--strict-mcp-config', '--disable-slash-commands',
                      '--no-session-persistence', '--allowed-tools', '--verbose']) {
    assert.ok(args.includes(flag), `missing ${flag}`);
  }
  // Variadic: anything after it would be swallowed as a tool name.
  assert.equal(args[args.length - 2], '--allowed-tools');
  assert.equal(args[args.length - 1], '');
});

test('context growth is bounded by recycling after RECYCLE_AFTER turns', async () => {
  const h = loadModule();
  const n = h.mod.RECYCLE_AFTER;
  for (let i = 0; i < n; i++) {
    const p = h.mod.summarize('reply ' + i, 40);
    await tick();
    h.last().reply('summary ' + i);
    await p;
  }
  assert.equal(h.spawned.length, 1, 'still the first process');

  const p = h.mod.summarize('one too many', 40);
  await tick();
  h.last().reply('after recycle');
  await p;

  assert.equal(h.spawned.length, 2, 'the next turn restarts rather than growing context');
  assert.ok(h.custodyCalls.killTree.includes(1000), 'the old process was killed');
  assert.ok(h.custodyCalls.unregister.includes(1000), 'and unregistered');
});

test('a child that dies mid-request fails that request and the next one restarts', async () => {
  const h = loadModule();
  const p = h.mod.summarize('text', 40);
  await tick();
  h.last().emit('exit', 1);

  const r = await p;
  assert.equal(r.error, 'process-died', 'the caller is answered, never left hanging');
  assert.ok(h.custodyCalls.unregister.includes(1000));

  const p2 = h.mod.summarize('again', 40);
  await tick();
  h.last().reply('recovered');
  assert.equal((await p2).summary, 'recovered');
  assert.equal(h.spawned.length, 2);
});

test('a claude that cannot be started: the caller is answered and the error event is heard', async () => {
  const h = loadModule({ startFails: true });
  const r = await h.mod.summarize('text', 40);
  assert.equal(r.error, 'spawn-failed');
  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0], /could not start: spawn claude ENOENT/);
  assert.deepEqual(h.custodyCalls.killTree, []);
});

test('HALT engaged before a summary refuses and spawns nothing', async () => {
  const h = loadModule({ halted: true });
  const r = await h.mod.summarize('text', 40);
  assert.equal(r.error, 'halted');
  assert.equal(r.reason, 'test stop');
  assert.equal(h.spawned.length, 0, 'nothing was started');
  assert.ok(h.events.some(e => e.type === 'SPAWN_VETOED'));
});

test('HALT engaged after the process is up kills it on the next summary', async () => {
  const h = loadModule();
  const p = h.mod.summarize('text', 40);
  await tick();
  h.last().reply('fine');
  await p;
  assert.equal(h.spawned.length, 1);

  h.setHalted(true);
  const r = await h.mod.summarize('text again', 40);
  assert.equal(r.error, 'halted');
  assert.ok(h.custodyCalls.killTree.includes(1000), 'the resident process is killed, not just ignored');
});

test('shutting down explicitly kills and unregisters', async () => {
  const h = loadModule();
  const p = h.mod.summarize('text', 40);
  await tick();
  h.last().reply('fine');
  await p;

  h.mod.warm.stop('requested');
  assert.ok(h.custodyCalls.killTree.includes(1000));
  assert.ok(h.custodyCalls.unregister.includes(1000));
  assert.equal(h.mod.warm.isRunning(), false);
});

test('concurrent summaries serialize rather than interleaving', async () => {
  const h = loadModule();
  const p1 = h.mod.summarize('first', 40);
  const p2 = h.mod.summarize('second', 40);
  await tick();

  // Only the first turn is in flight; the second is queued behind it.
  assert.equal(h.last().written.length, 1, 'one prompt written so far');
  h.last().reply('one');
  assert.equal((await p1).summary, 'one');

  await tick();
  assert.equal(h.last().written.length, 2, 'the queued turn goes out only after the first finished');
  h.last().reply('two');
  assert.equal((await p2).summary, 'two');
});

test('after repeated failures it gives up so the caller falls back to extractive', async () => {
  const h = loadModule();
  for (let i = 0; i < h.mod.MAX_CONSECUTIVE_FAILURES; i++) {
    const p = h.mod.summarize('text', 40);
    await tick();
    h.last().emit('exit', 1);
    await p;
  }
  const r = await h.mod.summarize('text', 40);
  assert.equal(r.error, 'giving-up');
});

test('a successful turn clears the failure count', async () => {
  const h = loadModule();
  const p1 = h.mod.summarize('text', 40);
  await tick();
  h.last().emit('exit', 1);
  await p1;
  assert.equal(h.mod.warm.failures, 1);

  const p2 = h.mod.summarize('text', 40);
  await tick();
  h.last().reply('recovered');
  await p2;
  assert.equal(h.mod.warm.failures, 0, 'one bad turn must not creep toward giving up');
});

test('an empty reply or a nonsense budget never reaches the process', async () => {
  const h = loadModule();
  assert.equal((await h.mod.summarize('', 40)).error, 'empty');
  assert.equal((await h.mod.summarize('text', 0)).error, 'bad-budget');
  assert.equal(h.spawned.length, 0);
});

test('the end of a process that was replaced does not touch the one that replaced it', async () => {
  const h = loadModule();
  for (let i = 0; i < h.mod.RECYCLE_AFTER; i++) {
    const p = h.mod.summarize('reply ' + i, 40);
    await tick();
    h.last().reply('summary ' + i);
    await p;
  }
  const old = h.last();
  const p = h.mod.summarize('one more', 40);
  await tick();
  assert.equal(h.spawned.length, 2);
  old.reply('a late answer of the old one');
  old.emit('exit', 1); // the kill lands after the new one was started
  h.last().reply('from the new one');
  assert.equal((await p).summary, 'from the new one');
  assert.ok(!h.custodyCalls.unregister.includes(1001), 'the new process can still be stopped');
  assert.equal(h.mod.warm.isRunning(), true);
});

test('a claude that has gone does not end the app when the next text is written to it', async () => {
  const h = loadModule();
  const p = h.mod.summarize('text', 40);
  await tick();
  assert.doesNotThrow(() => h.last().stdin.emit('error', new Error('write EPIPE')));
  h.last().emit('exit', 1);
  assert.equal((await p).error, 'process-died');
});

test('a claude.cmd, as npm installs it on Windows, is started by its plan; one that is not there is given up after three tries', async (t) => {
  const { PATH, HOME, USERPROFILE } = process.env;
  t.after(() => { for (const [key, value] of Object.entries({ PATH, HOME, USERPROFILE })) if (value === undefined) delete process.env[key]; else process.env[key] = value; });
  process.env.PATH = '';
  process.env.HOME = process.env.USERPROFILE = path.join(__dirname, 'nowhere');
  const h = loadModule({ planClaude: (args) => ({ how: 'direct', file: 'node.exe', args: ['cli.js', ...args] }) });
  const p = h.mod.summarize('text', 40);
  await tick();
  assert.equal(h.spawned[0].bin, 'node.exe');
  assert.deepEqual(h.spawned[0].args.slice(0, 2), ['cli.js', '-p']);
  h.last().reply('short');
  assert.equal((await p).summary, 'short');

  const none = loadModule({ planClaude: () => ({ how: 'none', error: 'not found' }) });
  const said = [];
  for (let i = 0; i < 4; i++) said.push((await none.mod.summarize('text', 40)).error);
  assert.deepEqual(said, ['spawn-failed', 'spawn-failed', 'spawn-failed', 'giving-up']);
  assert.equal(none.spawned.length, 0);
});

test('stopped while it is still being started, it is ended as soon as it runs, and is in the registry until then', async () => {
  const h = loadModule({ byHand: true });
  const p = h.mod.summarize('text', 40);
  await tick();
  h.mod.warm.stop('requested');
  h.last().emit('spawn');
  assert.equal((await p).error, 'stopped');
  assert.deepEqual([h.custodyCalls.register, h.custodyCalls.killTree], [[1000], [1000]]);
  assert.equal(h.mod.warm.isRunning(), false);

  // The global stop writes its word and ends what is registered: this one was not yet.
  const q = h.mod.summarize('text', 40);
  await tick();
  h.setHalted(true);
  h.last().emit('spawn');
  assert.equal((await q).error, 'halted');
  assert.ok(h.custodyCalls.killTree.includes(1001));
});

test('two that ask while it is being started start one', async () => {
  const h = loadModule({ byHand: true });
  const both = Promise.all([h.mod.warm.start(), h.mod.warm.start()]);
  h.last().emit('spawn');
  assert.deepEqual(await both, [{ ok: true }, { ok: true }]);
  assert.equal(h.spawned.length, 1);
});

test('what a summary cost is told once, also when it was stopped before its end', async () => {
  const h = loadModule();
  const first = h.mod.summarize('first reply text', 40);
  await tick();
  h.last().reply('Short.');
  await first;
  const second = h.mod.summarize('second reply text', 40);
  await tick();
  h.mod.warm.stop('requested');
  await second;
  assert.deepEqual(h.used[0], { model: 'claude-haiku-4-5', input: 0, cached: 0, written: 0, output: 0, usd: 0 });
  assert.equal(h.used.length, 2);
  assert.ok(h.used[1].input > 4 && h.used[1].usd > 0, 'it was sent');
});
