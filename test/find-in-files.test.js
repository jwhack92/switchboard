'use strict';
// "Find in the files of a folder" without the page: workers/find-in-files.js with
// real folders and the real git, and its thread as find-in-files.js runs it.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const { execFileSync } = require('child_process');

const { createFinder, LIMITS } = require('../workers/find-in-files');
const { createFindInFiles, cleanRequest } = require('../find-in-files');
const { initRepo } = require('../test-support/git-repo');

const outer = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-find-')));
test.after(() => fs.rmSync(outer, { recursive: true, force: true }));

function tree(name, files) {
  const root = path.join(outer, name);
  fs.mkdirSync(root, { recursive: true });
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  }
  return root;
}

const git = (root, ...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'core.autocrlf=false', ...args], { cwd: root, stdio: 'pipe' });

function repo(name, files, ...more) {
  const root = tree(name, files);
  initRepo(root);
  git(root, 'add', '-f', ...(more.length ? more : ['.']));
  return root;
}

/** One search to its end: { names, total, lines: ['path:line:text'], cut, done, messages }. */
async function find(root, words, { regex, limits, finder, id = 1, fresh, ...options } = {}) {
  const messages = [];
  const mine = finder || createFinder({ post: (message) => mine.heard.push(message), limits, ...options });
  mine.heard = messages;
  await mine.find({ id, root, words, regex, fresh });
  const files = messages.filter((m) => m.type === 'lines').flatMap((m) => m.files);
  const named = messages.filter((m) => m.type === 'names').at(-1);
  return {
    messages, finder: mine, files, done: messages.find((m) => m.type === 'done'),
    names: named?.names.map((one) => one.path), total: named?.total,
    lines: files.flatMap((file) => file.lines.map((line) => `${file.path}:${line.line}:${line.text}`)),
    cut: files.filter((file) => file.cut).map((file) => file.path),
  };
}

test('in a repository: tracked and untracked files, never ignored ones', async () => {
  const root = repo('plain', { 'src/a.js': 'one\n  the Needle\n', '.gitignore': '*.log\nout/\n', 'kept.log': 'needle, tracked\n' });
  tree('plain', { 'new.txt': 'needle, new\n', 'other.log': 'needle, ignored\n', 'out/x.js': 'needle\n' });
  const answer = await find(root, 'needle');
  assert.deepEqual(answer.lines, ['kept.log:1:needle, tracked', 'src/a.js:2:the Needle', 'new.txt:1:needle, new']);
  assert.deepEqual(answer.files[1].lines[0], { line: 2, column: 7, length: 6, text: 'the Needle', marks: [[4, 10]] });
  assert.deepEqual([answer.done.error, answer.done.limits], [undefined, []]);
  assert.deepEqual((await find(root, 'log')).names, ['kept.log'], 'nor are they named');
  assert.deepEqual((await find(root, 'Needle')).lines, ['src/a.js:2:the Needle'], 'a capital counts');
});

test('below the top of a repository only the folder itself is searched', async () => {
  const root = repo('sub', { 'app/a.txt': 'needle', 'b.txt': 'needle' });
  const answer = await find(path.join(root, 'app'), 'needle');
  assert.deepEqual(answer.lines, ['a.txt:1:needle']);
});

test('elsewhere, and in a folder the repository around it ignores, the files are walked', async () => {
  const files = { 'a/b.txt': 'x\nneedle\r\n', 'node_modules/m/i.js': 'needle', '.git/config': 'needle', 'pic.dat': 'needle\0', 'big.txt': 'needle '.repeat(400000) };
  const plain = await find(tree('walked', files), 'needle');
  assert.deepEqual(plain.lines, ['a/b.txt:2:needle']);
  assert.equal(plain.done.large, 1, 'and it says that a large one was left out');
  repo('around', { '.gitignore': 'work/\n' });
  assert.deepEqual((await find(tree('around/work', { 'w.txt': 'needle' }), 'needle')).lines, ['w.txt:1:needle']);
  assert.deepEqual((await find(tree('no-git', { 'w.txt': 'needle' }), 'needle', { git: null })).lines, ['w.txt:1:needle']);
});

test('what begins with "-" or looks like an option, a pathspec or a shell is a word', async () => {
  const words = ['-needle', '--no-index', '-e', ':(top)x', '$(touch owned)', '; touch owned', '"q" \'s\' `b`', '\\', '--'];
  const text = words.map((word) => `<${word}>`).join('\n') + '\n';
  for (const root of [repo('dash-git', { 'a.txt': text }), tree('dash-walk', { 'a.txt': text })]) {
    for (const word of words) {
      const { lines, done } = await find(root, word);
      assert.ok(lines.includes(`a.txt:${words.indexOf(word) + 1}:<${word}>`), `${word} in ${lines}`);
      assert.equal(done.error, undefined);
    }
    assert.deepEqual(fs.readdirSync(root).filter((name) => name !== '.git'), ['a.txt']);
  }
});

test('an expression finds the same in a repository and elsewhere, also before a CRLF', async () => {
  const files = { 'a.txt': 'item 12\r\nitem\n12 items\nÉtude\n' };
  for (const root of [repo('regex-git', files), tree('regex-walk', files)]) {
    assert.deepEqual((await find(root, '^item \\d+$', { regex: true })).lines, ['a.txt:1:item 12']);
    assert.deepEqual((await find(root, 'item(?!s)', { regex: true })).lines, ['a.txt:1:item 12', 'a.txt:2:item']);
    assert.deepEqual((await find(root, 'étude')).lines, ['a.txt:4:Étude'], 'and letters beyond ASCII have a lower case');
    assert.match((await find(root, '(', { regex: true })).done.error, /^Invalid regular expression/);
  }
});

test('links are not followed, inside or out', { skip: process.platform === 'win32' && 'links need rights there' }, async () => {
  tree('outside', { 'secret.txt': 'needle, secret' });
  for (const make of [repo, tree]) {
    const root = make(`links-${make.name}`, { 'a.txt': 'needle', 'dir/secret.txt': 'needle, inside' });
    fs.symlinkSync('../outside/secret.txt', path.join(root, 'secret-link.txt'));
    fs.symlinkSync('a.txt', path.join(root, 'own-link.txt'));
    assert.deepEqual((await find(root, 'needle')).lines, ['a.txt:1:needle', 'dir/secret.txt:1:needle, inside']);
    // git knows the file in it, and would read the one behind the link.
    fs.rmSync(path.join(root, 'dir'), { recursive: true });
    fs.symlinkSync('../outside', path.join(root, 'dir'));
    const answer = await find(root, 'needle');
    assert.deepEqual(answer.lines, ['a.txt:1:needle'], make.name);
    assert.ok(!(await find(root, 'secret')).names.length, 'nor is one named that leads out');
  }
});

test('names: a file that is deleted, a submodule and a repository inside are none', async () => {
  const root = repo('names', { 'src/panel.js': 'x', 'panel-old.js': 'x' });
  fs.rmSync(path.join(root, 'panel-old.js'));
  repo('names/panel-inner', { 'panel.txt': 'x' });
  tree('names', { 'panel-new.js': 'x' });
  const answer = await find(root, 'panel');
  assert.deepEqual(answer.names, ['src/panel.js', 'panel-new.js']);
  assert.equal(answer.total, 2);
});

test('every limit ends the search and is told', async () => {
  const many = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`f${String(i).padStart(2, '0')}.txt`, 'needle\n'.repeat(5)]));
  for (const root of [repo('limit-git', many), tree('limit-walk', many)]) {
    const lines = await find(root, 'needle', { limits: { lines: 12 } });
    assert.equal(lines.lines.length, 12);
    assert.deepEqual(lines.done.limits, ['lines']);
    const exact = await find(root, 'needle', { limits: { lines: 150 } });
    assert.deepEqual([exact.lines.length, exact.done.limits], [150, []], 'as many as there are is no limit');
    const each = await find(root, 'needle', { limits: { linesPerFile: 2 } });
    assert.deepEqual([each.lines.length, each.cut.length], [60, 30]);
    const names = await find(root, 'txt', { limits: { names: 4 } });
    assert.deepEqual([names.names.length, names.total], [4, 30]);
  }
  const files = await find(path.join(outer, 'limit-walk'), 'needle', { limits: { files: 3 } });
  assert.deepEqual([files.lines.length, files.done.limits], [15, ['files']]);
});

test('the time limit ends git and the reading, and what was found is there', { skip: process.platform === 'win32' && 'a shell script stands in for git' }, async () => {
  const root = tree('slow', { 'a.txt': 'x' });
  const slow = path.join(tree('slow-git', { git: '#!/bin/sh\ncase "$*" in *rev-parse*) echo true;; *check-ignore*) exit 1;; *ls-files*) ;; *) printf \'a.txt\\0001\\000needle\\n\'; exec sleep 60;; esac\n' }), 'git');
  fs.chmodSync(slow, 0o755);
  const from = Date.now();
  const answer = await find(root, 'needle', { limits: { ms: 700 }, git: { file: slow, vars: {} } });
  assert.ok(Date.now() - from < 5000);
  assert.deepEqual([answer.lines, answer.done.limits], [['a.txt:1:needle'], ['time']]);
  const started = answer.messages.filter((m) => m.type === 'child' && m.runs).at(-1).pid;
  for (let i = 0; i < 50; i += 1) {
    try { process.kill(started, 0); } catch { return; }
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.fail('git still runs');
});

test('new words end the search before, which says nothing more', async () => {
  const root = repo('again', Object.fromEntries(Array.from({ length: 200 }, (_, i) => [`d/${i}.txt`, 'needle\nthread\n'])));
  const first = find(root, 'needle');
  const { finder } = await find(root, 'x', { limits: {} });
  await first;
  const messages = finder.heard = [];
  const one = finder.find({ id: 1, root, words: 'needle' });
  const two = finder.find({ id: 2, root, words: 'thread' });
  await Promise.all([one, two]);
  const after = messages.slice(messages.findIndex((m) => m.type === 'begin' && m.id === 2)).filter((m) => m.id);
  assert.deepEqual([...new Set(after.map((m) => m.id))], [2]);
  assert.equal(after.at(-1).type, 'done');
});

test('the list of files is used again for a while, and read again when asked', async () => {
  let now = 1000000;
  const root = tree('age', { 'one.txt': 'x' });
  const first = await find(root, 'txt', { now: () => now });
  tree('age', { 'two.txt': 'x' });
  const { finder } = first;
  assert.deepEqual((await find(root, 'txt', { finder })).names, ['one.txt']);
  assert.deepEqual((await find(root, 'txt', { finder, fresh: true })).names, ['one.txt', 'two.txt']);
  tree('age', { 'three.txt': 'x' });
  now += LIMITS.listAge + 1;
  assert.equal((await find(root, 'txt', { finder })).names.length, 3);
});

// ── The thread ──────────────────────────────────────────────────────────────

class Page extends EventEmitter {
  constructor() { super(); this.heard = []; this.gone = false; }
  isDestroyed() { return this.gone; }
  send(channel, message) { this.heard.push(message); this.emit(channel, message); }
  done(id) {
    const has = this.heard.find((m) => m.type === 'done' && m.id === id);
    return has ? Promise.resolve(has) : new Promise((resolve) => this.on('find-in-files', (m) => { if (m.type === 'done' && m.id === id) resolve(m); }));
  }
}

test('main: a page gets the answer of its thread', async () => {
  const root = tree('thread', { 'a.txt': 'needle' });
  const service = createFindInFiles({});
  const page = new Page();
  service.find(page, { id: 1, root, words: 'needle' });
  const done = await page.done(1);
  assert.equal(done.error, undefined);
  assert.equal(page.heard.find((m) => m.type === 'lines').files[0].path, 'a.txt');
  assert.ok(page.heard.every((m) => ['names', 'lines', 'done'].includes(m.type)), 'and nothing of the inside');
  service.shutdown();
});

test('main: an expression that would take for ever is ended by the next words, and by the time limit', async () => {
  const root = tree('evil', { 'a.txt': 'a'.repeat(60) + '!\n', 'b.txt': 'needle' });
  let service = createFindInFiles({ limitMs: 60000 }); // far off, also on a busy computer
  const page = new Page();
  service.find(page, { id: 1, root, words: 'needle' });
  await page.done(1);
  service.find(page, { id: 2, root, words: '^(a+)+$', regex: true });
  await new Promise((resolve) => setTimeout(resolve, 100));
  const from = Date.now();
  service.find(page, { id: 3, root, words: 'needle' });
  assert.equal((await page.done(3)).error, undefined);
  assert.ok(Date.now() - from < 45000, 'before the time limit');
  assert.ok(!page.heard.some((m) => m.type === 'done' && m.id === 2));
  service.shutdown();

  service = createFindInFiles({ limitMs: 500 });
  service.find(page, { id: 4, root, words: '^(a+)+$', regex: true });
  assert.deepEqual((await page.done(4)).limits, ['time']);
  service.shutdown();
});

/** The service with threads that only remember what they were told, and timers that run when told. */
function faked() {
  const workers = [];
  const timers = new Set();
  const killed = [];
  const service = createFindInFiles({
    log: { error() {} }, kill: (pid) => killed.push(pid),
    createWorker: () => {
      const worker = Object.assign(new EventEmitter(), { told: [], ended: false, postMessage: (m) => worker.told.push(m), terminate: async () => { worker.ended = true; } });
      workers.push(worker);
      return worker;
    },
    setTimer: (run, ms) => { const timer = { run, ms }; timers.add(timer); return timer; },
    clearTimer: (timer) => timers.delete(timer),
  });
  const pass = (ms) => { for (const timer of [...timers]) if (timer.ms === ms) { timers.delete(timer); timer.run(); } };
  return { service, workers, timers, killed, pass };
}

test('main: a page that closes, or is loaded again, ends its thread and its git', () => {
  for (const end of ['destroyed', 'render-process-gone', 'did-navigate']) {
    const { service, workers, killed, timers } = faked();
    const page = new Page();
    service.find(page, { id: 1, root: outer, words: 'x' });
    workers[0].emit('message', { type: 'child', pid: 11, runs: true });
    workers[0].emit('message', { type: 'child', pid: 12, runs: true });
    workers[0].emit('message', { type: 'child', pid: 11, runs: false });
    page.emit(end);
    assert.deepEqual([workers[0].ended, killed, timers.size], [true, [12], 0], end);
  }
});

test('main: stop goes to the search it names, and the thread ends after a while', () => {
  const { service, workers, pass } = faked();
  const page = new Page();
  service.find(page, { id: 5, root: outer, words: 'x' });
  service.stop(page, 4);
  assert.equal(workers[0].told.length, 1, 'an older one is over already');
  service.stop(page, 5);
  assert.equal(workers[0].told.at(-1).type, 'stop');
  workers[0].emit('message', { type: 'stopped' });
  workers[0].emit('message', { type: 'done', id: 5 });
  assert.deepEqual(page.heard, []);
  pass(30000);
  assert.equal(workers[0].ended, true);
});

test('main: a thread that fails says so once, and the next search has a new one', () => {
  const { service, workers } = faked();
  const page = new Page();
  service.find(page, { id: 1, root: outer, words: 'x' });
  workers[0].emit('error', new Error('broken'));
  workers[0].emit('exit', 1);
  assert.deepEqual(page.heard.map((m) => [m.type, m.error]), [['done', 'The search stopped by itself, so more may match. Search again.']]);
  service.find(page, { id: 2, root: outer, words: 'x' });
  assert.equal(workers.length, 2);
  service.shutdown();
  service.find(page, { id: 3, root: outer, words: 'x' });
  assert.equal(workers.length, 2, 'and none during the quit');
});

test('main: a request that is none is refused', () => {
  assert.ok(cleanRequest({ id: 1, root: outer, words: '-x' }));
  for (const wrong of [null, {}, { id: 1, root: 'relative', words: 'x' }, { id: 1, root: outer, words: ' ' }, { id: 1, root: outer, words: 'a\nb' },
    { id: 1, root: outer, words: 'a\0' }, { id: 1, root: outer, words: 'x'.repeat(1001) }, { id: '1', root: outer, words: 'x' }, { id: 1, root: outer, words: ['x'] }]) {
    assert.equal(cleanRequest(wrong), null, JSON.stringify(wrong)?.slice(0, 80));
  }
});
