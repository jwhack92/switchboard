'use strict';
// What the app says and does when a limit ran out only because the computer is slow: nothing that is
// not so, nothing twice, and nothing thrown away. No test here waits for a slow computer: git, the
// files and the clock are stand-ins.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { EventEmitter } = require('node:events');
const { needsGit, git, tmpDir } = (() => {
  const { execFileSync, spawnSync } = require('node:child_process');
  return {
    needsGit: { skip: spawnSync('git', ['--version']).status !== 0 && 'no git here' },
    git: (cwd, ...args) => execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', '-c', 'commit.gpgSign=false', ...args], { cwd, stdio: 'pipe' }).toString(),
    tmpDir: (t) => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'busy-'))); t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 })); return dir; },
  };
})();

// Before git.js is loaded: every git goes through here, and `late(args)` says which one has no answer in time.
const starter = require('../git-off-main');
const { runGit } = starter;
let late = () => false;
starter.runGit = (file, args, options, done, ...rest) => {
  const why = late(args); // true, or the error that starting it gives
  if (!why) return runGit(file, args, options, done, ...rest);
  setImmediate(done, why === true ? Object.assign(new Error(''), { code: null, killed: true }) : why, '', '');
  return () => {};
};
const gitJs = require('../git');
const isVerb = (...verbs) => (args) => args.some((arg) => verbs.includes(arg));

function repository(t) {
  const dir = tmpDir(t);
  git(dir, 'init', '-q', '-b', 'main');
  fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n');
  git(dir, 'add', '.');
  git(dir, 'commit', '-q', '-m', 'First');
  t.after(() => { late = () => false; });
  return dir;
}

test('a git log without an answer in time is not "no commits yet"', needsGit, async (t) => {
  const dir = repository(t);
  assert.equal((await gitJs.snapshot(dir)).commitsUnknown, undefined);
  late = isVerb('log');
  const state = await gitJs.snapshot(dir);
  assert.deepEqual([state.git, state.commits, state.commitsUnknown], [true, [], true]);
  const empty = tmpDir(t);
  git(empty, 'init', '-q');
  late = () => false;
  assert.equal((await gitJs.snapshot(empty)).commitsUnknown, undefined, 'there is none, and git says so');
});

test('whether a folder is a repository, and a branch is there, is not answered by a git that was ended', needsGit, async (t) => {
  const dir = repository(t);
  late = isVerb('rev-parse');
  await assert.rejects(gitJs.isGitRepo(dir), { timedOut: true });
  await assert.rejects(gitJs.branchExists(dir, 'main'), { timedOut: true });
  late = () => false;
  assert.deepEqual([await gitJs.isGitRepo(dir), await gitJs.branchExists(dir, 'main'), await gitJs.branchExists(dir, 'none'), await gitJs.isGitRepo(os.tmpdir())], [true, true, false, false]);
});

test('History: a git that is late loses no branch, stash or new file without a word', needsGit, async (t) => {
  const dir = repository(t);
  fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n');
  git(dir, 'stash', '-q');
  fs.writeFileSync(path.join(dir, 'new.txt'), 'new\n');
  let clock = 0;
  const { createGitGraphService } = require('../git-graph-service');
  const service = createGitGraphService({ now: () => clock });
  late = (args) => args.includes('refs/heads/main^{commit}');
  await assert.rejects(service.log(dir, { ref: 'refs/heads/main' }), /timed out/, 'not "that branch is gone"');
  late = (args) => args.includes('refs/stash');
  const list = await service.log(dir, {});
  // for-each-ref names refs/stash as well: then the names are what is missing.
  assert.ok(list.stashesUnknown || list.refsUnknown);
  late = isVerb('status');
  const open = await service.compare(dir, git(dir, 'rev-parse', 'HEAD').trim(), null);
  assert.deepEqual([open.files, open.newUnknown], [[], true]);
  // Sorted by date again after a while: only the computer was slow, not the repository large.
  const orders = [];
  late = (args) => { if (args.includes('log') && !args.includes('-g')) orders.push(args.includes('--date-order')); return args.includes('--date-order') && clock === 0; };
  await service.log(dir, {});
  await service.log(dir, {});
  clock = 11 * 60_000;
  await service.log(dir, {});
  assert.deepEqual(orders, [true, false, false, true]);
});

test('the Git tab: an answer counts though newer questions are open, and one from before a commit does not', async () => {
  const page = gitPage();
  const { ctx, body, asked } = page;
  const state = ctx.gitTabState('p1');
  const repo = (head, more) => ({ path: '/r', git: true, head, oid: head, branch: 'main', ahead: 0, behind: 0, stats: {}, commits: [{ hash: head, subject: `Commit ${head}` }], changes: [], ...more });
  for (let i = 0; i < 3; i++) ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked[0]({ ok: true, repositories: [repo('1')] });
  assert.deepEqual([state.repositories[0].head, state.reading], ['1', true], 'every change of a session asks: else nothing would ever show');
  await asked[2]({ ok: true, repositories: [repo('3')] });
  await asked[1]({ ok: true, repositories: [repo('2')] });
  assert.deepEqual([state.repositories[0].head, state.reading], ['3', false], 'an older one that comes later is not taken');

  ctx.renderProjectGitTab({ id: 'p1' }, body);
  ctx.showGitChanges({ id: 'p1' }, '/r', [], { ...repo('4') });
  await asked[3]({ ok: true, repositories: [repo('3')] });
  assert.notEqual(state.shownRequest, 4, 'it was asked before the commit');

  // No answer in time: what is known stays, and it says of when it is.
  const told = [];
  ctx.ChangesPage = { told: (id, changes, _branch, readMs) => told.push(readMs) };
  const since = Date.now();
  const last = asked.length - 1;
  await asked[last]({ ok: true, repositories: [repo('5')] });
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked.at(-1)({ ok: true, repositories: [{ path: '/r', git: false, slow: true, error: 'git status timed out after 20000ms' }] });
  assert.deepEqual([state.repositories[0].head, state.repositories[0].git], ['5', true]);
  assert.equal(told.length, 1, 'an old list is not told as a new one');
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  const asks = Date.now();
  while (Date.now() <= asks);
  await asked.at(-1)({ ok: true, repositories: [repo('5')] });
  assert.ok(told[1] >= since && told[1] <= asks, 'told with the time the read began');
  assert.match(body.innerHTML + page.overview().innerHTML, /Git is slow now, so this is as it was at/);
  // A fault that git names is news.
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked.at(-1)({ ok: true, repositories: [{ path: '/r', git: false, error: 'fatal: index file corrupt' }] });
  assert.equal(state.repositories[0].git, false);
});

test('what stands beside the branch comes late: the files do not wait for it for ever, and a line is kept free for it', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { ctx, body, asked } = gitPage();
  Object.assign(ctx, { setTimeout, BranchBehind: { ready: () => new Promise(() => {}), isKnown: () => false, place() {} }, PullMake: { ready: async () => {}, isKnown: () => true, place() {} } });
  const answer = { ok: true, repositories: [{ path: '/r', git: true, branch: 'main', commits: [], ahead: 0, behind: 0, stats: {}, changes: [] }] };
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked[0](answer);
  assert.match(body.innerHTML, /Reading repository/);
  t.mock.timers.tick(1200);
  for (let i = 0; i < 4; i++) await new Promise(setImmediate);
  assert.match(body.innerHTML, /git-tab-head late/);
  ctx.BranchBehind.isKnown = () => true;
  ctx.paintGitPage({ id: 'p1' }, { repositories: answer.repositories }, Object.assign(body, { found: { '#git-clean': null } }));
  assert.match(body.innerHTML, /git-tab-head"/, 'known: no room is kept');
});

test('the Git tab keeps the last commit it knows, and says "not known" where it knows none', () => {
  const { ctx } = gitPage();
  const base = { path: '/r', git: true, branch: 'main', ahead: 0, behind: 0, stats: {}, changes: [] };
  const old = { ...base, oid: 'a', commits: [{ hash: 'a', subject: 'First' }] };
  const kept = (repo, known) => ctx.gitKeepKnown([repo], known, 5)[0];
  assert.equal(kept({ ...base, oid: 'a', commits: [], commitsUnknown: true }, [old]).commits[0].subject, 'First');
  const other = kept({ ...base, oid: 'b', commits: [], commitsUnknown: true }, [old]);
  assert.match(ctx.gitOverviewHtml(other), /The last commit is not known: Git took too long/);
  assert.match(ctx.gitOverviewHtml({ ...base, oid: '', commits: [] }), /No commits yet/);
});

/** project-git-view.js with a main whose answers come when the test says so: asked[i](answer). */
function gitPage() {
  const asked = [];
  class El {
    constructor() { Object.assign(this, { innerHTML: '', textContent: '', dataset: {}, children: [], isConnected: true, classList: { toggle() {} } }); }
    setAttribute() {}
    addEventListener() {}
    append(...els) { this.children.push(...els); }
    replaceChildren(...els) { this.children = els; }
    querySelector(selector) { return selector === '#git-late-again' || selector === '#git-changes' ? null : (this.found ||= {})[selector] ||= new El(); }
    querySelectorAll() { return []; }
  }
  const body = new El();
  const settle = async () => { for (let i = 0; i < 4; i++) await new Promise(setImmediate); };
  const ctx = {
    document: { createElement: () => new El(), getElementById: () => body }, rememberFocus: () => () => {}, escapeHtml: String, formatDate: String, pathBasename: String,
    PICONS: { branch: () => '' }, gitMarksSet: 0, attachGitFile() {}, mountGitChanges() {}, gitCommit: { place() {} }, selectedProject: () => ({ id: 'p1' }), projectTab: () => 'git',
    api: { getProjectGitInfo: () => new Promise((resolve) => { asked.push(async (answer) => { resolve(answer); await settle(); }); }) },
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  for (const name of ['plain-words.js', 'project-git-view.js']) vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'public', name), 'utf8'), ctx);
  // The repository is clean: its overview is written into the page that is there.
  return { ctx, body, asked, overview: () => body.querySelector('#git-overview') };
}

test('a file of the app that a scanner holds for seconds is replaced all the same', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { tryWhileHeld } = require('../write-whole');
  const held = (code) => Object.assign(new Error(code), { code });
  let waited = 0;
  const done = tryWhileHeld(async () => { if (waited < 5000) throw held('EBUSY'); return 'renamed'; });
  for (let i = 0; i < 100; i++) { await new Promise(setImmediate); t.mock.timers.tick(100); waited += 100; }
  assert.equal(await done, 'renamed');
  let tries = 0;
  const never = assert.rejects(tryWhileHeld(async () => { tries++; throw held('EPERM'); }), { code: 'EPERM' });
  for (let i = 0; i < 200; i++) { await new Promise(setImmediate); t.mock.timers.tick(100); }
  await never;
  assert.ok(tries < 12, 'it does not go on for ever');
  await assert.rejects(tryWhileHeld(async () => { throw held('ENOSPC'); }), { code: 'ENOSPC' });
});

test('the list of started programs is not emptied when it is held for a moment', (t) => {
  const store = require('../driver-store');
  const dir = tmpDir(t);
  store.init({ dir, log: { error() {} } });
  const file = path.join(dir, 'children.json');
  store.changeList(file, (list) => [...list, { pid: 1 }]);
  const { readFileSync } = fs;
  let refusals = 2;
  t.mock.method(fs, 'readFileSync', (name, ...rest) => {
    if (name === file && refusals-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
    return readFileSync(name, ...rest);
  });
  store.changeList(file, (list) => [...list, { pid: 2 }]);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map(({ pid }) => pid), [1, 2]);
  refusals = 99;
  assert.throws(() => store.changeList(file, (list) => [...list, { pid: 3 }]), { code: 'EBUSY' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')).map(({ pid }) => pid), [1, 2], 'not written back without them');
});

test('a drive is not called unreachable while the program that looks at it has not begun', async () => {
  const { createFolderAccess, WAIT_MS } = require('../folder-access');
  const { createDriveLook } = require('../drive-look');
  let child;
  const driveLook = createDriveLook({ start: () => { child = Object.assign(new EventEmitter(), { send() {}, kill() {}, unref() {} }); return child; } });
  let skipped = 0;
  const access = createFolderAccess({ platform: 'win32', home: 'C:\\Users\\someone', driveLook, now: () => performance.now() + skipped });
  const answer = access.answers('D:\\work');
  skipped += 2 * WAIT_MS; // the start alone took that long
  await new Promise(setImmediate);
  child.emit('message', { runs: true });
  child.emit('message', { root: 'd:\\', real: 'D:\\', code: null });
  assert.equal(await answer, true);

  const slow = createFolderAccess({ platform: 'win32', home: 'C:\\Users\\someone', behind: () => new Promise(() => {}) });
  assert.equal(await slow.answers('E:\\work', 5), false);
  assert.match(slow.whyNot('E:\\work'), /^Drive E: has not answered yet/);
  assert.equal(await slow.answers('\\\\nas\\share', 5), false);
  assert.match(slow.whyNot('\\\\nas\\share'), /cannot be reached/);
});

test('the process list did not come: the sessions elsewhere are looked at again', async (t) => {
  const { createSessionElsewhere } = require('../session-elsewhere');
  const NOW = 1_800_000_000_000;
  const timers = [];
  let broken = true;
  const elsewhere = createSessionElsewhere({
    dir: tmpDir(t), outsiders: () => [[10, { pid: 10, sessionId: 'a', startedAt: NOW, kind: 'interactive' }]], runsHere: () => false, askAgents: async () => '[]', onChange() {},
    log: { info() {}, warn() {}, error() {} }, kill() {}, setTimeout: (fn, ms) => { timers.push({ fn, ms }); return {}; },
    createSampler: () => ({ sample: async () => { if (broken) throw new Error('late'); return { slackMs: 0, rows: [{ pid: 10, startMs: NOW - 5 }] }; }, stop() {} }),
  });
  const run = async (least) => { for (const one of timers.splice(0)) if (one.ms >= least && one.ms !== 6000) one.fn(); await new Promise((done) => setTimeout(done, 5)); };
  elsewhere.changed();
  await run(0);
  assert.deepEqual(elsewhere.snapshot(), {});
  broken = false;
  await run(15000);
  await run(0);
  assert.deepEqual(Object.keys(elsewhere.snapshot()), ['a']);
});

test('one that runs into the end of its time is not written off as "changed": the thread is let write to its end', async () => {
  const { createReplaceInFiles } = require('../replace-in-files');
  const worker = Object.assign(new EventEmitter(), { postMessage() {}, ended: 0, terminate() { this.ended++; } });
  const timers = [];
  const app = createReplaceInFiles({ windows: () => [], createWorker: () => worker, setTimer: (fn, ms) => { const one = { fn, ms }; timers.push(one); return one; }, clearTimer: (one) => { if (timers.includes(one)) timers.splice(timers.indexOf(one), 1); } });
  const sender = Object.assign(new EventEmitter(), { isDestroyed: () => false });
  const answer = app.replace(sender, { id: 1, root: os.tmpdir(), words: 'old', by: 'new', files: [{ path: 'a.txt', sum: 's' }, { path: 'b.txt', sum: 's' }] });
  await new Promise(setImmediate);
  worker.emit('message', { type: 'writing', path: 'a.txt' });
  app.stop(sender, 1);
  assert.deepEqual(timers.map(({ ms }) => ms), [60000], 'neither the 25 s of an expression nor the 1.5 s after Stop');
  worker.emit('message', { type: 'file', path: 'a.txt', state: 'done', undo: { before: 'x', after: 'y', edits: [] } });
  worker.emit('message', { type: 'done', stopped: true });
  const { files, stopped, undo } = await answer;
  assert.deepEqual([files.map(({ state }) => state), stopped, typeof undo], [['done'], true, 'number'], 'it is told, and can be taken back');
});

test('a search that is late says that it goes on, and looks for no other words', async () => {
  const { createConversationSearch } = require('../conversation-search');
  const { searchStatusText } = require('../public/search-view');
  const asked = [];
  const search = createConversationSearch({
    sessions: () => [{ sessionId: 's1', folder: 'f', created: 1, modified: 1, projectPath: '/p', listed: true }], titles: () => [{ id: 's1', title: 'Harbor' }],
    searchStart: async () => [], labels: () => new Map(),
    index: { query: async (request) => { asked.push(request); return null; }, state: () => ({ ready: true, behind: false, failed: false, late: true, done: 1, files: 1 }) },
  });
  const { ids, coverage, late: isLate } = await search.search('lantern harbour', false, { window: 1 });
  assert.deepEqual([ids, coverage, isLate, asked.length], [[], 'reading', true, 1]);
  const text = searchStatusText({ found: 0, noun: 'session', coverage, late: isLate });
  assert.equal(text, 'Nothing found yet. Still searching the conversations: the computer is busy.');
});

test('the stop for a program that did not end at the start is lifted once that has ended, and no other stop is', () => {
  const { liftWhenGone, REASON } = require('../halt-lift');
  const run = (reason, endsAfter) => {
    let halt = reason, looks = 0, lifted = 0;
    const timers = [];
    liftWhenGone({
      survivors: [{ pid: 7 }], isPidAlive: () => ++looks <= endsAfter, onLifted: () => { lifted++; }, log: { info() {} }, setTimer: (fn) => { timers.push(fn); return 1; },
      store: { isHalted: () => ({ halted: !!halt, reason: halt }), clearHalt: () => { halt = null; } },
    });
    while (timers.length) timers.shift()();
    return [halt, lifted, looks];
  };
  assert.deepEqual(run(REASON, 3), [null, 1, 4]);
  assert.deepEqual(run('stopped from the status bar', 0), ['stopped from the status bar', 0, 1]);
  assert.deepEqual(run(REASON, Infinity).slice(0, 2), [REASON, 0]);
});

test('a folder that git is slow about is asked again by the New project dialog, not taken for a plain one', async () => {
  const text = fs.readFileSync(path.join(__dirname, '..', 'public', 'projects-view.js'), 'utf8');
  const from = text.indexOf('async function folderGitWhenKnown');
  const answers = [{ git: false, unknown: true }, { git: false, unknown: true }, { git: true, branch: 'main' }];
  const ctx = { window: { api: { getFolderGitStatus: async () => answers.shift() || { git: false, unknown: true } } } };
  vm.runInNewContext(text.slice(from, text.indexOf('\n}\n', from) + 2), ctx);
  assert.equal((await ctx.folderGitWhenKnown('/r', () => true)).branch, 'main');
  assert.equal(await ctx.folderGitWhenKnown('/r', () => true), null, 'still not known, and said so');
});

test('the global stop of the user is not lifted with the one of a start', (t) => {
  const store = require('../driver-store');
  const { REASON } = require('../halt-lift');
  store.init({ dir: tmpDir(t), log: { error() {} } });
  store.halt(REASON);
  store.halt('stopped from the status bar');
  assert.equal(store.isHalted().reason, 'stopped from the status bar');
  store.halt(REASON);
  assert.equal(store.isHalted().reason, 'stopped from the status bar', 'the first one stays otherwise');
});

test('two that ask for the state of a folder while git is at work both get one from after their question', async () => {
  const from = fs.readFileSync(path.join(__dirname, '..', 'projects.js'), 'utf8');
  const at = from.indexOf('const gitStatusAsked');
  const ctx = { gitStatusCache: new Map(), GIT_STATUS_TTL_MS: 30000, Date, Map, Promise, asked: [] };
  ctx.readFolderGit = (folder) => new Promise((resolve) => { ctx.asked.push((status) => { ctx.gitStatusCache.set(folder, { at: Date.now(), status }); resolve(status); }); });
  vm.runInNewContext(`${from.slice(at, from.indexOf('async function readFolderGit', at))}\nask = folderGitInfo;`, ctx);
  const first = ctx.ask('/r', { force: true });
  const two = [ctx.ask('/r', { force: true }), ctx.ask('/r', { force: true })];
  ctx.asked[0]('old');
  assert.equal(await first, 'old');
  await new Promise(setImmediate);
  assert.equal(ctx.asked.length, 2, 'one look for both');
  ctx.asked[1]('new');
  assert.deepEqual(await Promise.all(two), ['new', 'new']);
});

test('an attempt whose new files git could not list says so', needsGit, async (t) => {
  const dir = repository(t);
  fs.writeFileSync(path.join(dir, 'new.txt'), 'new\n');
  const { createSessionAttempts } = require('../session-attempts');
  const base = git(dir, 'rev-parse', 'HEAD').trim();
  const attempts = createSessionAttempts({
    load: () => ({ v: 1, tasks: [{ id: 't1', name: 'T', folder: dir, at: 1, attempts: [{ n: 1, tree: dir, folder: dir, branch: 'main', base, model: '', effort: '' }] }] }),
    save() {}, changed() {}, worktrees: { details: async () => null }, git: gitJs, history: require('../git-graph-service').createGitGraphService(),
    sessionsIn: () => [], readSession: async () => null, tokensOf: async () => null, log: { info() {}, warn() {} }, newId: () => 'x',
  });
  assert.deepEqual([(await attempts.look('t1', 1)).fileCount, (await attempts.look('t1', 1)).newUnknown], [1, undefined]);
  late = isVerb('status');
  assert.deepEqual([(await attempts.look('t1', 1)).fileCount, (await attempts.look('t1', 1)).newUnknown], [0, true]);
});

test('a whole worktree is not taken back at a start because git could not be started', needsGit, async (t) => {
  const dir = repository(t);
  const { createGitWorktrees } = require('../git-worktrees');
  const trees = createGitWorktrees({ git: gitJs, log: { info() {}, warn() {} } });
  const { path: place } = await trees.add(dir, { name: 'mine', from: 'refs/heads/main', target: path.join(tmpDir(t), 'mine') });
  git(dir, 'worktree', 'lock', '--reason', 'initializing', place);
  const start = git(dir, 'rev-parse', 'HEAD').trim();
  const made = { main: dir, place, key: require('../git-worktrees').folderKey(place), name: 'mine', start, folders: [] };
  late = (args) => args.includes('--absolute-git-dir') && Object.assign(new Error('spawn EAGAIN'), { code: 'EAGAIN' });
  await assert.rejects(trees.finishAdd(made), { code: 'EAGAIN' });
  late = () => false;
  assert.ok(fs.existsSync(path.join(place, 'a.txt')));
  await trees.finishAdd(made);
  assert.ok(fs.existsSync(path.join(place, 'a.txt')), 'the next start finds it whole');
});

test('the Git tab: a fault of the whole answer is said, though a list is known', async () => {
  const { ctx, body, asked } = gitPage();
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked[0]({ ok: true, repositories: [{ path: '/r', git: true, head: '1', oid: '1', branch: 'main', stats: {}, commits: [], changes: [] }] });
  ctx.renderProjectGitTab({ id: 'p1' }, body);
  await asked[1]({ ok: false, error: 'This project is not there any more' });
  const texts = (el) => [el.textContent, ...(el.children || []).flatMap(texts)];
  assert.match(texts(body).join('|'), /The changes could not be read/);
});

test('how far a branch is behind: what was said of another branch goes at once, also when no answer comes', async () => {
  class El {
    constructor(_tag, _className, text = '') { Object.assign(this, { textContent: text, dataset: {}, classList: { toggle() {}, contains: () => false }, hidden: false }); }
    setAttribute() {}
    append() {}
    after(next) { this.nextElementSibling = next; }
  }
  const answers = [];
  const ctx = { makeEl: (...args) => new El(...args), document: { activeElement: null }, formatDate: String, PICONS: {}, module: { exports: {} } };
  ctx.window = { api: { gitLand: () => new Promise((resolve) => { answers.push(async (answer) => { resolve(answer); await new Promise(setImmediate); }); }) } };
  ctx.globalThis = ctx.window;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'branch-behind.js'), 'utf8'), ctx);
  const { place } = ctx.window.BranchBehind || ctx.BranchBehind || ctx.module.exports;
  const overview = new El();
  const body = { querySelector: () => overview };
  const draw = (branch) => place(body, { id: 'p1' }, { selectedRepo: '/r', repositories: [{ path: '/r', git: true, branch, commits: [{ hash: branch }] }] });
  const main = { name: 'main', branch: 'main', remote: false };
  draw('one');
  await answers[0]({ ok: true, branch: 'one', main, counts: { one: 3 } });
  const line = overview.nextElementSibling;
  assert.equal(line.hidden, false);
  draw('two');
  assert.equal(line.hidden, true, 'it was of the branch "one"');
  await answers[1]({ ok: true, branch: 'one', main, counts: { one: 3 } });
  assert.equal(line.hidden, true, 'an answer from before the change');
  draw('three');
  await answers[2]({ ok: false, error: 'timed out' });
  assert.equal(line.hidden, true);
  draw('one');
  await answers[3]({ ok: true, branch: 'one', main, counts: { one: 4 } });
  assert.equal(line.hidden, false);
});

test('a stop of the last start stays when the list of programs could not be read: nobody has looked whether they have ended', (t) => {
  const store = require('../driver-store');
  const { haltForThoseLeft, REASON } = require('../halt-lift');
  store.init({ dir: tmpDir(t), log: { error() {} } });
  store.halt(REASON);
  const timers = [];
  // What reap() of driver-custody.js answers then.
  haltForThoseLeft({ results: [], survivors: [], kept: [], degraded: false, error: 'EBUSY: resource busy or locked' }, {
    store, isPidAlive: () => true, log: { info() {} }, setTimer: (fn) => { timers.push(fn); return 1; },
  });
  while (timers.length) timers.shift()();
  assert.equal(store.isHalted().reason, REASON);
});

test('the stop that a start wrote is lifted by the next start too, when the app was closed before the program ended', (t) => {
  const store = require('../driver-store');
  const { haltForThoseLeft } = require('../halt-lift');
  store.init({ dir: tmpDir(t), log: { error() {} } });
  const alive = new Set([7, 8]);
  const start = (reaped) => {
    const timers = [];
    haltForThoseLeft(reaped, { store, isPidAlive: (pid) => alive.has(pid), log: { info() {} }, setTimer: (fn) => { timers.push(fn); return 1; } });
    timers.shift()?.();
    return store.isHalted().halted;
  };
  assert.equal(start({ survivors: [{ pid: 7 }], kept: [] }), true);
  assert.equal(start({ survivors: [], kept: [{ pid: 8 }] }), true, 'nobody could say what that one is, and it runs');
  alive.clear();
  assert.equal(start({ survivors: [], kept: [] }), false);
  store.halt('stopped from the status bar');
  assert.equal(start({ survivors: [], kept: [] }), true);
});

test('voices that come late are there for the next one who asks, and nobody waits for them twice', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const heard = [];
  let list = [];
  const ctx = { setTimeout: (...args) => setTimeout(...args), clearTimeout };
  ctx.window = { SpeechSynthesisUtterance: class {}, speechSynthesis: { getVoices: () => list, cancel() {}, speak() {}, addEventListener: (_, fn) => heard.push(fn), removeEventListener: (_, fn) => { if (heard.includes(fn)) heard.splice(heard.indexOf(fn), 1); } } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'public', 'tts.js'), 'utf8'), ctx);
  const { tts } = ctx.window;
  const first = tts.loadVoices();
  t.mock.timers.tick(5000);
  assert.equal((await first).length, 0);
  assert.equal((await tts.loadVoices()).length, 0, 'at once: Settings waits for this');
  list = [{ name: 'Zira' }];
  heard.forEach((fn) => fn());
  assert.deepEqual([(await tts.loadVoices()).length, tts.listVoices().length], [1, 1]);
});
