'use strict';
// git-gaps.js: somebody else is at work in the repository while the app merges, brings in, undoes,
// commits or removes a worktree. A session, a hook, an editor or another window does something at a
// random gap: right before any git the app starts, or right after it ended. Some gits begin late and
// some answers come late, so that those that run at the same time end in any order.
//
//   node scripts/git-gaps.js --seconds 60 [--seed 1] [--app <folder of another version>] [--only merge]
//   node scripts/git-gaps.js --seed 123 --runs 1 --say       one run again, with each git
//
// Afterwards no commit, file or stash is lost, nothing went to a branch nobody named, and what the
// app says is so. A gap that nobody can close, between the start of the last git and what it does,
// is counted by itself ("late"). test/git-gaps.test.js runs some of them.

const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { gitIn, gitRaw, configure, hashOf, setRef, repoWith, worktreeWith } = require('../test-support/git-repo');

const FILES = { 'a.txt': '1\n2\n3\n4\n5\n6\n7\n8\n', 'b.txt': 'b\n', '.gitignore': '*.log\nlocal.txt\n' };
const OPS = ['merge', 'forward', 'free', 'bring', 'undo', 'undo free', 'commit', 'remove'];
/** The git that changes something for good: what comes right before it nobody can see any more. */
const isLast = (args) => ['--no-autostash', '--keep', 'update-ref', 'commit'].some((one) => args.includes(one)) || (args.includes('worktree') && args.includes('remove'));

function randomOf(seed) {
  let a = seed >>> 0;
  const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  return { next, below: (n) => Math.floor(next() * n), of: (list) => list[Math.floor(next() * list.length)] };
}

/** The modules of a version, with every git of theirs going through watch.start and watch.end. */
function loadApp(app) {
  const from = (name) => require(path.join(app, name));
  const starter = from('git-off-main.js');
  const { runGit } = from('git-child.js');
  const watch = { start() {}, end() {}, late: () => 0 };
  starter.runGit = (file, args, options, done, ...rest) => {
    let stop = () => {};
    let isStopped = false;
    const begin = () => {
      if (isStopped) return;
      watch.start(args);
      stop = runGit(file, args, options, (...answer) => { watch.end(args); setTimeout(() => done(...answer), watch.late(args)); }, ...rest);
    };
    setTimeout(begin, watch.late(args));
    return () => { isStopped = true; stop(); };
  };
  return { watch, git: from('git.js'), stage: from('git-stage.js'), commit: from('git-commit.js').commit,
    createGitWorktrees: from('git-worktrees.js').createGitWorktrees, createGitLand: from('git-land.js').createGitLand };
}

const blobOf = (text) => crypto.createHash('sha1').update(`blob ${Buffer.byteLength(text)}\0${text}`).digest('hex');
const linesOf = (text) => text.split('\n').filter(Boolean);

/** What somebody can do. s: { dir, repo, base, into, rnd, note } */
const ACTS = {
  'writes a file the change has': (s) => s.write(s.dir, 'b.txt'),
  'writes a file': (s) => s.write(s.dir, 'a.txt'),
  'writes where a new file comes': (s) => s.write(s.dir, 'new.txt'),
  'writes an ignored file where one comes': (s) => s.write(s.dir, 'local.txt'),
  'writes a new file': (s) => s.write(s.dir, 'own.txt'),
  'writes an ignored file': (s) => s.write(s.dir, 'own.log'),
  'stages': (s) => { s.write(s.dir, 'a.txt'); s.git(s.dir, 'add', 'a.txt'); },
  'commits': (s) => { s.write(s.dir, 'a.txt'); s.commit(s.dir, 'a.txt'); },
  'checks out a new branch': (s) => s.git(s.dir, 'checkout', '-q', '-b', 'side'),
  'checks out another branch': (s) => s.git(s.dir, 'checkout', '-q', 'other'),
  'leaves the branch and commits': (s) => { if (s.git(s.dir, 'checkout', '-q', '--detach')) { s.write(s.dir, 'a.txt'); s.commit(s.dir, 'a.txt'); } },
  'commits on no branch and comes back': (s) => {
    const on = s.on(s.dir);
    if (!on || !s.git(s.dir, 'checkout', '-q', '--detach')) return;
    s.write(s.dir, 'c.txt'); s.commit(s.dir, 'c.txt');
    s.git(s.dir, 'checkout', '-q', on);
  },
  'puts something into the stash': (s) => {
    s.write(s.dir, 'a.txt');
    if (s.git(s.dir, 'stash', 'push', '-q') && s.hidden) s.files.delete(s.hidden); // their own git takes no notice of what they hid
  },
  'hides a change': (s) => { s.git(s.dir, 'update-index', '--assume-unchanged', 'b.txt'); s.write(s.dir, 'b.txt'); s.hidden = path.join(s.dir, 'b.txt'); },
  'begins a merge': (s) => { if (s.git(s.dir, 'merge', '--no-commit', '--no-ff', 'third')) s.touched.add('third.txt'); },
  'commits on the branch that goes in': (s) => { s.write(s.fix, 'more.txt'); s.commit(s.fix, 'more.txt'); },
  'pushes': (s) => { if (s.git(s.repo, 'update-ref', `refs/remotes/origin/${s.into}`, `refs/heads/${s.into}`)) s.pushed ??= hashOf(s.repo, `refs/remotes/origin/${s.into}`); },
  'packs the refs': (s) => s.git(s.repo, 'pack-refs', '--all'),
  'has it checked out in a new worktree': (s) => { const place = path.join(s.base, 'late'); if (s.git(s.repo, 'worktree', 'add', '-q', place, s.into)) s.trees.push(place); },
  'has moved the branch': (s) => {
    if (linesOf(s.ask(s.repo, 'worktree', 'list', '--porcelain')).includes(`branch refs/heads/${s.into}`)) return;
    const id = s.ask(s.repo, 'commit-tree', '-p', `refs/heads/${s.into}`, '-m', `theirs ${s.next()}`, `refs/heads/${s.into}^{tree}`).trim();
    if (id && s.git(s.repo, 'update-ref', `refs/heads/${s.into}`, id)) s.commits.push({ id, branch: s.into });
  },
};

/** One run: { op, acts: [name], findings: [{ what, isLate }], said }. */
async function oneRun(app, seed, { only, say } = {}) {
  const rnd = randomOf(seed);
  const op = only || rnd.of(OPS);
  const base = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'sb-gaps-')));
  try { return await inFolder(app, { seed, rnd, op, base, say }); } finally {
    Object.assign(app.watch, { start() {}, end() {}, late: () => 0 });
    fs.rmSync(base, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

async function inFolder({ watch, stage, git, commit, createGitWorktrees, createGitLand }, { seed, rnd, op, base, say }) {
  const repo = repoWith(FILES, path.join(base, 'repo'), { past: true });
  configure(repo, { 'gc.auto': '0' });
  const fix = worktreeWith(repo, path.join(base, 'fix'), 'fix', [{ 'b.txt': 'b\nfix\n', 'new.txt': 'new\n' }]);
  // Somebody can have added a file that is ignored: git writes it over where it is not known.
  fs.writeFileSync(path.join(fix, 'local.txt'), 'local\n');
  gitIn(fix, 'add', '-f', 'local.txt');
  gitIn(fix, 'commit', '-q', '-m', 'fix 2');
  worktreeWith(repo, path.join(base, 'third'), 'third', [{ 'third.txt': '3\n' }]);
  const start = hashOf(repo);
  const source = hashOf(repo, 'refs/heads/fix');
  setRef(repo, 'refs/heads/other', start);
  const isFree = op.endsWith('free');
  const into = isFree ? 'free' : 'main';
  if (isFree) setRef(repo, 'refs/heads/free', start);
  if (op === 'bring') setRef(repo, 'refs/remotes/origin/main', hashOf(repo, 'refs/heads/fix'));

  let count = 0;
  const s = {
    repo, base, fix, into, rnd, dir: op === 'remove' ? fix : repo, trees: [repo, fix, path.join(base, 'third')],
    commits: [], files: new Map(), touched: new Set(), pushed: null, next: () => (count += 1),
    ask: (dir, ...args) => { try { return gitRaw(dir, ...args); } catch { return ''; } },
    git: (dir, ...args) => { try { gitIn(dir, ...args); return true; } catch { return false; } },
    on: (dir) => s.ask(dir, 'symbolic-ref', '--short', '-q', 'HEAD').trim(),
    write: (dir, name) => {
      if (!fs.existsSync(dir)) return;
      const text = `somebody ${seed} ${s.next()}\n`;
      // Windows does not let them while a git has the file. An error from here would go past the answer that act() waits for.
      for (let tries = 40; ; tries -= 1) {
        try { fs.writeFileSync(path.join(dir, name), text); break; } catch { if (!tries) return; }
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25);
      }
      s.files.set(path.join(dir, name), text);
      s.touched.add(name);
    },
    commit: (dir, name) => {
      if (!fs.existsSync(dir) || !s.git(dir, 'add', name) || !s.git(dir, 'commit', '-q', '-m', `theirs ${s.next()}`)) return;
      s.commits.push({ id: hashOf(dir), branch: s.on(dir) });
    },
  };

  const worktrees = createGitWorktrees({ log: { info() {}, warn() {} } });
  const land = createGitLand({ worktrees, log: { info() {}, warn() {} } });
  const sourceOf = (name) => ({ branch: name, head: hashOf(repo, `refs/heads/${name}`), forward: op === 'forward', message: `ours ${name}` });
  const merging = () => land.merge(repo, op === 'bring' ? { into, bring: true, asItIs: true } : { into, head: hashOf(repo, `refs/heads/${into}`), sources: [sourceOf('fix')] });

  // What is there before somebody else comes.
  let act = merging;
  let undone = null;
  if (op.startsWith('undo')) {
    undone = await land.merge(repo, { into, head: start, sources: [sourceOf('fix')] });
    act = () => land.undo(repo, undone.undo);
  } else if (op === 'commit') {
    fs.writeFileSync(path.join(repo, 'a.txt'), 'ours\n');
    await stage.setStaged(repo, (await git.snapshot(repo)).changes, true);
    const seen = (await git.snapshot(repo)).changes;
    act = () => commit(repo, { message: 'ours commit', seen, branch: 'main' });
  } else if (op === 'remove') {
    const seen = await worktrees.check(repo, fix);
    if (seen.stays.length) throw new Error(seen.stays.join());
    act = () => worktrees.remove(repo, fix, seen);
  }

  // The gaps. How many there are is known afterwards: one that does not come is a run without anybody.
  const GAPS = { merge: 56, forward: 56, free: 34, bring: 56, undo: 36, 'undo free': 16, commit: 22, remove: 44 }[op];
  const plan = new Map();
  for (let left = rnd.next() < 0.25 ? 2 : 1; left; left -= 1) plan.set(rnd.below(GAPS), rnd.of(Object.keys(ACTS)));
  const acts = [];
  let gap = 0;
  // Late: the next git is the one that changes something, and none is still looking. Nobody can see it any more then.
  let isLate = false;
  let isOpen = false; // somebody was there, and no git has begun since
  let running = 0;
  const atGap = (args, when) => {
    if (say) console.log(`${String(gap).padStart(3)} ${when} ${args.join(' ').replace(/.*core\.fsmonitor= /, '').slice(0, 150)}`);
    const name = plan.get(gap);
    gap += 1;
    if (when === 'before') { isLate ||= isOpen && isLast(args); isOpen = false; running += 1; } else running -= 1;
    if (!name) return;
    if (say) console.log(`    *** ${name}`);
    acts.push(name);
    if (when === 'before') isLate ||= isLast(args); else isOpen = !running;
    ACTS[name](s);
  };
  const slow = rnd.next();
  Object.assign(watch, { start: (args) => atGap(args, 'before'), end: (args) => atGap(args, 'after '), late: () => (rnd.next() < slow * 0.5 ? rnd.below(30) : 0) });
  let answer = null;
  let failed = null;
  try { answer = await act(); } catch (err) { failed = err; }
  Object.assign(watch, { start() {}, end() {}, late: () => 0 });

  const findings = judge(s, { op, answer, failed, undone, start, source });
  const said = failed ? `threw: ${failed.message}` : JSON.stringify(answer && { ...answer, changes: undefined, state: undefined });
  return { seed, op, acts, gaps: gap, findings: findings.map((what) => ({ what, isLate })), said };
}

function judge(s, { op, answer, failed, undone, start, source }) {
  const { repo, into, fix } = s;
  const found = [];
  const trees = s.trees.filter((dir) => fs.existsSync(path.join(dir, '.git')));
  const tip = (name) => s.ask(repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${name}`).trim();
  const has = (ref, id) => s.git(repo, 'merge-base', '--is-ancestor', id, ref);
  const everything = new Set(linesOf(s.ask(repo, 'rev-list', '--all', '--reflog', '--objects')).map((line) => line.split(' ')[0]));
  for (const dir of trees) for (const line of linesOf(s.ask(dir, 'ls-files', '-s'))) everything.add(line.split(' ')[1]);

  for (const { id, branch } of s.commits) {
    if (!everything.has(id)) found.push('a commit is lost');
    else if (branch && !has(`refs/heads/${branch}`, id)) found.push('a commit is off its branch');
  }
  for (const [file, text] of s.files) {
    const there = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    if (there !== text && !everything.has(blobOf(text))) found.push('a file is lost');
  }
  const text = failed ? failed.message : [answer?.failed?.why, answer?.hookFailed?.why].filter(Boolean).join('\n');
  // Folders are as their branch says, except for what somebody did.
  for (const dir of trees) {
    const open = s.ask(dir, 'status', '--porcelain', '-z', '--untracked-files=all').split('\0').filter(Boolean).map((one) => one.slice(3));
    const strange = open.filter((name) => !s.touched.has(name) && !(op === 'commit' && name === 'a.txt'));
    if (strange.length && !/not all of it could be taken back/.test(text)) found.push(`a folder is not as its branch (${path.basename(dir)})`);
  }
  const ours = (branch) => linesOf(s.ask(repo, 'log', '--format=%s', `refs/heads/${branch}`, '--')).some((subject) => subject.startsWith('ours') || (op === 'bring' && subject.startsWith('Merge remote')));
  if (['merge', 'forward', 'free', 'bring'].includes(op)) {
    const isIn = has(`refs/heads/${into}`, source);
    if (answer?.done.length && !isIn) found.push('said to be merged, and is not');
    if (!answer?.done.length && isIn && !answer?.failed?.isUnsure) found.push('merged, and not said');
    for (const other of ['side', 'other']) if (tip(other) && has(`refs/heads/${other}`, source) && !isIn) found.push(`it went to another branch${/went there/.test(text) ? ', and that was said' : ''}`);
    if (answer?.undo && s.commits.some(({ id }) => id === answer.is)) found.push('Undo would take the commit of somebody else');
  } else if (undone) {
    if (!failed && tip(into) !== start && !s.commits.length) found.push('said to be undone, and is not');
    if (failed && tip(into) === start) found.push('undone, and not said');
    if (!failed && s.pushed === undone.is) found.push('undone though it was pushed');
  } else if (op === 'commit') {
    const all = ['main', 'side', 'other'].filter((name) => tip(name) && ours(name));
    if (answer?.made && !all.includes('main')) found.push(`the commit went to another branch${/was checked out in the folder at the same moment/.test(text) ? ', and that was said' : ''}`);
    if (!answer?.made && all.length) found.push('committed, and not said');
  } else if (op === 'remove') {
    if (!tip('fix')) found.push('the branch is gone');
    if (!failed && fs.existsSync(fix)) found.push('said to be removed, and is not');
    if (failed && !fs.existsSync(fix)) found.push('removed, and not said');
  }
  return found;
}

async function main(argv) {
  const value = (name, other) => { const at = argv.indexOf(`--${name}`); return at < 0 ? other : argv[at + 1]; };
  const app = loadApp(path.resolve(value('app', path.join(__dirname, '..'))));
  const [first, runs, seconds] = [Number(value('seed', 1)), Number(value('runs', Infinity)), Number(value('seconds', 60))];
  const until = Date.now() + seconds * 1000;
  const sums = new Map();
  let done = 0;
  const withActs = {};
  for (; done < runs && Date.now() < until; done += 1) {
    const run = await oneRun(app, first + done, { only: value('only'), say: argv.includes('--say') });
    if (run.acts.length) withActs[run.op] = (withActs[run.op] || 0) + 1;
    if (argv.includes('--say')) console.log(run);
    for (const { what, isLate } of run.findings) {
      const key = `${isLate ? 'late   ' : 'IN TIME'} ${run.op}: ${what} [${run.acts.join(' + ')}]`;
      sums.set(key, [...(sums.get(key) || []), run.seed]);
    }
  }
  console.log(`${done} runs, somebody acted in ${JSON.stringify(withActs)}`);
  for (const [key, seeds] of [...sums].sort()) console.log(`${key}: ${seeds.length} (seeds ${seeds.slice(0, 4).join(', ')})`);
  if ([...sums.keys()].some((key) => key.startsWith('IN TIME'))) process.exitCode = 1;
}

module.exports = { loadApp, oneRun, OPS, ACTS };
if (require.main === module) main(process.argv.slice(2));
