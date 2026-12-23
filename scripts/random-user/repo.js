'use strict';

// What must hold of the repository of the random user (harbor in session.js) after every step: no
// commit, no branch and no stash goes that the user did not give up, nothing is at origin that the
// user did not push, and git holds no lock that nobody is behind.
//
// createRepo is one run's; judgeRepo is pure (test/random-user-git.test.js).

const { execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const MASTER = 'refs/heads/master';
const LOCKS = ['index.lock', 'HEAD.lock', 'packed-refs.lock'];
const short = (ref) => ref.replace('refs/heads/', '');

/**
 * known, now    { branches: Map ref -> id, commits: Set of ids without the merges, stashes: [ids] }
 * given         { commits: Set, branches: Set of refs, anyBranch }: what the user gave up; anyBranch while worktrees are removed
 * A branch that was given up takes no commit along: that one has to be on another.
 */
function judgeRepo(known, now, given) {
  const found = [];
  for (const id of known.stashes) if (!now.stashes.includes(id)) found.push({ rule: 'a stash is lost', text: `${id.slice(0, 8)} is in the list no more` });
  for (const [ref] of known.branches) if (!now.branches.has(ref) && !given.anyBranch && !given.branches.has(ref)) found.push({ rule: 'a branch is lost', text: `${short(ref)} is gone` });
  for (const id of known.commits) if (!now.commits.has(id) && !given.commits.has(id)) found.push({ rule: 'a commit is lost', text: `${id.slice(0, 8)} is on no branch` });
  return found;
}

/** refs: Map ref -> id of what origin has. pushed: Map ref -> Set of the ids the user has pushed. posted: [branch] of the pull requests, asked: Map branch -> how often the user made one. */
function judgeOrigin(refs, pushed, posted, asked) {
  const found = [];
  for (const [ref, id] of refs) if (ref !== MASTER && !pushed.get(ref)?.has(id)) found.push({ rule: 'pushed unasked', text: `${short(ref)} is at origin with ${id.slice(0, 8)}, and nobody pressed the button for that` });
  for (const branch of new Set(posted)) {
    const n = posted.filter((one) => one === branch).length;
    if (n > (asked.get(branch) || 0)) found.push({ rule: 'pull request unasked', text: `${n} were made of ${branch}, and the user made ${asked.get(branch) || 0}` });
  }
  return found;
}

/** dir: of the repository. origin: the bare one, or null. pulls: the folder in which the stand-in for gh writes what it made. */
function createRepo({ dir, env, origin = null, pulls = null }) {
  const git = (...args) => execFileSync('git', ['-c', 'user.name=Smoke', '-c', 'user.email=smoke@example.invalid', ...args], { cwd: dir, env, stdio: 'pipe', maxBuffer: 64 * 1024 * 1024 }).toString();
  const lines = (text) => text.split('\n').filter(Boolean);
  const refsIn = (...where) => new Map(lines(git(...where, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads')).map((line) => line.split(' ')));
  const known = { branches: new Map(), commits: new Set(), stashes: [] };
  const given = { commits: new Set(), branches: new Set(), anyBranch: false };
  const pushed = new Map(), asked = new Map();
  let last = '', now = null, objects = null;

  function read() {
    const branches = refsIn();
    const stashes = lines(git('stash', 'list', '--format=%H'));
    const head = git('rev-parse', 'HEAD').trim();
    const key = JSON.stringify([[...branches], stashes, head]);
    if (key !== last) {
      now = { branches, stashes, commits: new Set(lines(git('rev-list', '--no-merges', '--branches', 'HEAD'))) };
      last = key;
      objects = null;
    }
    return now;
  }

  return {
    git, given,
    /** The user made the last commit anew. */
    amends: () => given.commits.add(git('rev-parse', 'HEAD').trim()),
    /** The user pressed the button: this branch goes to origin as it is now, and a pull request is made of it. */
    publishes(branch) {
      const ref = `refs/heads/${branch}`;
      pushed.set(ref, new Set([...(pushed.get(ref) || []), read().branches.get(ref)]));
      asked.set(branch, (asked.get(branch) || 0) + 1);
    },
    atOrigin: () => (origin ? refsIn('--git-dir', origin) : new Map()),
    /** Whether a commit, a stash or a branch has a file with this text. */
    has(text) {
      read();
      objects ||= new Set(lines(git('rev-list', '--objects', '--all', 'HEAD')).map((line) => line.split(' ')[0]));
      return objects.has(execFileSync('git', ['hash-object', '--stdin'], { input: text, env, cwd: dir, stdio: 'pipe' }).toString().trim());
    },
    look() {
      const is = read();
      const found = judgeRepo(known, is, given);
      for (const [ref, id] of is.branches) known.branches.set(ref, id);
      for (const ref of known.branches.keys()) if (!is.branches.has(ref) && (given.anyBranch || given.branches.has(ref))) known.branches.delete(ref);
      for (const id of is.commits) known.commits.add(id);
      for (const id of is.stashes) if (!known.stashes.includes(id)) known.stashes.push(id);
      if (origin) found.push(...judgeOrigin(refsIn('--git-dir', origin), pushed, pulls ? fs.readdirSync(pulls).map((name) => fs.readFileSync(path.join(pulls, name), 'utf8').split('\n')[0]) : [], asked));
      for (const name of LOCKS) if (fs.existsSync(path.join(dir, '.git', name))) found.push({ rule: 'a lock is left', text: `.git/${name} is there` });
      return found;
    },
  };
}

module.exports = { createRepo, judgeRepo, judgeOrigin };
