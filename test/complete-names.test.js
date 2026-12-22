'use strict';
// What is offered after "@": complete-names.js, and the list of files behind it
// (workers/find-in-files.js with real folders and the real git, find-in-files.js in main).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');

const { indexNames, offerNames, MOST_ROWS } = require('../complete-names');
const { createFinder } = require('../workers/find-in-files');
const { createFindInFiles, cleanCompletion } = require('../find-in-files');

const NOW = Date.parse('2026-12-22T12:00:00Z');
const HOUR = 3600000;
const offered = (files, typed, times = {}) => offerNames(indexNames(files), typed, { times: new Map(Object.entries(times)), now: NOW }).map((one) => one.path);

test('files and the folders around them are offered, the best name first', () => {
  const files = ['docs/apple.md', 'src/app.js', 'src/deep/map.js', 'readme.md'];
  assert.deepEqual(offered(files, 'app'), ['src/app.js', 'docs/apple.md']);
  assert.deepEqual(offered(files, 'dee'), ['src/deep', 'src/deep/map.js']);
  assert.deepEqual(offered(files, 'sdm'), ['src/deep/map.js'], 'letters are enough');
  assert.deepEqual(offered(files, 'nothing'), []);
});

test('of two names that fit alike the one that was changed last is first', () => {
  const files = ['a/view.js', 'b/view.js'];
  assert.equal(offered(files, 'view')[0], 'a/view.js');
  assert.equal(offered(files, 'view', { 'b/view.js': NOW - HOUR / 2, 'a/view.js': NOW - 40 * HOUR })[0], 'b/view.js');
  assert.equal(offered(['view.js', 'preview-old.js'], 'view', { 'preview-old.js': NOW })[0], 'view.js', 'but a change does not beat a better name');
});

test('with nothing typed: what was changed last, then what lies at the top, folders first', () => {
  const files = ['z.md', 'src/a.js', 'src/b.js', 'B.md', 'lib/c.js'];
  assert.deepEqual(offered(files, '', { 'src/b.js': 5, 'lib/c.js': 9, 'z.md': 1 }), ['lib/c.js', 'src/b.js', 'z.md', 'lib', 'src', 'B.md']);
  assert.deepEqual(offered(files, './'), ['lib', 'src', 'B.md', 'z.md']);
  const many = Array.from({ length: 30 }, (_, i) => `d/${i}`);
  assert.deepEqual(offered(many, '', Object.fromEntries(many.map((file, i) => [file, i]))), [...many.slice(-8).reverse(), 'd'], 'a few of them');
});

test('after a folder what is in it comes first, however the folder is written', () => {
  const files = ['src/app.js', 'src/ui/app.css', 'other/src/app.ts', 'src/zebra.js'];
  assert.deepEqual(offered(files, 'src/'), ['src/ui', 'src/app.js', 'src/zebra.js']);
  assert.deepEqual(offered(files, 'SRC\\'), ['src/ui', 'src/app.js', 'src/zebra.js']);
  assert.deepEqual(offered(files, 'src/app'), ['src/app.js', 'src/ui/app.css', 'other/src/app.ts']);
  const [first] = offerNames(indexNames(files), 'src/app');
  assert.deepEqual(first.marks.map(([from, to]) => first.path.slice(from, to)), ['app']);
});

test('a name that cannot be written after "@" is not offered', () => {
  assert.deepEqual(offered(['a"b.txt', 'a\nb.txt', 'a\u001bb.txt', 'a\ufffdb.txt', 'a b.txt'], 'a'), ['a b.txt']);
});

// ── The thread ──────────────────────────────────────────────────────────────

const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-complete-')));
test.after(() => fs.rmSync(outer, { recursive: true, force: true }));
const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], { cwd: root, stdio: 'pipe' });

function tree(name, files) {
  const root = path.join(outer, name);
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), file === '.gitignore' ? 'out/\n' : 'x\n');
  }
  return root;
}

function thread(options) {
  const heard = [];
  const finder = createFinder({ post: (message) => heard.push(message), ...options });
  return { heard, finder, ask: async (root, words, more) => { await finder.complete({ id: 1, root, words, more }); return heard.filter((m) => m.type === 'completed').at(-1); } };
}

test('in a repository ignored and deleted files are left out; new ones are there, the last changed first', async () => {
  const root = tree('repo', ['.gitignore', 'src/kept.js', 'src/gone.js', 'old/gone.js']);
  git(root, 'init', '-q');
  git(root, 'add', '.');
  git(root, 'commit', '-q', '-m', 'x');
  tree('repo', ['out/built.js', 'fresh.js']);
  fs.rmSync(path.join(root, 'old'), { recursive: true });
  fs.rmSync(path.join(root, 'src/gone.js'));
  for (const [file, at] of [['src/kept.js', 9e8], ['fresh.js', 5e8], ['.gitignore', 1e8]]) fs.utimesSync(path.join(root, file), at, at);
  const { items, error } = await thread().ask(root, '');
  assert.equal(error, undefined);
  assert.deepEqual(items.map((one) => [one.path, one.folder]), [['src/kept.js', false], ['fresh.js', false], ['.gitignore', false], ['src', true]]);
});

test('elsewhere the folder is walked, without node_modules', async () => {
  const root = tree('plain', ['a/b.js', 'node_modules/b.js']);
  assert.deepEqual((await thread().ask(root, 'b.js')).items.map((one) => one.path), ['a/b.js']);
  assert.deepEqual(await thread().ask(path.join(outer, 'none'), ''), { type: 'completed', id: 1, items: [], error: 'This folder no longer exists.' });
});

test('a link that leads out of the folder is not offered', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  const root = tree('links', ['in.js']);
  git(root, 'init', '-q');
  fs.symlinkSync(outer, path.join(root, 'away'));
  fs.symlinkSync('in.js', path.join(root, 'near'));
  git(root, 'add', '.');
  assert.deepEqual((await thread().ask(root, '')).items.map((one) => one.path).sort(), ['in.js', 'near']);
});

test('more letters use the list that is there, a new "@" after a while reads it again', async () => {
  const root = tree('again', ['one.js']);
  let time = 1000;
  const at = thread({ now: () => time });
  await at.ask(root, '');
  tree('again', ['two.js']);
  time += 60000;
  assert.deepEqual((await at.ask(root, 'two', true)).items, []);
  assert.equal((await at.ask(root, 'two')).items.length, 1);
});

test('it runs beside a search, and neither ends the other', async () => {
  const root = tree('beside', ['x.js']);
  const at = thread();
  await Promise.all([at.finder.find({ id: 7, root, words: 'x' }), at.ask(root, 'x')]);
  assert.equal(at.heard.find((m) => m.type === 'done').error, undefined);
  assert.equal(at.heard.find((m) => m.type === 'completed').items.length, 1);
  assert.equal(at.heard.filter((m) => m.type === 'names').length, 1, 'the page of the search hears only of the search');
});

test('no more rows than one can look through', async () => {
  const root = tree('many', Array.from({ length: 100 }, (_, i) => `f${i}.js`));
  assert.equal((await thread().ask(root, 'f')).items.length, MOST_ROWS);
});

// ── Main ────────────────────────────────────────────────────────────────────

class Page extends EventEmitter { heard = []; isDestroyed() { return false; } send(_channel, message) { this.heard.push(message); } }

function faked() {
  const workers = [];
  const timers = new Set();
  const service = createFindInFiles({
    log: { error() {} },
    createWorker: () => {
      const worker = Object.assign(new EventEmitter(), { told: [], ended: false, postMessage: (m) => worker.told.push(m), terminate: async () => { worker.ended = true; } });
      workers.push(worker);
      return worker;
    },
    setTimer: (run, ms) => { const timer = { run, ms }; timers.add(timer); return timer; }, clearTimer: (timer) => timers.delete(timer),
  });
  return { service, workers, timers, pass: () => { for (const timer of [...timers]) if (timers.delete(timer)) timer.run(); } };
}

test('main: the real thread answers', async () => {
  const service = createFindInFiles({});
  assert.deepEqual(await service.complete(new Page(), { root: tree('thread', ['a.txt']), words: 'a' }), { items: [{ path: 'a.txt', marks: [[0, 1]], folder: false }], error: undefined });
  service.shutdown();
  assert.match((await service.complete(new Page(), { root: outer, words: '' })).error, /No files/);
});

test('main: the thread rests when nobody waits, and is not ended while somebody does', async () => {
  const { service, workers, timers, pass } = faked();
  const page = new Page();
  const answer = service.complete(page, { root: outer, words: 'a' });
  service.find(page, { id: 1, root: outer, words: 'x' });
  workers[0].emit('message', { type: 'done', id: 1 });
  assert.deepEqual([...timers].map((timer) => timer.ms), [21500], 'only its own limit, no rest yet');
  workers[0].emit('message', { type: 'completed', id: workers[0].told[0].id, items: [] });
  assert.deepEqual(await answer, { items: [], error: undefined });
  pass();
  assert.equal(workers[0].ended, true);
});

test('main: a thread that is ended or fails, and a folder that is silent, leave nobody waiting', async () => {
  for (const [how, wanted] of [
    [({ workers }) => workers[0].emit('error', new Error('x')), { items: [], lost: true }],
    [({ page }) => page.emit('destroyed'), { items: [], lost: true }],
    [({ pass }) => pass(), { items: [], error: 'The folder does not answer.' }],
  ]) {
    const at = { ...faked(), page: new Page() };
    const answer = at.service.complete(at.page, { root: outer, words: '' });
    how(at);
    assert.deepEqual(await answer, wanted);
    assert.equal(at.timers.size, 0);
    assert.deepEqual(at.page.heard, []);
  }
});

test('main: a request that is none is refused', () => {
  for (const odd of [null, {}, { root: 'a', words: '' }, { root: outer }, { root: outer + '\0', words: '' }, { root: outer, words: 'a\nb' }, { root: outer, words: 'a'.repeat(1001) }]) assert.equal(cleanCompletion(odd), null);
  assert.deepEqual(cleanCompletion({ root: outer, words: '', more: 1, x: 2 }), { type: 'complete', root: outer, words: '', more: false });
});
