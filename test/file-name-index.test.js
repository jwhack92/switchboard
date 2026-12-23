'use strict';
// The file name index: the walk in workers/index-file-names.js, its client
// file-name-index.js, and what the resolver does with their answers.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');

const { createNameIndex, walkSkips, LIMITS } = require('../workers/index-file-names');
const { createFileNameIndex } = require('../file-name-index');
const { resolveFileReferences } = require('../terminal-file-links');

const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-names-')));
test.after(() => fs.rmSync(outer, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));

function tree(name, files) {
  const root = path.join(outer, name);
  fs.mkdirSync(root, { recursive: true });
  for (const file of files) put(root, file);
  return root;
}

function put(root, file) {
  const full = path.join(root, file);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, 'x');
}

const relatives = (answer) => answer.matches.map(match => match.relative);
const find = (index, root, name, extra = {}) => index.lookup({ roots: [root], name, ...extra });

// A clock the test moves and a disk that counts how often the root is listed.
function watched(root, options = {}) {
  const clock = { now: 1000 };
  const counts = { walks: 0, lists: 0 };
  const fsp = {
    readdir: (dir, how) => {
      counts.lists++;
      if (dir === root) counts.walks++;
      return fs.promises.readdir(dir, how);
    },
  };
  return { clock, counts, index: createNameIndex({ now: () => clock.now, fsp, ...options }) };
}

// The index without its thread, for the resolver.
const namesOf = (index) => ({
  lookup: (roots, name, options) => index.lookup({ roots, name, ...options }),
});

const one = async (reference, options) => (await resolveFileReferences([reference], options))[0];

// ── the walk ───────────────────────────────────────────────────────────────

test('the limits are 100,000 files, 4 seconds, 32 levels and 6 roots', () => {
  assert.deepEqual(LIMITS, { files: 100000, ms: 4000, depth: 32, roots: 6, hitAge: 30000, missAge: 10000 });
});

test('a walk finds nested files and nothing in a skipped folder or behind a link', async () => {
  const skipped = ['.git', 'node_modules', 'vendor', '.venv', 'venv', '__pycache__'];
  const root = tree('walk', ['a.js', 'src/deep/er/a.js', 'src/b.js', ...skipped.map(dir => `${dir}/a.js`), 'src/node_modules/p/a.js']);
  const elsewhere = tree('walk-linked', ['a.js', 'only-behind-link.js']);
  fs.symlinkSync(elsewhere, path.join(root, 'linked'), 'junction');
  const index = createNameIndex();
  const answer = await find(index, root, 'a.js');
  assert.deepEqual(relatives(answer), ['a.js', 'src/deep/er/a.js'], 'shallow first');
  assert.deepEqual([answer.total, answer.partial], [2, false]);
  assert.equal(answer.matches[0].root, root);
  assert.deepEqual(relatives(await find(index, root, 'only-behind-link.js')), []);
  assert.deepEqual(relatives(await find(index, root, 'linked')), []);
});

test('worktrees are skipped from the outer root and indexed when one is the root', async () => {
  const root = tree('trees', ['.claude/worktrees/x/w.js', '.claude-worktrees/y/w.js', '.worktrees/z/w.js',
    '.claude/skills/w.js', 'worktrees/w.js']);
  const index = createNameIndex();
  assert.deepEqual(relatives(await find(index, root, 'w.js')), ['worktrees/w.js', '.claude/skills/w.js']);
  for (const inside of ['.claude/worktrees/x', '.claude-worktrees/y', '.worktrees/z']) {
    assert.deepEqual(relatives(await find(index, path.join(root, inside), 'w.js')), ['w.js'], inside);
  }
});

test('walkSkips says whether the outer walk reaches a folder', () => {
  const skips = (inner) => walkSkips('/work/app', `/work/app/${inner}`, 'linux');
  for (const inner of ['.claude/worktrees/x', '.worktrees/z', 'node_modules/p', 'a/vendor']) assert.ok(skips(inner), inner);
  for (const inner of ['src', '.claude', 'worktrees/x', 'Node_Modules/p']) assert.ok(!skips(inner), inner);
  assert.ok(walkSkips('C:\\work', 'C:\\work\\Node_Modules\\p', 'win32'));
  assert.ok(walkSkips('/work/app/.claude', '/work/app/.claude/worktrees/x', 'linux'));
  assert.ok(skips(Array(33).fill('d').join('/')), 'deeper than the level limit');
  assert.ok(!skips(Array(32).fill('d').join('/')));
});

test('names ignore case on win32 only, and a suffix starts at a folder boundary', async () => {
  const root = tree('case', ['src/parts/Main.js', 'src/xparts/Main.js', 'xparts/Main.js']);
  const win = createNameIndex({ platform: 'win32' });
  assert.equal((await find(win, root, 'main.JS')).total, 3);
  assert.deepEqual(relatives(await find(win, root, 'main.js', { suffix: 'PARTS/main.js' })), ['src/parts/Main.js']);
  const posix = createNameIndex({ platform: 'linux' });
  assert.equal((await find(posix, root, 'main.js')).total, 0);
  assert.equal((await find(posix, root, 'Main.js', { suffix: 'Parts/Main.js' })).total, 0);
});

test('limit caps the matches and total counts them all', async () => {
  const root = tree('cap', ['a/x.js', 'b/x.js', 'c/x.js']);
  const answer = await find(createNameIndex(), root, 'x.js', { limit: 2 });
  assert.deepEqual([answer.matches.length, answer.total], [2, 3]);
});

test('several roots answer in root order, and a root that is not there is empty', async () => {
  const first = tree('order-1', ['deep/er/x.js']);
  const second = tree('order-2', ['x.js']);
  const answer = await createNameIndex().lookup({ roots: [first, path.join(outer, 'gone'), second, first], name: 'x.js' });
  assert.deepEqual(answer.matches, [{ root: first, relative: 'deep/er/x.js' }, { root: second, relative: 'x.js' }]);
  assert.equal(answer.partial, false);
});

test('the file limit marks the root partial', async () => {
  const root = tree('files', ['a.js', 'b.js', 'c.js', 'd.js']);
  assert.equal((await find(createNameIndex({ limits: { files: 4 } }), root, 'a.js')).partial, false);
  assert.equal((await find(createNameIndex({ limits: { files: 3 } }), root, 'a.js')).partial, true);
});

test('the level limit marks the root partial', async () => {
  const root = tree('levels', ['one/two/x.js']);
  const all = await find(createNameIndex({ limits: { depth: 2 } }), root, 'x.js');
  assert.deepEqual([all.total, all.partial], [1, false]);
  const cut = await find(createNameIndex({ limits: { depth: 1 } }), root, 'x.js');
  assert.deepEqual([cut.total, cut.partial], [0, true]);
});

test('the time limit marks the root partial, also when a folder never lists', async () => {
  const root = tree('time', ['x.js', 'a/b/c/x.js']);
  const clock = { now: 0 };
  const slow = createNameIndex({
    now: () => clock.now,
    fsp: { readdir: (dir, how) => { clock.now += 3000; return fs.promises.readdir(dir, how); } },
  });
  const answer = await find(slow, root, 'x.js');
  assert.deepEqual([relatives(answer), answer.partial], [['x.js'], true]);

  const stuck = createNameIndex({
    limits: { ms: 40 },
    fsp: { readdir: (dir, how) => (dir === root ? fs.promises.readdir(dir, how) : new Promise(() => {})) },
  });
  const hung = await find(stuck, root, 'x.js');
  assert.deepEqual([relatives(hung), hung.partial], [['x.js'], true]);
});

test('age: a hit is served for 30 s; a miss on an index older than 10 s walks once', async () => {
  const root = tree('age', ['old.js']);
  const { clock, counts, index } = watched(root);
  assert.equal((await find(index, root, 'old.js')).total, 1);
  clock.now += 29000;
  assert.equal((await find(index, root, 'old.js')).total, 1);
  assert.equal(counts.walks, 1, 'a hit at 29 s does not walk');
  clock.now += 2000;
  await find(index, root, 'old.js');
  assert.equal(counts.walks, 2, 'a hit at 31 s does');

  put(root, 'new.js');
  clock.now += 5000;
  assert.equal((await find(index, root, 'new.js')).total, 0);
  assert.equal(counts.walks, 2, 'a miss at 5 s does not walk');
  clock.now += 6000;
  assert.equal((await find(index, root, 'new.js')).total, 1);
  assert.equal(counts.walks, 3, 'a miss at 11 s walks once');
  clock.now += 11000;
  assert.equal((await find(index, root, 'nowhere.js')).total, 0);
  assert.equal(counts.walks, 4, 'and once for a name that is not there at all');
});

test('two lookups at once share one walk', async () => {
  const root = tree('shared', ['x.js', 'y.js']);
  const { counts, index } = watched(root);
  const answers = await Promise.all([find(index, root, 'x.js'), find(index, root, 'y.js')]);
  assert.deepEqual(answers.map(answer => answer.total), [1, 1]);
  assert.equal(counts.walks, 1);
});

test('at most 6 roots are kept and the least used one is dropped', async () => {
  const roots = Array.from({ length: 7 }, (_, i) => tree(`six-${i}`, ['x.js']));
  const listed = [];
  const index = createNameIndex({ fsp: { readdir: (dir, how) => { listed.push(dir); return fs.promises.readdir(dir, how); } } });
  for (const root of roots.slice(0, 6)) await find(index, root, 'x.js');
  await find(index, roots[0], 'x.js');
  await find(index, roots[6], 'x.js');
  listed.length = 0;
  await find(index, roots[0], 'x.js');
  assert.deepEqual(listed, []);
  await find(index, roots[1], 'x.js');
  assert.deepEqual(listed, [roots[1]]);
});

// ── the client ─────────────────────────────────────────────────────────────

function fakeWorkers() {
  const made = [];
  class FakeWorker extends EventEmitter {
    constructor(file) { super(); this.file = file; this.posted = []; this.terminated = 0; this.unrefs = 0; made.push(this); }
    postMessage(message) { this.posted.push(message); }
    unref() { this.unrefs++; }
    terminate() { this.terminated++; return Promise.resolve(); }
    reply(at, matches = []) {
      this.emit('message', { id: this.posted[at].id, matches, total: matches.length, partial: false });
    }
  }
  return { made, WorkerClass: FakeWorker };
}

// On Windows '/r' is on the drive of this folder, and any drive but that of the user is asked first whether it answers.
const LOCAL = { mayLook: () => true };
const MISSED = { matches: [], total: 0, partial: true };

test('client: one unref\'d worker, and each answer goes to its own lookup', async () => {
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL });
  assert.deepEqual(await names.lookup([], 'x.js'), { matches: [], total: 0, partial: false });
  assert.equal(made.length, 0, 'no roots, no worker');
  const first = names.lookup(['/r'], 'a.js', { suffix: 'p/a.js', limit: 3 });
  const second = names.lookup(['/r'], 'b.js');
  assert.equal(made.length, 1);
  assert.equal(made[0].unrefs, 1);
  assert.equal(made[0].file, path.join(__dirname, '..', 'workers', 'index-file-names.js'));
  const { id, ...sent } = made[0].posted[0];
  assert.deepEqual(sent, { type: 'lookup', roots: ['/r'], name: 'a.js', suffix: 'p/a.js', limit: 3 });
  made[0].reply(1, [{ root: '/r', relative: 'b.js' }]);
  made[0].reply(0);
  assert.deepEqual(await first, { matches: [], total: 0, partial: false });
  assert.deepEqual((await second).matches, [{ root: '/r', relative: 'b.js' }]);
  names.stop();
});

test('client: a crash answers partial and the next lookup starts a new worker', async () => {
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL });
  for (const [round, crash] of [worker => worker.emit('error', new Error('boom')), worker => worker.emit('exit', 1)].entries()) {
    const pending = [names.lookup(['/r'], 'a.js'), names.lookup(['/r'], 'b.js')];
    crash(made[round]);
    assert.deepEqual(await Promise.all(pending), [MISSED, MISSED]);
  }
  const next = names.lookup(['/r'], 'c.js');
  assert.equal(made.length, 3);
  made[1].emit('exit', 1);
  made[2].reply(0);
  assert.equal((await next).partial, false, 'a late exit of an old worker changes nothing');
  names.stop();
});

test('client: a worker that is late answers partial and goes on; one that says nothing for long is ended', async () => {
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL, stuckMs: 60 });
  assert.deepEqual(await names.lookup(['/r'], 'a.js', { deadlineMs: 20 }), MISSED);
  assert.equal(made[0].terminated, 0, 'what it has read is not read again');
  const next = names.lookup(['/r'], 'a.js');
  assert.equal(made.length, 1);
  made[0].reply(1);
  assert.notDeepEqual(await next, MISSED);
  assert.deepEqual(await names.lookup(['/r'], 'b.js', { deadlineMs: 80 }), MISSED);
  assert.equal(made[0].terminated, 1);
  names.stop();
});

test('client: when the computer slept or this thread was busy, the worker was not silent', async () => {
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL, stuckMs: 60 });
  const answer = names.lookup(['/r'], 'a.js', { deadlineMs: 20 });
  const until = Date.now() + 100;
  while (Date.now() < until);
  assert.deepEqual(await answer, MISSED);
  assert.equal(made[0].terminated, 0);
  names.stop();
});

test('client: a worker that cannot start or be posted to answers partial', async () => {
  class NoStart { constructor() { throw new Error('no thread'); } }
  assert.deepEqual(await createFileNameIndex({ WorkerClass: NoStart, access: LOCAL }).lookup(['/r'], 'a.js'), MISSED);
  const { WorkerClass } = fakeWorkers();
  class NoPost extends WorkerClass { postMessage() { throw new Error('closed'); } }
  assert.deepEqual(await createFileNameIndex({ WorkerClass: NoPost, access: LOCAL }).lookup(['/r'], 'a.js'), MISSED);
});

test('client: the worker stops after 60 s without a lookup', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL });
  let pending = names.lookup(['/r'], 'a.js');
  made[0].reply(0);
  await pending;
  t.mock.timers.tick(59000);
  pending = names.lookup(['/r'], 'b.js');
  t.mock.timers.tick(2000);
  assert.equal(made[0].terminated, 0, 'a lookup in flight is not idle');
  made[0].reply(1);
  await pending;
  t.mock.timers.tick(59999);
  assert.equal(made[0].terminated, 0);
  t.mock.timers.tick(1);
  assert.equal(made[0].terminated, 1);
});

test('client: stop() ends the worker, answers what is pending and starts nothing again', async () => {
  const { made, WorkerClass } = fakeWorkers();
  const names = createFileNameIndex({ WorkerClass, access: LOCAL });
  const pending = names.lookup(['/r'], 'a.js');
  names.stop();
  assert.deepEqual(await pending, MISSED);
  assert.equal(made[0].terminated, 1);
  assert.deepEqual(await names.lookup(['/r'], 'a.js'), MISSED);
  assert.equal(made.length, 1);
  names.stop();
});

test('client: a real worker answers a real lookup', async () => {
  const root = tree('real', ['src/x.js', 'node_modules/x.js']);
  const names = createFileNameIndex();
  try {
    assert.deepEqual(await names.lookup([root], 'x.js'),
      { matches: [{ root, relative: 'src/x.js' }], total: 1, partial: false });
  } finally {
    names.stop();
  }
});

// ── the resolver with the index ────────────────────────────────────────────

test('a bare name in a folder and in the index as the same file is one target', async () => {
  const root = tree('r5a', ['main.js']);
  const options = { bases: [root], indexRoots: [root], names: namesOf(createNameIndex()) };
  assert.deepEqual(await one('main.js:7', options), { filePath: path.join(root, 'main.js'), line: 7, column: 1 });
});

test('a bare name in two places gives two choices, the folder match first', async () => {
  const root = tree('r5b', ['lib/main.js', 'pkg/web/main.js']);
  const web = path.join(root, 'pkg', 'web');
  const answer = await one('main.js', {
    bases: [{ path: web, label: 'Current folder' }],
    indexRoots: [{ path: root, label: 'Repository root' }],
    names: namesOf(createNameIndex()),
  });
  assert.deepEqual(answer, { choices: [
    { filePath: path.join(web, 'main.js'), label: 'Current folder' },
    { filePath: path.join(root, 'lib', 'main.js'), label: 'Repository root' },
  ] });
});

test('a name only the index has opens it, and without the index it is nothing', async () => {
  const root = tree('r5c', ['deep/er/only.js']);
  const options = { bases: [root], indexRoots: [root], names: namesOf(createNameIndex()) };
  assert.deepEqual(await one('@only.js:3-5', options),
    { filePath: path.join(root, 'deep', 'er', 'only.js'), line: 3, column: 1, endLine: 5 });
  assert.equal(await one('only.js', { bases: [root] }), null);
});

test('a relative path is matched in the index at a folder boundary, only when the folders have nothing', async () => {
  const root = tree('r6', ['src/parts/a.js', 'xparts/a.js', 'src/xparts/a.js', 'here/parts/b.js', 'there/parts/b.js']);
  const names = namesOf(createNameIndex());
  const options = { bases: [path.join(root, 'here')], indexRoots: [root], names };
  assert.deepEqual(await one('parts/a.js', options), { filePath: path.join(root, 'src', 'parts', 'a.js') });
  assert.deepEqual(await one('parts/b.js', options), { filePath: path.join(root, 'here', 'parts', 'b.js') });
  assert.equal((await one('parts/b.js', { ...options, bases: [root] })).choices.length, 2);
  assert.equal(await one('arts/a.js', options), null);
  assert.equal(await one('./parts/a.js', options), null, './ uses the folders only');
  assert.equal(await one('src/../parts/a.js', options), null);
});

test('on win32 a backslash path reads the index, whatever the case', async () => {
  const asked = [];
  const names = { lookup: async (roots, name, options) => { asked.push([name, options.suffix]); return { matches: [], total: 0, partial: false }; } };
  await one('Parts\\a.js', { platform: 'win32', indexRoots: ['C:\\work'], names,
    stat: async () => { throw new Error('ENOENT'); } });
  assert.deepEqual(asked, [['a.js', 'Parts/a.js']]);
});

test('two words around a slash are not looked for in the index', async () => {
  const asked = [];
  const names = { lookup: async (_roots, name) => { asked.push(name); return { matches: [], total: 0, partial: false }; } };
  const options = { platform: 'linux', bases: ['/work'], indexRoots: ['/work'], names, stat: async () => { throw new Error('ENOENT'); } };
  assert.equal(await one('and/or', options), null);
  assert.deepEqual(asked, []);
  await one('src/a.js', options);
  await one('docs/LICENSE', options);
  await one('conf/.env.example', options);
  assert.deepEqual(asked, ['a.js', 'LICENSE', '.env.example']);
});

test('a diff path: the folders come before the index', async () => {
  const root = tree('r-diff', ['src/x.js', 'pkg/a/src/x.js']);
  const options = { bases: [root], indexRoots: [root], names: namesOf(createNameIndex()) };
  assert.deepEqual(await one('a/src/x.js', options), { filePath: path.join(root, 'src', 'x.js') });
  const deep = tree('r-diff-2', ['pkg/a/src/y.js', 'other/y.js']);
  assert.deepEqual(await one('a/src/y.js', { bases: [deep], indexRoots: [deep], names: namesOf(createNameIndex()) }),
    { filePath: path.join(deep, 'pkg', 'a', 'src', 'y.js') });
});

test('an index entry deleted since the walk is not returned', async () => {
  const root = tree('r7', ['deep/gone.js', 'deep/two.js', 'other/two.js']);
  const options = { bases: [root], indexRoots: [root], names: namesOf(createNameIndex()) };
  assert.ok(await one('gone.js', options));
  fs.rmSync(path.join(root, 'deep', 'gone.js'));
  fs.rmSync(path.join(root, 'other', 'two.js'));
  assert.equal(await one('gone.js', options), null);
  assert.deepEqual(await one('two.js', options), { filePath: path.join(root, 'deep', 'two.js') });
});

test('a partial index never opens a file by itself', async () => {
  const root = tree('r8', ['main.js']);
  const stopped = namesOf(createNameIndex({ limits: { files: 0 } }));
  assert.deepEqual(await one('main.js', { bases: [root], indexRoots: [root], names: stopped }),
    { choices: [{ filePath: path.join(root, 'main.js'), label: root }], partial: true });
  const found = { lookup: async () => ({ matches: [{ root, relative: 'main.js' }], total: 1, partial: true }) };
  assert.deepEqual(await one('main.js', { indexRoots: [root], names: found }),
    { choices: [{ filePath: path.join(root, 'main.js'), label: root }], partial: true });
});

test('an index that does not answer in time, or fails, counts as partial', async () => {
  const root = tree('r8b', ['main.js']);
  for (const lookup of [() => new Promise(() => {}), async () => { throw new Error('x'); }]) {
    const answer = await one('main.js', { bases: [root], indexRoots: [root], names: { lookup }, deadlineMs: 1000 });
    assert.deepEqual(answer, { choices: [{ filePath: path.join(root, 'main.js'), label: root }], partial: true });
  }
});

test('matches the index did not send are counted in more', async () => {
  const root = tree('r-more', Array.from({ length: 45 }, (_, i) => `d${String(i).padStart(2, '0')}/x.js`));
  const answer = await one('x.js', { indexRoots: [root], names: namesOf(createNameIndex()) });
  assert.equal(answer.choices.length, 20);
  assert.equal(answer.more, 25);
});

test('an index root that is not a local folder is never asked about', async () => {
  let calls = 0;
  const names = { lookup: async () => { calls++; return { matches: [], total: 0, partial: false }; } };
  await one('x.js', { platform: 'win32', indexRoots: ['\\\\srv\\share', 'relative'], names });
  assert.equal(calls, 0);
});

// ── main.js ────────────────────────────────────────────────────────────────

test('main.js stops the index in before-quit', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
  const quit = main.slice(main.indexOf("app.on('before-quit', (event) => {"), main.indexOf("app.on('will-quit', () => {"));
  assert.match(quit, /try \{ fileNames\.stop\(\); \} catch/);
});

test('a share that does not answer is not walked, and the answer says that something may be missing', async (t) => {
  const root = tree('beside-a-share', ['x.js']);
  const share = path.join(outer, 'share');
  const index = createFileNameIndex({ access: { mayLook: (r) => r !== share, reachable: async (roots) => roots.filter((r) => r !== share) } });
  t.after(() => index.stop());
  assert.deepEqual(await index.lookup([root, share], 'x.js'), { matches: [{ root, relative: 'x.js' }], total: 1, partial: true });
  assert.deepEqual(await index.lookup([share], 'x.js'), { matches: [], total: 0, partial: true });
});

test('a walk that hangs holds three threads at most, and reads no more once it was given up', async () => {
  const folders = Array.from({ length: 10 }, (_, i) => ({ name: 'd' + i, isSymbolicLink: () => false, isDirectory: () => true, isFile: () => false }));
  const held = [];
  const index = createNameIndex({ limits: { ms: 60 }, fsp: {
    readdir: (dir) => (dir === '/r' ? Promise.resolve(folders) : new Promise((resolve) => held.push(resolve))),
  } });
  assert.equal((await index.lookup({ roots: ['/r'], name: 'x.js' })).partial, true);
  assert.equal(held.length, 3);
  held.forEach((resolve) => resolve([]));
  await new Promise(setImmediate);
  assert.equal(held.length, 3);
});
