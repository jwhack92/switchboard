'use strict';
// scripts/update-at-start.js on real repositories in temporary folders: an origin, and a clone that stands for the
// folder of the app. Nothing reaches a server: an origin that hangs is one of this process.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');

// The config of the user and of the computer, with credential helpers and hooks, has no part in this. A helper
// writes into it what it finds out about an origin, so it gets a file of its own.
const NO_CONFIG = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-config-')), 'gitconfig');
fs.writeFileSync(NO_CONFIG, '');
process.on('exit', () => fs.rmSync(path.dirname(NO_CONFIG), { recursive: true, force: true }));
Object.assign(process.env, { GIT_CONFIG_GLOBAL: NO_CONFIG, GIT_CONFIG_NOSYSTEM: '1' });
const { gitIn, initRepo, commitAll, hashOf, configure } = require('../test-support/git-repo');
const { updateAtStart, userDataFolder, isRunning, takeTurn, packagesDiffer, changedNames, sayChanged } = require('../scripts/update-at-start');

const ROOT = path.join(__dirname, '..');
const WINDOWS = process.platform === 'win32';
const PACKAGE = { name: 'board', version: '1.0.0', dependencies: { a: '1' } };
const LOCK = { name: 'board', version: '1.0.0', lockfileVersion: 3, packages: { '': { version: '1.0.0', dependencies: { a: '1' } }, 'node_modules/a': { version: '1.0.0' } } };
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;
const read = (...parts) => fs.readFileSync(path.join(...parts), 'utf8');
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

function put(root, files) {
  for (const [name, text] of Object.entries(files)) {
    if (text === null) { fs.rmSync(path.join(root, name)); continue; }
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
}

/** An origin with a release branch, and a clone on a branch of another name that has all of it. h.run(): a start. */
function make(t, { files = {}, folder = 'board' } = {}) {
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-start-')));
  t.after(() => fs.rmSync(base, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 }));
  const origin = path.join(base, 'origin');
  const app = path.join(base, folder);
  const data = path.join(base, 'data');
  initRepo(origin);
  put(origin, { 'package.json': json(PACKAGE), 'package-lock.json': json(LOCK), 'main.js': 'one\n', 'public/x.js': 'x\n', 'public/y.js': 'y\n', '.gitignore': '*.log\n', ...files });
  commitAll(origin, 'first');
  gitIn(origin, 'checkout', '-q', '-b', 'integ/features');
  gitIn(base, 'clone', '-q', '--no-hardlinks', '-c', 'core.autocrlf=false', origin, app);
  configure(app, { 'user.name': 'Test', 'user.email': 'test@example.com' });
  gitIn(app, 'checkout', '-q', '--no-track', '-b', 'feat/mine');
  const h = { base, origin, app, data, said: [], first: hashOf(app) };
  h.release = (changed, message = 'next') => { put(origin, changed); return commitAll(origin, message); };
  h.run = (more = {}) => updateAtStart({ root: app, env: { ...process.env, SWITCHBOARD_DATA_DIR: data }, say: (line) => h.said.push(line), ...more });
  h.note = () => { try { return JSON.parse(read(data, 'update-note.json')); } catch { return null; } };
  h.status = () => gitIn(app, 'status', '--porcelain');
  return h;
}

/** Nothing here is another than before. */
function untouched(h, status = '') {
  assert.equal(hashOf(h.app), h.first);
  assert.equal(h.status(), status);
  assert.deepEqual(fs.readdirSync(path.join(h.app, '.git')).filter((name) => name.endsWith('.lock')), []);
}

test('a released version is installed, and the note says from where to where', async (t) => {
  const h = make(t);
  put(h.app, { 'mine.txt': 'not known to Git' });
  const next = h.release({ 'main.js': 'two\n', 'public/new/z.js': 'z\n', 'public/y.js': null });
  assert.equal((await h.run()).kind, 'updated');
  assert.equal(hashOf(h.app), next);
  assert.equal(gitIn(h.app, 'symbolic-ref', 'HEAD'), 'refs/heads/feat/mine');
  assert.deepEqual([read(h.app, 'main.js'), read(h.app, 'public/new/z.js'), fs.existsSync(path.join(h.app, 'public/y.js'))], ['two\n', 'z\n', false]);
  assert.equal(h.status(), '?? mine.txt');
  const { atMs, ...note } = h.note();
  assert.deepEqual(note, { from: h.first, to: next, detail: '', kind: 'updated' });
  assert.ok(Math.abs(Date.now() - atMs) < 60_000);
  assert.deepEqual(h.said, [`Switchboard was updated from ${h.first.slice(0, 7)} to ${next.slice(0, 7)}.`]);
  assert.deepEqual(fs.readdirSync(h.data), ['update-note.json'], 'nothing half written beside it');

  assert.equal((await h.run()).kind, 'newest');
  assert.equal(h.said.length, 1, 'silent when nothing is new');
  assert.equal(h.note().kind, 'updated', 'a note that was not read stays');
});

test('main follows main, and no other branch', async (t) => {
  const h = make(t);
  gitIn(h.app, 'checkout', '-q', '-B', 'main', 'origin/main');
  h.release({ 'main.js': 'two\n' });
  assert.equal((await h.run()).kind, 'newest');
  gitIn(h.origin, 'checkout', '-q', 'main');
  const next = h.release({ 'main.js': 'of main\n' });
  assert.equal((await h.run()).kind, 'updated');
  assert.equal(hashOf(h.app), next);
});

test('turned off, no branch, a worktree, no checkout: nothing is asked and nothing is said', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  put(h.data, { 'update-at-start.json': '\ufeff{ "on": false }' });
  assert.equal((await h.run()).kind, 'off');
  put(h.data, { 'update-at-start.json': '{ broken' }); // counts as on
  gitIn(h.app, 'checkout', '-q', '--detach');
  assert.equal((await h.run()).kind, 'no-branch');
  gitIn(h.app, 'worktree', 'add', '-q', '-b', 'other', path.join(h.base, 'tree'), 'HEAD');
  assert.equal((await h.run({ root: path.join(h.base, 'tree') })).kind, 'no-checkout');
  assert.equal((await h.run({ root: h.data })).kind, 'no-checkout');
  assert.equal(gitIn(h.app, 'rev-parse', 'origin/integ/features'), h.first, 'nothing was fetched');
  assert.deepEqual([h.said, h.note()], [[], null]);
  untouched(h);
  gitIn(h.app, 'checkout', '-q', 'feat/mine');
  assert.equal((await h.run()).kind, 'updated');
});

test('a .git that is broken is not taken for the repository above it', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  const inner = path.join(h.app, 'inner');
  put(inner, { 'package.json': json(PACKAGE), '.git/HEAD': 'broken' });
  assert.equal((await h.run({ root: inner })).kind, 'no-branch');
  assert.equal(hashOf(h.app), h.first);
});

test('a file that was changed here stops it, and is named', async (t) => {
  const h = make(t);
  const next = h.release({ 'main.js': 'two\n' });
  put(h.app, { 'public/x.js': 'mine\n' });
  assert.equal((await h.run()).kind, 'changed');
  assert.equal(h.note().detail, 'public/x.js was changed here');
  assert.equal(h.note().to, next);
  assert.match(h.said[0], /not installed: public\/x\.js was changed here\.$/);
  untouched(h, 'M public/x.js');
  assert.equal(read(h.app, 'public/x.js'), 'mine\n');

  gitIn(h.app, 'add', 'public/x.js'); // in the index alone it is somebody's work too
  put(h.app, { 'main.js': 'mine\n', 'public/y.js': 'mine\n', '.gitignore': 'mine\n' });
  assert.equal((await h.run()).detail, '.gitignore, main.js, public/x.js and 1 more file were changed here');
});

test('the names of changed files are read as Git writes them', () => {
  assert.deepEqual(changedNames('R  new name.js\0old.js\0 M b.js\0'), ['new name.js', 'b.js']);
  assert.deepEqual(changedNames(''), []);
  assert.equal(sayChanged(['a', 'b']), 'a and b were changed here');
  assert.equal(sayChanged(['a', 'b', 'c', 'd', 'e']), 'a, b, c and 2 more files were changed here');
});

test('a merge that is not finished, and a lock of another Git, stop it', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  put(h.app, { '.git/MERGE_HEAD': `${h.first}\n` });
  assert.equal((await h.run()).detail, 'a merge is not finished here');
  fs.rmSync(path.join(h.app, '.git/MERGE_HEAD'));
  put(h.app, { '.git/index.lock': '' });
  assert.match((await h.run()).detail, /^another Git command is working here/);
  assert.ok(fs.existsSync(path.join(h.app, '.git/index.lock')), 'it is not ours to take away');
  fs.rmSync(path.join(h.app, '.git/index.lock'));
  untouched(h);
});

test('commits of its own: a word where it was started, and none in the app', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  put(h.app, { 'public/x.js': 'mine\n' });
  h.first = commitAll(h.app, 'mine');
  assert.equal((await h.run()).kind, 'apart');
  assert.match(h.said[0], /commits of its own/);
  assert.equal(h.note(), null);
  untouched(h);
  gitIn(h.app, 'merge', '-q', '-m', 'both', 'origin/integ/features');
  assert.equal((await h.run()).kind, 'newest', 'it has the release, and more');
  assert.equal(h.said.length, 1);
});

test('a version that needs other packages is not installed by itself', async (t) => {
  const h = make(t);
  const next = h.release({ 'package.json': json({ ...PACKAGE, dependencies: { a: '2' } }), 'package-lock.json': json({ ...LOCK, packages: { 'node_modules/a': { version: '2.0.0' } } }) });
  assert.equal((await h.run()).kind, 'packages');
  assert.deepEqual([h.note().detail, h.note().to], ['origin/integ/features', next]);
  assert.match(h.said[0], /npm install/);
  untouched(h);
});

test('what counts as other packages', () => {
  const differ = (change, lock = LOCK) => packagesDiffer([json(PACKAGE), json({ ...PACKAGE, ...change }), json(LOCK), lock && json(lock)]);
  assert.equal(differ({}), false);
  assert.equal(differ({ version: '1.0.1', scripts: { start: 'other' } }, { ...LOCK, version: '1.0.1', packages: { ...LOCK.packages, '': { version: '1.0.1' } } }), false, 'only the number of the version');
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'overrides', 'allowScripts']) assert.equal(differ({ [field]: { b: '1' } }), true, field);
  assert.equal(differ({}, { ...LOCK, packages: { ...LOCK.packages, 'node_modules/a': { version: '1.0.1' } } }), true);
  assert.equal(differ({}, null), true);
  assert.equal(packagesDiffer(['{', json(PACKAGE), json(LOCK), json(LOCK)]), true, 'not to be read');
});

// ---- the app runs ----

/** Holds the mark of a running app as Chromium does, and answers how to let go. */
async function holdMark(dir) {
  fs.mkdirSync(dir, { recursive: true });
  if (!WINDOWS) {
    const mark = path.join(dir, 'SingletonLock');
    fs.symlinkSync(`${os.hostname()}-${process.pid}`, mark);
    return async () => fs.unlinkSync(mark);
  }
  // CREATE_ALWAYS, for writing, others may read, gone when it is closed: process_singleton_win.cc.
  const script = "$f = [System.IO.FileStream]::new($env:MARK, 'Create', 'Write', 'Read', 4096, 'DeleteOnClose'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Dispose()";
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, MARK: path.join(dir, 'lockfile') }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  await new Promise((resolve, reject) => { child.stdout.once('data', resolve); child.once('exit', () => reject(new Error('the lock was not held'))); });
  return () => new Promise((resolve) => { child.removeAllListeners('exit'); child.once('exit', resolve); child.stdin.end('\n'); });
}

test('nothing is changed under an app that runs', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  const letGo = await holdMark(path.join(h.data, 'electron'));
  try {
    assert.equal((await h.run()).kind, 'running');
    assert.equal(gitIn(h.app, 'rev-parse', 'origin/integ/features'), h.first, 'nor was anything fetched');
  } finally { await letGo(); }
  assert.deepEqual(h.said, []);
  untouched(h);
  assert.equal((await h.run()).kind, 'updated');
});

test('a mark that a crash left is none, and what cannot be told counts as running', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-mark-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  assert.equal(isRunning(path.join(dir, 'none'), process.platform), false, 'never started');
  assert.equal(isRunning(null, process.platform), true);
  if (WINDOWS) {
    fs.writeFileSync(path.join(dir, 'lockfile'), '');
    assert.equal(isRunning(dir, 'win32'), false);
    return;
  }
  const mark = path.join(dir, 'SingletonLock');
  for (const [to, answer] of [[`${os.hostname()}-2147483646`, false], ['another-computer-2147483646', true], ['what is this', true]]) {
    fs.symlinkSync(to, mark);
    assert.equal(isRunning(dir, process.platform), answer, to);
    fs.unlinkSync(mark);
  }
});

test('the folder of the running app is the one Electron takes', () => {
  const at = (platform, env) => userDataFolder({ root: ROOT, env, platform, home: path.join('/home', 'me') });
  const { name, productName } = require('../package.json');
  assert.deepEqual([name, productName], ['switchboard', undefined], 'Electron calls the folder by these');
  assert.equal(at('win32', { APPDATA: path.join('/roaming') }), path.join('/roaming', 'switchboard'));
  assert.equal(at('win32', {}), null);
  assert.equal(at('darwin', {}), path.join('/home', 'me', 'Library', 'Application Support', 'switchboard'));
  assert.equal(at('linux', {}), path.join('/home', 'me', '.config', 'switchboard'));
  assert.equal(at('linux', { XDG_CONFIG_HOME: path.join('/conf') }), path.join('/conf', 'switchboard'));
  assert.equal(at('linux', { SWITCHBOARD_DATA_DIR: 'own' }), path.resolve('own', 'electron'));
  assert.match(read(ROOT, 'main.js'), /setPath\('userData', path\.resolve\(process\.env\.SWITCHBOARD_DATA_DIR, 'electron'\)\)/);
});

test('of two starts at once one does it, and the other waits and leaves it alone', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  const kinds = (await Promise.all([h.run(), h.run()])).map(({ kind }) => kind).sort();
  assert.deepEqual(kinds, ['other-start', 'updated']);
  const lock = path.join(h.app, '.git', 'switchboard-update.lock');
  fs.writeFileSync(lock, '2147483646'); // of a start that was closed
  const letGo = await takeTurn(path.join(h.app, '.git'), 5_000);
  assert.equal(typeof letGo, 'function');
  assert.equal(read(lock), String(process.pid));
  letGo();
  assert.equal(fs.existsSync(lock), false);
});

// ---- the network ----

/** An origin that takes the call and never answers. */
async function silentOrigin(t) {
  const sockets = new Set();
  const server = net.createServer((socket) => { sockets.add(socket); socket.on('error', () => {}).on('close', () => sockets.delete(socket)); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => { for (const socket of sockets) socket.destroy(); server.close(); });
  return { url: `http://127.0.0.1:${server.address().port}/x.git`, calls: () => sockets.size };
}

test('an origin that hangs costs the time it may take, leaves no git behind, and what is known is installed', async (t) => {
  const h = make(t);
  const next = h.release({ 'main.js': 'two\n' });
  gitIn(h.app, 'fetch', '-q', 'origin'); // known here, and not installed yet
  const { url, calls } = await silentOrigin(t);
  gitIn(h.app, 'remote', 'set-url', 'origin', url);
  let most = 0;
  const looking = setInterval(() => { most = Math.max(most, calls()); }, 20);
  t.after(() => clearInterval(looking));
  const began = Date.now();
  const { kind } = await h.run({ ms: { fetch: 3_000 } });
  const took = Date.now() - began;
  assert.equal(most, 1, 'it was called');
  assert.equal(kind, 'updated');
  assert.equal(hashOf(h.app), next);
  assert.ok(took < 15_000, `${took} ms`);
  assert.match(h.said[0], /no answer in time/);
  // The program that git started for the network holds the line as long as it lives.
  for (let i = 0; i < 100 && calls(); i++) await sleep(100);
  assert.equal(calls(), 0);
});

test('without a network, and with an origin that wants a password, it is one line and a normal start', async (t) => {
  const h = make(t);
  gitIn(h.app, 'remote', 'set-url', 'origin', path.join(h.base, 'gone'));
  assert.equal((await h.run()).kind, 'newest');
  assert.equal(h.said.length, 1);
  assert.match(h.said[0], /^No look for a new version: fatal: .*gone/);

  const http = require('http');
  const server = http.createServer((_request, response) => { response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' }); response.end(); });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  t.after(() => server.close());
  gitIn(h.app, 'remote', 'set-url', 'origin', `http://127.0.0.1:${server.address().port}/x.git`);
  const began = Date.now();
  assert.equal((await h.run()).kind, 'newest');
  assert.ok(Date.now() - began < 7_000, 'nobody was asked');
  assert.match(h.said[1], /terminal prompts disabled$/);
  assert.equal(h.note(), null);
  gitIn(h.app, 'remote', 'remove', 'origin');
  assert.equal((await h.run()).kind, 'no-release');
  assert.equal(h.said.length, 2, 'who has no origin wants none');
});

// ---- a merge that breaks off ----

test('a file of the user with the name of a new one is not written over, also when Git ignores it', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n', 'public/new.js': 'new\n' });
  put(h.app, { 'public/new.js': 'mine\n' });
  assert.equal((await h.run()).kind, 'failed');
  assert.match(h.note().detail, /public\/new\.js/);
  assert.equal(read(h.app, 'public/new.js'), 'mine\n');
  untouched(h, '?? public/new.js');
  fs.rmSync(path.join(h.app, 'public/new.js'));

  gitIn(h.origin, 'rm', '-q', '.gitignore');
  h.release({ 'notes.log': 'new\n' });
  put(h.app, { 'notes.log': 'mine\n' });
  assert.equal((await h.run()).kind, 'failed');
  assert.equal(read(h.app, 'notes.log'), 'mine\n');
  untouched(h);
});

/** Makes the merge break off in the middle: Git has written some files by then and cannot write one. */
async function breakOff(h) {
  if (!WINDOWS) {
    const dir = path.join(h.app, 'zz');
    fs.chmodSync(dir, 0o555);
    return async () => fs.chmodSync(dir, 0o755);
  }
  const script = "$f = [System.IO.File]::Open($env:HELD, 'Open', 'Read', 'Read'); [Console]::Out.WriteLine('held'); [void][Console]::In.ReadLine(); $f.Dispose()";
  const child = spawn('powershell.exe', ['-NoProfile', '-Command', script], { env: { ...process.env, HELD: path.join(h.app, 'zz', 'held.js') }, stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  await new Promise((resolve) => { child.stdout.once('data', resolve); });
  return () => new Promise((resolve) => { child.once('exit', resolve); child.stdin.end('\n'); });
}

test('a merge that breaks off half way is put back, and nothing of the user is touched', { skip: !WINDOWS && process.getuid?.() === 0 && 'root may write everywhere' }, async (t) => {
  const h = make(t, { files: { 'zz/held.js': 'old\n', 'aa/goes.js': 'goes\n' } });
  const next = h.release({ 'main.js': 'two\n', 'aa/goes.js': null, 'made/deep/new.js': 'new\n', 'aa.js': 'new\n', 'zz/held.js': 'new\n' });
  put(h.app, { 'mine.txt': 'mine\n', 'public/run.log': 'ignored\n' });
  const letGo = await breakOff(h);
  let note;
  try { note = await h.run(); } finally { await letGo(); }
  assert.equal(note.kind, 'failed');
  assert.match(note.detail, /held\.js/);
  untouched(h, '?? mine.txt');
  assert.deepEqual([read(h.app, 'main.js'), read(h.app, 'aa/goes.js'), read(h.app, 'zz/held.js'), read(h.app, 'mine.txt'), read(h.app, 'public/run.log')],
    ['one\n', 'goes\n', 'old\n', 'mine\n', 'ignored\n']);
  assert.deepEqual(['made', 'aa.js'].filter((name) => fs.existsSync(path.join(h.app, name))), []);
  assert.match(h.said[0], /could not be installed.* Git says: (?:error|fatal): /);
  assert.equal((await h.run()).kind, 'updated', 'and the next start does it');
  assert.equal(hashOf(h.app), next);
});

test('a merge that takes too long is ended and put back', async (t) => {
  const h = make(t, { files: { '.gitattributes': 'slow.txt filter=slow\n' } });
  h.release({ 'main.js': 'two\n', 'slow.txt': 'slow\n' });
  configure(h.app, { 'filter.slow.clean': 'cat', 'filter.slow.smudge': 'sleep 120; cat', 'filter.slow.required': 'true' });
  const began = Date.now();
  assert.equal((await h.run({ ms: { merge: 1_500 } })).kind, 'failed');
  assert.ok(Date.now() - began < 60_000, 'the 120 seconds were not waited for');
  assert.match(h.note().detail, /took too long/);
  untouched(h);
  assert.equal(read(h.app, 'main.js'), 'one\n');
});

test('files that cannot be put back are said, and the start goes on', async (t) => {
  const h = make(t, { files: { '.gitattributes': 'a.txt filter=broken\n', 'a.txt': 'old\n' } });
  const next = h.release({ 'main.js': 'two\n', 'a.txt': 'new\n' });
  configure(h.app, { 'filter.broken.clean': 'cat', 'filter.broken.smudge': 'false', 'filter.broken.required': 'true' }); // neither the new text nor the old one can be written
  assert.equal((await h.run()).kind, 'half');
  assert.deepEqual([h.note().kind, h.note().from, h.note().to, hashOf(h.app)], ['half', h.first, next, h.first]);
  assert.match(h.said[0], /only in part/);
  assert.equal(read(h.app, 'main.js'), 'one\n', 'the others are as they were');
});

// ---- as npm starts it ----

test('a note that cannot be written, and a data folder that is not there, stop nothing', async (t) => {
  const h = make(t);
  h.release({ 'main.js': 'two\n' });
  put(h.data, { 'update-note.json/in-the-way': '' }); // a folder in the place of the file
  assert.equal((await h.run()).kind, 'updated');
  assert.equal(read(h.app, 'main.js'), 'two\n');
});

/** The script and all it loads, as files of the app. */
function ownFiles() {
  const out = execFileSync(process.execPath, ['-e', "require('./scripts/update-at-start'); console.log(JSON.stringify(Object.keys(require.cache)))"], { cwd: ROOT, encoding: 'utf8' });
  const names = JSON.parse(out).map((file) => path.relative(ROOT, file).split(path.sep).join('/'));
  assert.deepEqual(names.filter((name) => name.includes('node_modules')), [], 'Node alone is enough');
  return Object.fromEntries(names.map((name) => [name, read(ROOT, name)]));
}

test('the script replaces itself, in a folder with blanks and accents, and ends with 0 whatever happens', async (t) => {
  const files = ownFiles();
  const h = make(t, { files, folder: 'Mein Brett é (2)' });
  const start = (...args) => spawnSync(process.execPath, [...args, path.join(h.app, 'scripts/update-at-start.js')], { cwd: h.app, encoding: 'utf8', env: { ...process.env, SWITCHBOARD_DATA_DIR: h.data }, windowsHide: true });
  const next = h.release({ 'scripts/update-at-start.js': 'throw new Error("the new one");\n', 'git-child.js': null, 'git-program.js': null, 'write-whole.js': null, 'schöner Name.js': 'x\n' });
  const first = start();
  assert.deepEqual([first.status, first.stderr], [0, '']);
  assert.match(first.stdout, /^Switchboard was updated from [0-9a-f]{7} to [0-9a-f]{7}\.\n$/);
  assert.equal(hashOf(h.app), next);
  assert.equal(h.note().kind, 'updated');
  // A version whose files are broken: the app has to start all the same, and says itself what is wrong with it.
  put(h.app, { 'scripts/update-at-start.js': files['scripts/update-at-start.js'], 'git-child.js': 'not a script (' });
  assert.equal(start().status, 0);
});

test('npm start runs it first, and the installed app has no part of it', () => {
  const { scripts, build } = require('../package.json');
  assert.match(scripts.start, /^node scripts\/update-at-start\.js && /);
  assert.deepEqual(build.files.filter((one) => /^(?:scripts|\*\*)/.test(one)), []);
  const users = fs.readdirSync(ROOT).filter((name) => name.endsWith('.js') && /require\([^)]*update-at-start/.test(read(ROOT, name)));
  assert.deepEqual(users, []);
});
