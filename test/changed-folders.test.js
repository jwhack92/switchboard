'use strict';
// changed-folders.js: the folders of the page Changes, on repositories made here, and
// that what is done there is done in exactly the folder that was meant (projects.js with
// an id of known-folders.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const EventEmitter = require('events');
const { spawnSync } = require('child_process');

require('../test-support/patient-git'); // before git.js
const git = require('../git');
const known = require('../known-folders');
const projects = require('../projects');
projects.init({ log: {}, db: { listAllProjectFolders: () => [], noteOwnTop() {} } }); // no folder is in a project here
const { createChangedFolders, recentFolders, createFew } = require('../changed-folders');
const { createChangedBy } = require('../changed-by');
const { gitRaw: gitIn, repoWith } = require('../test-support/git-repo');

const needsGit = { skip: spawnSync('git', ['--version']).status !== 0 && 'git not installed' };
const DAY = 86400000;
const NOW = Date.now();
const iso = (ms) => new Date(ms).toISOString();

function folder(t) {
  const root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-cf-')));
  t.after(() => fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }));
  return root;
}
function write(repo, name, text) {
  fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
  fs.writeFileSync(path.join(repo, name), text);
}
function makeRepo(root, name, files = { 'note.txt': 'one\n', 'sub/deep.txt': 'one\n' }) {
  fs.mkdirSync(path.join(root, name), { recursive: true });
  return repoWith(files, path.join(root, name), { date: iso(NOW - DAY) });
}
const everyDrive = { mustAnswer: async () => {}, reachable: async (paths) => paths, whyNot: (one) => `${one} cannot be reached.` };

function boot({ sessions, access = everyDrive, git: own = {}, ...more }) {
  const sent = [];
  const views = new Map();
  const registry = { windowIdOf: (event) => event.window, sendTo: (...what) => sent.push(what) };
  const page = { window: 1, sender: new EventEmitter() };
  const made = createChangedFolders({
    registry, log: { warn() {}, info() {} }, known, access, git: { worktrees: git.worktrees, folderChanges: git.folderChanges, ...own },
    sessions: () => sessions.map((one, i) => ({ sessionId: `s${i}`, modified: iso(NOW), ...one })),
    whoChanged: async () => ({ by: [], ids: [] }), setRepoView: (key, view) => { if (view) views.set(key, view); else views.delete(key); }, ...more,
  });
  const rows = () => sent.filter(([, channel, more]) => channel === 'changed-folder' && more.row).map(([, , { row }]) => row);
  return { ...made, sent, views, page, rows };
}
const names = (row) => row.files.map((file) => file.path).sort();

test('the rule of the list: 30 days, no folder for one task, each folder once, the last used first', () => {
  const at = (...parts) => path.resolve(path.join(path.parse(os.homedir()).root, ...parts));
  const temp = at('temporary');
  assert.deepEqual(recentFolders([
    { projectPath: at('a'), modified: iso(NOW - 29 * DAY) }, { projectPath: at('b'), modified: iso(NOW - 2 * DAY) }, { projectPath: at('a'), modified: iso(NOW - DAY) },
    { projectPath: at('old'), modified: iso(NOW - 31 * DAY) }, { projectPath: path.join(temp, 'x'), modified: iso(NOW) }, { projectPath: at('work', 'tmp'), modified: iso(NOW) },
    { projectPath: null, modified: iso(NOW) }, { projectPath: 'not/absolute', modified: iso(NOW) }, { projectPath: at('c') },
  ], { tempFolder: temp, nowMs: NOW }), [at('a'), at('b')]);
});

test('no more than a few at a time, in their order, and one that fails holds up no other', async () => {
  const few = createFew(2);
  let busy = 0;
  let most = 0;
  const began = [];
  const jobs = [0, 1, 2, 3, 4].map((n) => few(async () => {
    began.push(n);
    most = Math.max(most, ++busy);
    await new Promise((done) => setTimeout(done, 5));
    busy -= 1;
    if (n === 1) throw new Error('no');
    return n;
  }).catch((err) => err.message));
  assert.deepEqual(await Promise.all(jobs), [0, 'no', 2, 3, 4]);
  assert.deepEqual([most, began], [2, [0, 1, 2, 3, 4]]);
});

test.describe('with repositories', { concurrency: 4 }, () => {
  test('two folders of one repository are one, its worktrees come with it, and what is committed counts nothing', needsGit, async (t) => {
    const root = folder(t);
    const harbor = makeRepo(root, 'harbor');
    const pier = path.join(root, 'pier');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'pier', pier);
    const clean = makeRepo(root, 'clean');
    fs.mkdirSync(path.join(root, 'plain'));
    write(harbor, 'note.txt', 'two\n');
    write(harbor, 'new file.txt', 'new\n');
    write(pier, 'note.txt', 'three\n');
    fs.utimesSync(path.join(harbor, 'note.txt'), new Date(NOW - 5000), new Date(NOW - 5000));
    fs.utimesSync(path.join(harbor, 'new file.txt'), new Date(NOW - 60000), new Date(NOW - 60000));
    const h = boot({ sessions: [{ projectPath: harbor }, { projectPath: path.join(harbor, 'sub') }, { projectPath: clean }, { projectPath: path.join(root, 'plain') }, { projectPath: path.join(root, 'gone') }] });
    const answer = await h.lookFor(h.page);
    assert.deepEqual([answer.ok, answer.unread, [...answer.paths].sort()], [true, [], [clean, harbor, pier].sort()]);
    const byPath = new Map(h.rows().map((row) => [row.path, row]));
    assert.equal(h.rows().length, 3, 'each once');
    assert.deepEqual([names(byPath.get(harbor)), names(byPath.get(pier)), byPath.get(clean).count], [['new file.txt', 'note.txt'], ['note.txt'], 0]);
    assert.equal(byPath.get(harbor).files[0].path, 'note.txt', 'the one changed last is the first');
    assert.ok(Math.abs(byPath.get(harbor).ms - (NOW - 5000)) < 2000);
    assert.deepEqual([byPath.get(pier).branch, byPath.get(pier).repo, byPath.get(harbor).repo], ['pier', harbor, harbor]);
    assert.equal(known.pathOf(byPath.get(pier).id), pier);
  });

  test('a file that was deleted has a time too, and a renamed one its old name', needsGit, async (t) => {
    const root = folder(t);
    const repo = makeRepo(root, 'ropes');
    fs.rmSync(path.join(repo, 'sub', 'deep.txt'));
    gitIn(repo, 'mv', 'note.txt', 'letter.txt');
    const h = boot({ sessions: [{ projectPath: repo }] });
    await h.lookFor(h.page);
    const [{ files }] = h.rows();
    const of = (name) => files.find((file) => file.path === name);
    assert.deepEqual([of('sub/deep.txt').status, of('letter.txt').status, of('letter.txt').oldPath], ['deleted', 'renamed', 'note.txt']);
    assert.ok(files.every((file) => file.ms > NOW - DAY / 2), JSON.stringify(files));
  });

  test('a drive that does not answer, and a folder git cannot read, are named and hold up no other', needsGit, async (t) => {
    const root = folder(t);
    const [good, bad] = ['good', 'bad'].map((name) => makeRepo(root, name));
    write(good, 'note.txt', 'two\n');
    let answered = null;
    const dead = path.join(root, 'dead');
    const share = '\\\\harbor\\ropes\\work';
    const access = { ...everyDrive, reachable: async (paths) => {
      if (!paths.includes(share)) return paths;
      await new Promise((done) => { answered = done; });
      return paths.filter((one) => one !== share);
    } };
    const h = boot({ access, sessions: [{ projectPath: process.platform === 'win32' ? share : dead }, { projectPath: good }, { projectPath: bad }],
      git: { folderChanges: async (dir) => { if (dir === bad) throw new Error('fatal: detected dubious ownership'); return git.folderChanges(dir); } } });
    const looking = h.lookFor(h.page);
    if (process.platform === 'win32') {
      for (let i = 0; i < 400 && !h.rows().length; i += 1) await new Promise((done) => setTimeout(done, 25));
      assert.deepEqual(h.rows().map((row) => row.path), [good], 'told while the share is still asked');
      answered();
    }
    const { unread } = await looking;
    const why = new Map(unread.map((one) => [one.folder, one.why]));
    assert.match(why.get(bad), /dubious ownership/);
    if (process.platform === 'win32') assert.match(why.get(share), /cannot be reached/);
  });

  test('a newer look ends the older one, a closed page hears nothing, and "only" looks at no other folder', needsGit, async (t) => {
    const root = folder(t);
    const [one, two] = ['one', 'two'].map((name) => makeRepo(root, name));
    for (const repo of [one, two]) write(repo, 'note.txt', 'two\n');
    const asked = [];
    let gate = null;
    const h = boot({ sessions: [{ projectPath: one }, { projectPath: two }], git: { folderChanges: async (dir) => { asked.push(dir); if (gate) await gate; return git.folderChanges(dir); } } });
    let open;
    gate = new Promise((done) => { open = done; });
    const older = h.lookFor(h.page);
    for (let i = 0; i < 400 && asked.length < 2; i += 1) await new Promise((done) => setTimeout(done, 25));
    const newer = h.lookFor(h.page);
    open();
    await Promise.all([older, newer]);
    assert.equal(h.rows().length, 2, 'the older look told nothing');
    asked.length = h.sent.length = 0;
    await h.lookFor(h.page, { only: [two, path.join(root, 'elsewhere'), root] });
    assert.deepEqual([asked, h.rows().map((row) => row.path)], [[two], [two]]);
    h.sent.length = 0;
    const late = h.lookFor(h.page);
    h.page.sender.emit('did-navigate');
    await late;
    assert.deepEqual([h.sent, h.views.size], [[], 0]);
  });

  const until = async (is) => { for (let i = 0; i < 800 && !is(); i += 1) await new Promise((done) => setTimeout(done, 25)); assert.ok(is()); };
  /** What a repository keeps of a worktree, written by hand: `at` is where it says its files are. */
  function nameWorktree(repo, name, at) {
    const entry = path.join(repo, '.git', 'worktrees', name);
    fs.mkdirSync(entry, { recursive: true });
    fs.writeFileSync(path.join(entry, 'gitdir'), `${at.replace(/\\/g, '/')}/.git\n`);
    fs.writeFileSync(path.join(entry, 'HEAD'), 'ref: refs/heads/x\n');
    fs.writeFileSync(path.join(entry, 'commondir'), '../..\n');
  }

  test('a worktree that lost its .git is no folder of the list: git would answer for the one around it', needsGit, async (t) => {
    const root = folder(t);
    const harbor = makeRepo(root, 'harbor', { '.gitignore': '.wt/\n', 'note.txt': 'one\n' });
    const fix = path.join(harbor, '.wt', 'fix');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'fix', fix);
    write(harbor, 'note.txt', 'two\n');
    write(fix, 'note.txt', 'three\n');
    const h = boot({ sessions: [{ projectPath: harbor }, { projectPath: fix }] });
    await h.lookFor(h.page);
    assert.deepEqual(h.rows().map((row) => row.path).sort(), [harbor, fix].sort());
    assert.equal((await h.stateOf(fix)).path, fix);
    fs.rmSync(path.join(fix, '.git'));
    h.sent.length = 0;
    await h.lookFor(h.page, { only: [fix] });
    assert.deepEqual(h.rows().map((row) => [row.path, row.count, row.files, row.gone]), [[fix, 0, [], true]], 'the page is told that it is gone');
    h.sent.length = 0;
    const { paths, unread } = await h.lookFor(h.page);
    assert.deepEqual([paths, h.rows().map((row) => [row.path, names(row)]), unread], [[harbor], [[harbor, ['note.txt']]], []]);
    assert.equal(await h.stateOf(fix), null, 'nor does the page of that folder count the files of the other');
  });

  test('a worktree that was removed is told to the page once', needsGit, async (t) => {
    const root = folder(t);
    const harbor = makeRepo(root, 'harbor');
    const pier = path.join(root, 'pier');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'pier', pier);
    write(pier, 'note.txt', 'two\n');
    const h = boot({ sessions: [{ projectPath: harbor }] });
    await h.lookFor(h.page);
    gitIn(harbor, 'worktree', 'remove', '--force', pier);
    h.sent.length = 0;
    await h.lookFor(h.page, { only: [pier] });
    await h.lookFor(h.page, { only: [pier] });
    assert.deepEqual(h.rows().map((row) => [row.path, row.count, row.gone]), [[pier, 0, true]]);
  });

  test('what a repository names as its worktrees: another share is not looked at, nor a repository that is not its own', needsGit, async (t) => {
    const root = folder(t);
    const [harbor, stranger] = ['harbor', 'stranger'].map((name) => makeRepo(root, name));
    for (const repo of [harbor, stranger]) write(repo, 'note.txt', 'two\n');
    nameWorktree(harbor, 'x', '//harbor.example/share/x');
    nameWorktree(harbor, 'y', stranger);
    const looked = [];
    const spy = new Proxy(fs.promises, { get: (all, name) => (typeof all[name] !== 'function' ? all[name] : (at, ...more) => {
      looked.push(String(at));
      if (/^[\\/]{2}/.test(at)) throw Object.assign(new Error('asked'), { code: 'ENOENT' });
      return all[name](at, ...more);
    }) });
    const asked = [];
    const access = { ...everyDrive, reachable: async (paths) => { asked.push(...paths); return paths; } };
    const ran = [];
    const h = boot({ fs: spy, access, sessions: [{ projectPath: harbor }], git: { folderChanges: (dir) => { ran.push(dir); return git.folderChanges(dir); } } });
    const { paths, unread } = await h.lookFor(h.page);
    assert.deepEqual([paths, unread, ran], [[harbor], [], [harbor]]);
    if (process.platform === 'win32') assert.deepEqual([...looked, ...asked].filter((one) => /^[\\/]{2}/.test(one)), []);
  });

  test('a worktree on a drive that does not answer is named, and is not looked at', needsGit, async (t) => {
    const root = folder(t);
    const harbor = makeRepo(root, 'harbor');
    const pier = path.join(root, 'pier');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'pier', pier);
    const ran = [];
    const h = boot({ sessions: [{ projectPath: harbor }], access: { ...everyDrive, reachable: async (paths) => paths.filter((one) => one !== pier) },
      git: { folderChanges: (dir) => { ran.push(dir); return git.folderChanges(dir); } } });
    const { paths, unread } = await h.lookFor(h.page);
    assert.deepEqual([paths, unread, ran], [[harbor], [{ folder: pier, why: `${pier} cannot be reached.` }], [harbor]]);
  });

  test('a folder that answers slowly is looked at once at a time, and once more for all who asked meanwhile', needsGit, async (t) => {
    const root = folder(t);
    const repo = makeRepo(root, 'harbor');
    write(repo, 'note.txt', 'two\n');
    let [ran, busy, most, open] = [0, 0, 0, null];
    let gate = null;
    const h = boot({ sessions: [{ projectPath: repo }], git: { folderChanges: async (dir) => {
      ran += 1;
      most = Math.max(most, ++busy);
      if (gate) await gate;
      try { return await git.folderChanges(dir); } finally { busy -= 1; }
    } } });
    await h.lookFor(h.page);
    gate = new Promise((done) => { open = done; });
    ran = h.sent.length = 0;
    const looks = [h.lookFor(h.page, { only: [repo] })];
    await until(() => ran === 1);
    write(repo, 'late.txt', 'new\n');
    for (let i = 0; i < 6; i += 1) looks.push(h.lookFor(h.page, { only: [repo] }));
    await new Promise((done) => setTimeout(done, 100));
    assert.equal(ran, 1);
    open();
    const answers = await Promise.all(looks);
    assert.deepEqual([ran, most], [2, 1]);
    assert.ok(answers.every(({ paths }) => paths[0] === repo), 'everybody has an answer');
    assert.deepEqual(names(h.rows().at(-1)), ['late.txt', 'note.txt'], 'and the last one is of after the last question');
  });

  test('the sessions come after the folders, and tell the page which folder to look at again', needsGit, async (t) => {
    const root = folder(t);
    const [one, two] = ['one', 'two'].map((name) => makeRepo(root, name));
    for (const repo of [one, two]) write(repo, 'note.txt', 'two\n');
    const h = boot({ sessions: [{ projectPath: one }, { projectPath: two }, { projectPath: path.join(two, 'sub') }],
      whoChanged: async ({ root: dir, files }) => ({ by: files.map((file) => [file.path, [{ sessionId: dir === one ? 's0' : 's1', ms: NOW }]]), ids: [dir === one ? 's0' : 's1'] }) });
    await h.lookFor(h.page);
    const whose = () => h.sent.filter(([, , more]) => more.by).map(([, , more]) => [more.path, more.by]);
    for (let i = 0; i < 400 && whose().length < 2; i += 1) await new Promise((done) => setTimeout(done, 25));
    assert.deepEqual(new Map(whose()), new Map([[one, [['note.txt', 's0']]], [two, [['note.txt', 's1']]]]));
    h.sent.length = 0;
    const [view] = h.views.values();
    view.tell({ ids: ['s1'] });
    view.tell({ ids: ['s2'] }); // it had changed nothing, and runs in the second folder
    view.tell({ ids: ['nobody'] });
    assert.deepEqual(h.sent, [[1, 'changed-folders-touched', { paths: [two], again: false }], [1, 'changed-folders-touched', { paths: [two], again: false }]]);
  });

  test('"Review" takes a folder only when a session has to do with it', needsGit, async (t) => {
    const root = folder(t);
    const [harbor, ropes, stranger] = ['harbor', 'ropes', 'stranger'].map((name) => makeRepo(root, name));
    const pier = path.join(root, 'pier');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'pier', pier);
    const h = boot({ sessions: [{ projectPath: path.join(harbor, 'sub'), modified: iso(NOW - 90 * DAY) }, { projectPath: root }],
      changedIn: async (id) => (id === 's1' ? [path.join(ropes, 'note.txt')] : []) });
    assert.deepEqual(await h.admit(harbor), { id: known.idOf(harbor), path: harbor });
    assert.equal((await h.admit(pier)).path, pier, 'a worktree of it');
    assert.equal(await h.admit(ropes), null);
    assert.equal((await h.admit(ropes, 's1')).path, ropes, 'this session changed a file there');
    assert.equal(await h.admit(stranger, 's1'), null);
    assert.equal(known.pathOf(known.idOf(stranger)), null);
    for (const bad of [null, 5, 'harbor', '\\\\server\\share\\x']) assert.equal(await h.admit(bad), null);
    // No git runs in a repository that no session has to do with, not even when it names the folder of one as its worktree.
    nameWorktree(stranger, 'x', harbor);
    const ran = [];
    const other = boot({ sessions: [{ projectPath: harbor }], git: { worktrees: (dir) => { ran.push(dir); return git.worktrees(dir); } } });
    assert.equal(await other.admit(stranger), null);
    assert.deepEqual(ran, []);
    assert.equal((await other.admit(pier)).path, pier);
    // From then on it is one of the list.
    write(ropes, 'note.txt', 'two\n');
    await h.lookFor(h.page);
    assert.ok(h.rows().some((row) => row.path === ropes));
  });

  test('files of no project go to the page Changes, with the id of their repository', needsGit, async (t) => {
    const root = folder(t);
    const repo = makeRepo(root, 'harbor');
    const file = path.join(repo, 'note.txt');
    const by = (admit) => createChangedBy({ projectsDir: root, log: { warn() {} }, admit, allSessions: () => [], runningIds: () => [], allFolders: () => [], projectOf: () => null });
    const asked = [];
    const answer = await by(async (...args) => { asked.push(args); return { id: 'folder:x', path: repo }; }).repoOf([file], 's0');
    assert.deepEqual([answer, asked], [{ projectId: 'folder:x', folderPath: repo, inside: [file] }, [[repo, 's0']]]);
    assert.deepEqual(await by(async () => null).repoOf([file], 's0'), { unknown: true });
    assert.equal(await by().repoOf([path.join(root, 'loose.txt')]), null);
  });

  // --- Exactly the folder that is shown ---

  /** Two repositories and a worktree, each with changes of the same names and other texts. */
  function three(t) {
    const root = folder(t);
    const harbor = makeRepo(root, 'harbor');
    const pier = path.join(root, 'pier');
    gitIn(harbor, 'worktree', 'add', '-q', '-b', 'pier', pier);
    const ropes = makeRepo(root, 'ropes');
    const all = { harbor, pier, ropes };
    for (const [name, dir] of Object.entries(all)) {
      known.add(dir);
      write(dir, 'note.txt', `${name}\n`);
      write(dir, 'sub/deep.txt', `${name}\n`);
      write(dir, 'new.txt', `new ${name}\n`);
    }
    return all;
  }
  const stateOf = (dir) => ({ status: gitIn(dir, 'status', '--porcelain'), log: gitIn(dir, 'log', '--format=%s'), note: fs.readFileSync(path.join(dir, 'note.txt'), 'utf8') });
  /** Runs `act` for each of the three, and says that nothing in the other two is another than before. */
  async function eachAlone(all, act) {
    for (const [name, dir] of Object.entries(all)) {
      const others = Object.values(all).filter((one) => one !== dir);
      const before = others.map(stateOf);
      await act(known.idOf(dir), dir, name);
      assert.deepEqual(others.map(stateOf), before, `${name}: the others are untouched`);
    }
  }

  test('files of the same name in several folders: the list, the diff and the marks are of the folder that is shown', needsGit, async (t) => {
    const all = three(t);
    for (const [name, dir] of Object.entries(all)) {
      const id = known.idOf(dir);
      const { repositories } = await projects.projectGitInfo(id);
      assert.deepEqual([repositories.length, repositories[0].path, repositories[0].changes.length], [1, dir, 3]);
      const { diff } = await projects.projectGitDiff(id, dir, 'note.txt');
      assert.match(diff, new RegExp(`^\\+${name}$`, 'm'));
    }
    const mark = { hash: 'x', change: 'y' };
    const [first, second] = Object.values(all);
    await projects.setProjectGitReviewed(known.idOf(first), first, 'note.txt', mark);
    const marks = async (dir) => (await projects.projectGitInfo(known.idOf(dir))).repositories[0].reviewed;
    assert.deepEqual((await marks(first)).map(([name]) => name), ['note.txt']);
    assert.deepEqual(await marks(second), []);
  });

  test('stage, commit, discard and ignore change the folder that is shown, and no other', needsGit, async (t) => {
    const all = three(t);
    const changesIn = async (dir) => (await projects.projectGitInfo(known.idOf(dir))).repositories[0].changes;
    const given = async (dir, name) => (await changesIn(dir)).filter((change) => change.path === name);
    await eachAlone(all, async (id, dir) => {
      await projects.projectGitStage(id, dir, await given(dir, 'note.txt'), true);
      assert.match(gitIn(dir, 'status', '--porcelain'), /^M  note\.txt$/m);
    });
    await eachAlone(all, async (id, dir) => {
      await projects.projectGitDiscard(id, dir, await given(dir, 'sub/deep.txt'), async (file) => fs.rmSync(file));
      assert.equal(fs.readFileSync(path.join(dir, 'sub', 'deep.txt'), 'utf8'), 'one\n');
    });
    await eachAlone(all, async (id, dir) => {
      await projects.projectGitIgnore(id, dir, 'new.txt');
      assert.match(fs.readFileSync(path.join(dir, '.gitignore'), 'utf8'), /new\.txt/);
    });
    await eachAlone(all, async (id, dir, name) => {
      const { changes, branch } = (await projects.projectGitInfo(id)).repositories[0];
      const answer = await projects.projectGitCommit(id, dir, { message: `Note of ${name}`, amend: null, seen: changes.filter((change) => change.path === 'note.txt'), branch });
      assert.ok(answer.made, JSON.stringify(answer));
      assert.match(gitIn(dir, 'log', '-1', '--format=%s'), new RegExp(`Note of ${name}`));
      assert.equal(gitIn(dir, 'show', 'HEAD:note.txt'), `${name}\n`);
    });
  });

  test('an id is good for its own folder alone, and one that main did not find is refused by everything', needsGit, async (t) => {
    const { harbor, ropes } = three(t);
    const stranger = makeRepo(folder(t), 'stranger');
    write(stranger, 'note.txt', 'two\n');
    const before = stateOf(stranger);
    const asks = [
      (id, dir) => projects.projectGitDiff(id, dir, 'note.txt'), (id, dir) => projects.projectGitPictures(id, dir, 'note.txt'),
      (id, dir) => projects.setProjectGitReviewed(id, dir, 'note.txt', null), (id, dir) => projects.projectGitIgnore(id, dir, 'note.txt'),
      (id, dir) => projects.projectGitStage(id, dir, [], true), (id, dir) => projects.projectGitCommit(id, dir, { message: 'x' }),
      (id, dir) => projects.projectGitCommitStop(id, dir), (id, dir) => projects.projectGitLastCommit(id, dir), (id, dir) => projects.projectGitDiscard(id, dir, []),
    ];
    for (const ask of asks) {
      await assert.rejects(ask(known.idOf(harbor), ropes), /not attached/);
      await assert.rejects(ask(known.idOf(harbor), stranger), /not attached/);
      for (const id of [known.idOf(stranger), known.idOf(`${harbor}${path.sep}`), known.idOf(path.join(harbor, '..', 'harbor', 'sub')), 'folder:']) {
        await assert.rejects(ask(id, id.slice('folder:'.length)), /not known from a session/, id);
      }
    }
    await assert.rejects(projects.projectGitInfo(known.idOf(stranger)), /not known from a session/);
    await assert.rejects(projects.folderGitStatus(known.idOf(stranger)), /not known from a session/);
    assert.deepEqual(stateOf(stranger), before);
  });
});

test('no project is asked for or made: the database is not even open here', () => {
  const folderPath = path.resolve(os.homedir(), 'never-there');
  const id = known.idOf(known.add(folderPath));
  assert.deepEqual(projects.attachedFolder(id, folderPath), { path: folderPath, mode: 'in-place', sourcePath: null, isTop: true });
  assert.throws(() => projects.attachedFolder('p', folderPath));
});
