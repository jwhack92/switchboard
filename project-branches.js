'use strict';
// project-branches.js: the branches of a project's repositories with work that is
// not in the main branch, for the project's page (public/project-branches.js).
//
// Out of the repository alone: nothing is fetched, and nothing is written. The main
// branch is what origin/HEAD names, else main or master; work that is in the
// local one or in origin's counts as merged. git cannot tell by the commits when a branch
// was merged by squashing, so such a branch is listed until it is deleted.
//
// Which session made a last commit is asked for apart (changed-by.js): that
// reads transcripts, and the list does not wait for it.

const fsp = require('fs/promises');
const git = require('./git');
const { cutStamp } = require('./git-counted');
const { withoutFolders } = require('./log-detail');

const BRANCHES_MAX = 30; // of a repository, the newest
const AT_ONCE = 4;
const COUNTS_KEPT = 2000;

async function read(args, cwd) {
  const { stdout } = await git.runBounded([...git.GLOBAL_ARGS, ...args], cwd, { timeout: 15000, maxBytes: 4 * 1024 * 1024, env: git.GIT_ENV });
  return stdout;
}
const linesOf = (text) => text.split(/\r?\n/).filter(Boolean);

const counts = new Map(); // 'commit of the branch, commits of the main one, where the history is cut off' -> how many are not merged

function keepCount(key, ahead) {
  if (counts.size >= COUNTS_KEPT) counts.clear();
  counts.set(key, ahead);
}
let isOld = false;

/** { base, branches: [{ name, hash, ms, subject, ahead }], more }; base null: there is no main branch to compare with. */
async function unmergedBranches(dir) {
  const [named, refs] = await Promise.all([
    read(['symbolic-ref', '--quiet', 'refs/remotes/origin/HEAD'], dir).catch(() => ''),
    read(['for-each-ref', '--format=%(refname) %(objectname)', ...['heads', 'remotes/origin'].flatMap((at) => ['main', 'master'].map((name) => `refs/${at}/${name}`))], dir),
  ]);
  const hashes = new Map(linesOf(refs).map((line) => line.split(' ')));
  const main = named.trim().replace(/^refs\/remotes\/origin\//, '');
  const base = main || ['main', 'master'].find((name) => hashes.has(`refs/heads/${name}`) || hashes.has(`refs/remotes/origin/${name}`));
  if (!base) return { base: null, branches: [], more: 0 };
  const names = [`refs/heads/${base}`, `refs/remotes/origin/${base}`];
  if (names.some((name) => !hashes.has(name)) && !['main', 'master'].includes(base)) {
    for (const line of linesOf(await read(['for-each-ref', '--format=%(refname) %(objectname)', ...names], dir))) hashes.set(...line.split(' '));
  }
  const merged = names.map((name) => hashes.get(name)).filter(Boolean);
  if (!merged.length) return { base: null, branches: [], more: 0 };

  const cut = await git.placeOf(dir).then(cutStamp); // before git counts
  // A name and a subject hold no NUL and no line break.
  // Asked for each of the two: older versions of git take --no-merged once.
  const list = (field) => read(['for-each-ref', `--no-merged=${merged[0]}`, '--sort=-committerdate',
    `--format=%(refname:lstrip=2)%00%(objectname)%00%(committerdate:unix)%00%(contents:subject)%00${field}`, 'refs/heads'], dir);
  const isTwo = merged.length > 1 && merged[1] !== merged[0];
  const [others, all] = await Promise.all([
    isTwo ? read(['for-each-ref', `--no-merged=${merged[1]}`, '--format=%(refname:lstrip=2)', 'refs/heads'], dir) : null,
    // Counted by the same git where there is one to count from. A git before 2.41 cannot, and is asked for each below.
    isTwo || isOld ? list('') : list(`%(ahead-behind:${merged[0]})`).catch((err) => {
      if (!/unknown field name/.test(err.message)) throw err;
      isOld = true;
      return list('');
    }),
  ]);
  const open = others === null ? null : new Set(linesOf(others));
  const found = linesOf(all)
    .map((line) => line.split('\0')).map(([name, hash, at, subject, numbers]) => {
      if (numbers) keepCount([hash, ...merged, cut].join(), Number(numbers.split(' ')[0]));
      return { name, hash, ms: Number(at) * 1000, subject };
    })
    .filter(({ name }) => name !== base && (!open || open.has(name)));
  const branches = found.slice(0, BRANCHES_MAX);
  const waiting = [...branches];
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    for (let branch = waiting.pop(); branch; branch = waiting.pop()) {
      const key = [branch.hash, ...merged, cut].join();
      if (!counts.has(key)) {
        const ahead = Number(await read(['rev-list', '--count', branch.hash, '--not', ...merged], dir));
        keepCount(key, ahead);
      }
      branch.ahead = counts.get(key);
    }
  }));
  return { base, branches: branches.filter((branch) => branch.ahead > 0), more: found.length - branches.length };
}

/** foldersOf(projectId): the paths attached to a project; throws when there is no such project. */
function createProjectBranches({ foldersOf, log, branchesOf = unmergedBranches, repositoryOf = git.gitCommonDir }) {
  /** { repositories: [{ path, base, branches, more }] }: each repository once, though two of its worktrees are attached. */
  return async function projectBranches(projectId) {
    const known = new Set();
    const folders = [];
    const all = foldersOf(projectId);
    const places = await Promise.all(all.map((folder) => repositoryOf(folder).then((dir) => fsp.realpath(dir)).catch(() => null))); // no repository, or the folder is gone
    for (const [i, folder] of all.entries()) {
      const repository = places[i];
      if (!repository || known.has(repository)) continue;
      known.add(repository);
      folders.push(folder);
    }
    const repositories = await Promise.all(folders.map((folder) => branchesOf(folder).then((found) => ({ path: folder, ...found }), (err) => {
      log.info(`[project-branches] ${withoutFolders(err.message)}`);
      return null;
    })));
    return { repositories: repositories.filter(Boolean) };
  };
}

function registerProjectBranches({ ipcMain, ...options }) {
  const projectBranches = createProjectBranches(options);
  ipcMain.handle('project-branches', (_event, projectId) => projectBranches(projectId).catch((err) => ({ error: err.message })));
}

module.exports = { unmergedBranches, createProjectBranches, registerProjectBranches, BRANCHES_MAX };
