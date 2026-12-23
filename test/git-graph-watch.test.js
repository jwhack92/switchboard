const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { spawnSync } = require('child_process');
const { pathToFileURL } = require('url');

const { createGitGraphWatches, repoStamp } = require('../git-graph-watch');

// git-graph-watch.js: tells a window that a repository it shows has changed,
// and does nothing at all when no window shows one. No real timers: each test
// fires the one that is waiting. The stamp runs against a real repository.

const haveGit = spawnSync('git', ['--version'], { encoding: 'utf8' }).status === 0;
const settled = () => new Promise(resolve => setImmediate(resolve));

function fakeWindow(id) {
  const win = Object.assign(new EventEmitter(), {
    id, visible: true, minimized: false, destroyed: false, sent: [],
    isVisible() { return this.visible; },
    isMinimized() { return this.minimized; },
    isDestroyed() { return this.destroyed; },
  });
  win.webContents = Object.assign(new EventEmitter(), { send: (...args) => win.sent.push(args) });
  return win;
}

function setup() {
  const timers = [];
  const state = { stamp: 'a', stamps: 0 };
  const watches = createGitGraphWatches({
    stampOf: async () => { state.stamps += 1; if (state.stamp instanceof Error) throw state.stamp; return state.stamp; },
    setTimer: (fn) => { const timer = { fn }; timers.push(timer); return timer; },
    clearTimer: (timer) => { const at = timers.indexOf(timer); if (at >= 0) timers.splice(at, 1); },
  });
  return {
    watches, timers, state,
    /** Let the waiting timers fire once. */
    tick: async () => { for (const timer of timers.splice(0)) timer.fn(); await settled(); },
  };
}

test('a change is told once to the window that asked, with the view it asked for', async () => {
  const { watches, state, tick } = setup();
  const [one, two] = [fakeWindow(1), fakeWindow(2)];
  assert.equal(await watches.start(one, 7, {}), 'a');
  await watches.start(two, 7, {});
  await tick();
  assert.deepEqual(one.sent, []);
  state.stamp = 'b';
  await tick();
  await tick();
  assert.deepEqual(one.sent, [['git-graph-changed', 7, 'b']]);
  assert.deepEqual(two.sent, [['git-graph-changed', 7, 'b']]);
  watches.stop(1, 7);
  state.stamp = 'c';
  await tick();
  assert.equal(one.sent.length, 1, 'stopped');
  assert.equal(two.sent.length, 2, 'the other window goes on');
});

test('after stop no timer is left, also when it comes during a look', async () => {
  const { watches, timers, state, tick } = setup();
  const win = fakeWindow(1);
  await watches.start(win, 1, {});
  assert.equal(timers.length, 1);
  state.stamp = 'b';
  timers.splice(0)[0].fn(); // the look has started
  watches.stop(1, 1);
  await settled();
  assert.deepEqual(win.sent, []);
  assert.equal(timers.length, 0);
  await tick();
  assert.equal(timers.length, 0);

  const starting = watches.start(win, 2, {});
  watches.stop(1, 2);
  await starting;
  assert.equal(timers.length, 0, 'stopped before the first look came back');
});

test('without a repository there is no watch, and a stop during the search for it counts', async () => {
  const { watches, timers, state } = setup();
  const win = fakeWindow(1);
  assert.equal(await watches.start(win, 1, Promise.resolve(null)), null);
  assert.equal(await watches.start(win, 1, Promise.reject(new Error('gone'))), null);
  let found;
  const starting = watches.start(win, 1, new Promise(resolve => { found = resolve; }));
  watches.stop(1, 1);
  found({});
  assert.equal(await starting, null);
  assert.equal(timers.length, 0);
  assert.equal(state.stamps, 0);
  assert.deepEqual(win.eventNames(), []);
});

test('the same view asked for again replaces its watch', async () => {
  const { watches, timers } = setup();
  const win = fakeWindow(1);
  await Promise.all([watches.start(win, 1, {}), watches.start(win, 1, {})]);
  assert.equal(timers.length, 1);
});

test('a window that is minimized or hidden is not looked for, and is told on its return', async () => {
  const { watches, timers, state, tick } = setup();
  const win = fakeWindow(1);
  await watches.start(win, 1, {});
  win.minimized = true;
  win.emit('minimize');
  assert.equal(timers.length, 0, 'no polling while it cannot be seen');
  state.stamp = 'b';
  const looks = state.stamps;
  await tick();
  assert.equal(state.stamps, looks);
  win.minimized = false;
  win.emit('restore');
  await settled();
  assert.deepEqual(win.sent, [['git-graph-changed', 1, 'b']]);
  assert.equal(timers.length, 1);

  win.visible = false;
  win.emit('hide');
  assert.equal(timers.length, 0);
  win.visible = true;
  win.emit('show');
  await settled();
  assert.equal(timers.length, 1);
  assert.equal(win.sent.length, 1, 'nothing new, nothing told');
  win.minimized = true;
  win.emit('minimize');
  win.minimized = false;
  win.emit('maximize');
  await settled();
  assert.equal(timers.length, 1, 'back as the maximized window it was');
});

test('a watch started in a minimized window waits for it', async () => {
  const { watches, timers } = setup();
  const win = fakeWindow(1);
  win.minimized = true;
  await watches.start(win, 1, {});
  assert.equal(timers.length, 0);
});

for (const [what, end] of [
  ['closes', (win) => { win.destroyed = true; win.emit('closed'); }],
  ['is reloaded', (win) => win.webContents.emit('did-navigate')],
  ['loses its page', (win) => win.webContents.emit('render-process-gone')],
]) {
  test(`a window that ${what} takes its watches with it and leaves no listener`, async () => {
    const { watches, timers } = setup();
    const win = fakeWindow(1);
    await watches.start(win, 1, {});
    await watches.start(win, 2, {});
    end(win);
    assert.equal(timers.length, 0);
    assert.deepEqual([...win.eventNames(), ...win.webContents.eventNames()], []);
  });
}

test('one window cannot pile up watches', async () => {
  const { watches, timers } = setup();
  const win = fakeWindow(1);
  for (let i = 0; i < 50; i += 1) await watches.start(win, i, {});
  assert.ok(timers.length <= 4, `${timers.length} watches`);
  assert.equal(win.listenerCount('closed'), 1);
});

test('a look that fails is not a change and does not end the watch', async () => {
  const { watches, timers, state, tick } = setup();
  const win = fakeWindow(1);
  await watches.start(win, 1, {});
  state.stamp = new Error('share is away');
  await tick();
  assert.deepEqual(win.sent, []);
  assert.equal(timers.length, 1);
  state.stamp = 'b';
  await tick();
  assert.equal(win.sent.length, 1);
});

test('the stamp changes with a commit, a branch, a checkout and a stash, and not by itself', { skip: !haveGit && 'git not installed' }, async (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-gw-'));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.email=test@example.com', '-c', 'user.name=Test', ...args], { cwd: repo, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  const dirs = { gitDir: path.join(repo, '.git'), commonDir: path.join(repo, '.git') };
  git('init', '-q', '-b', 'main');
  let last = await repoStamp(dirs);
  assert.equal(await repoStamp(dirs), last);
  const changes = {
    commit: () => { fs.writeFileSync(path.join(repo, 'a'), '1'); git('add', 'a'); git('commit', '-q', '-m', 'one'); },
    branch: () => git('branch', 'feat/deep/one'),
    'a branch beside it': () => git('branch', 'feat/deep/two'),
    checkout: () => git('checkout', '-q', 'feat/deep/one'),
    stash: () => { fs.writeFileSync(path.join(repo, 'a'), '2'); git('stash', '-q'); },
    pack: () => git('pack-refs', '--all'),
  };
  for (const [name, change] of Object.entries(changes)) {
    change();
    const now = await repoStamp(dirs);
    assert.notEqual(now, last, name);
    assert.equal(await repoStamp(dirs), now, `${name}: the same again`);
    last = now;
  }
});

test('a shallow clone that gets more history has another stamp', { skip: !haveGit && 'git not installed' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'switchboard-gw-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const git = (...args) => {
    const r = spawnSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', '-c', 'maintenance.auto=false', ...args], { cwd: dir, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
  };
  git('init', '-q', '-b', 'main', 'source');
  for (const name of ['one', 'two', 'three']) git('-C', 'source', 'commit', '-q', '--allow-empty', '-m', name);
  git('clone', '-q', '--depth', '1', pathToFileURL(path.join(dir, 'source')).href, 'clone');
  const gitDir = path.join(dir, 'clone', '.git');
  const stamp = () => repoStamp({ gitDir, commonDir: gitDir });
  const first = await stamp();
  git('-C', 'clone', 'fetch', '-q', '--deepen', '1');
  const second = await stamp();
  assert.notEqual(second, first);
  git('-C', 'clone', 'fetch', '-q', '--unshallow');
  assert.notEqual(await stamp(), second);
});

test('the stamp of a folder that is not there is still a stamp', async () => {
  const gone = path.join(os.tmpdir(), 'switchboard-gw-none');
  assert.equal(typeof await repoStamp({ gitDir: gone, commonDir: gone }), 'string');
});

test('nothing in the watch or the service reads a file or runs a program synchronously', () => {
  for (const file of ['git-graph-watch.js', 'git-graph-service.js', 'git-graph-ipc.js']) {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
    assert.doesNotMatch(source, /\w+Sync\s*\(/, file);
  }
});

test('a share that does not answer has no stamp, so nothing has changed, and it is not looked at', async () => {
  const looked = [];
  const note = async (p) => { looked.push(p); return { size: 1, mtimeMs: 1 }; };
  const dirs = { gitDir: 'g', commonDir: 'g' };
  await assert.rejects(repoStamp(dirs, { access: { mayLook: () => false, fsp: { stat: note } } }));
  assert.deepEqual(looked, []);
  const silent = Object.assign(new Error('silent'), { code: 'NOT_REACHABLE' });
  await assert.rejects(repoStamp(dirs, { access: { mayLook: () => true, fsp: { stat: note, readdir: async () => { throw silent; } } } }), silent);
});
