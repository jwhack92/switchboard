// Works out the folders a relative file reference is looked up in. The window
// names a session (and, for a file in the viewer, that file); main decides the
// folders, so a relative name cannot widen what the window can reach.
//
// Every lookup is passed in, so this runs in Node without Electron.

const os = require('node:os');
const path = require('node:path');
const { isLocalFolder } = require('./terminal-file-links');
const folderAccess = require('./folder-access');
const { walkSkips } = require('./workers/index-file-names');

const TAIL_STEPS = [64 * 1024, 256 * 1024, 1024 * 1024];
const MAX_FOLDERS = 8;
const MAX_ROOTS = 32;
const MAX_INDEX_ROOTS = 4;
const MAX_GIT_LEVELS = 40;
const MAX_WORKTREES = 24;
const RECENT_PROJECTS = 12;
const CACHED_TRANSCRIPTS = 64;
// Together, for everything one call asks the disk: a mapped drive that is gone
// answers after a minute or not at all.
const DEADLINE_MS = 750;

function createSessionFolders({
  projectsDir, plansDir, platform = process.platform, fsp = folderAccess.fsp, home = os.homedir(), deadlineMs = DEADLINE_MS,
  getCachedFolder = () => null, getCachedSession = () => null,
  resolveLiveSession = id => ({ id, session: null }),
  getSessionProjectId = () => null, sessionProjectFolders = () => [],
  getProjectPathsBySlug = () => [], getFolderProjectPath = () => null, getRecentProjectPaths = () => [],
}) {
  const paths = platform === 'win32' ? path.win32 : path.posix;
  const cwdCache = new Map();
  const gitWalks = new Map(); // folder -> the walk that is under way

  // `within(work)` is null when the call's time is up; `late` says it ever was.
  function timeLimit() {
    let timer;
    const limit = {
      late: false,
      within: work => (limit.late ? Promise.resolve(null) : Promise.race([work(), expired])),
      stop() { clearTimeout(timer); },
    };
    const expired = new Promise(resolve => {
      timer = setTimeout(() => { limit.late = true; resolve(null); }, deadlineMs);
    });
    return limit;
  }

  async function limited(work) {
    const limit = timeLimit();
    try { return await work(limit); } finally { limit.stop(); }
  }

  // One failing lookup costs its own folders, not the whole answer.
  const safe = (lookup, fallback = null) => {
    try { return lookup() ?? fallback; } catch { return fallback; }
  };
  const local = folder => (isLocalFolder(folder, platform) ? paths.resolve(folder) : null);

  function collector(limit) {
    const list = [];
    const seen = new Set();
    return {
      list,
      add(folder, label) {
        const resolved = local(folder);
        if (!resolved || list.length >= limit) return;
        const key = platform === 'win32' ? resolved.toLowerCase() : resolved;
        if (seen.has(key)) return;
        seen.add(key);
        list.push({ path: resolved, label });
      },
    };
  }

  // The session as it lives now: a fork or a plan-accept moves it to a new id.
  function locate(sessionId) {
    if (typeof sessionId !== 'string' || !/^[\w-]+$/.test(sessionId)) return null;
    const live = safe(() => resolveLiveSession(sessionId), { id: sessionId, session: null });
    const id = live.session?.realSessionId || live.id;
    const folder = safe(() => getCachedFolder(id)) || live.session?.projectFolder || null;
    return { id, session: live.session, folder };
  }

  function cwdOfLine(line) {
    if (!line.includes('"cwd"')) return null;
    try {
      const entry = JSON.parse(line);
      return typeof entry?.cwd === 'string' && !entry.isSidechain ? entry.cwd : null;
    } catch { return null; }
  }

  async function readTailCwd(file, size) {
    const handle = await fsp.open(file, 'r');
    try {
      for (const step of TAIL_STEPS) {
        const start = Math.max(0, size - step);
        const buffer = Buffer.alloc(size - start);
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, start);
        const lines = buffer.toString('utf8', 0, bytesRead).split('\n');
        if (start > 0) lines.shift();
        for (let i = lines.length - 1; i >= 0; i--) {
          const cwd = cwdOfLine(lines[i]);
          if (cwd) return cwd;
        }
        if (start === 0) break;
      }
      return null;
    } finally {
      await handle.close();
    }
  }

  /** The folder the session was last working in, from the end of its transcript. */
  async function latestCwd(sessionId) {
    const found = locate(sessionId);
    if (!found?.folder) return null;
    const file = path.join(projectsDir, found.folder, `${found.id}.jsonl`);
    try {
      const { size, mtimeMs } = await fsp.stat(file);
      let cached = cwdCache.get(file);
      if (!cached || cached.size !== size || cached.mtimeMs !== mtimeMs) {
        cached = { size, mtimeMs, cwd: local(await readTailCwd(file, size)) };
        cwdCache.set(file, cached);
        if (cwdCache.size > CACHED_TRANSCRIPTS) cwdCache.delete(cwdCache.keys().next().value);
      }
      return cached.cwd;
    } catch { return null; }
  }

  // One walk per folder at a time: each stat a dead drive never answers holds a
  // thread that every other file operation shares.
  function gitRoot(folder) {
    if (!folder) return Promise.resolve(null);
    if (!gitWalks.has(folder)) gitWalks.set(folder, walkToGitRoot(folder).finally(() => gitWalks.delete(folder)));
    return gitWalks.get(folder);
  }

  // A `.git` folder, or the file a worktree has in its place.
  async function walkToGitRoot(folder) {
    let dir = folder;
    for (let level = 0; dir && level < MAX_GIT_LEVELS; level++) {
      try {
        await fsp.stat(paths.join(dir, '.git'));
        return dir;
      } catch {}
      const parent = paths.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
    return null;
  }

  /**
   * The other worktrees of the repository `root` belongs to, as `[{ path, label }]`,
   * the last used first. Read from the files git keeps; git itself is not started.
   */
  async function otherWorktrees(root) {
    if (!root) return [];
    const read = async file => (await fsp.readFile(file, 'utf8')).trim();
    let shared = paths.join(root, '.git');
    try {
      const link = (await fsp.stat(shared)).isFile() ? /^gitdir: (.+)$/m.exec(await read(shared))?.[1] : null;
      // <repository>/.git/worktrees/<name>. A submodule's points elsewhere.
      if (link) {
        const own = paths.resolve(root, link);
        // Somebody else may have written the link: another computer is not asked.
        if (!isLocalFolder(own, platform)) return [];
        if (paths.basename(paths.dirname(own)) !== 'worktrees') return [];
        shared = paths.dirname(paths.dirname(own));
      }
    } catch { return []; }
    const names = await fsp.readdir(paths.join(shared, 'worktrees')).catch(() => []);
    const found = await Promise.all(names.slice(0, 200).map(async name => {
      const own = paths.join(shared, 'worktrees', name);
      try {
        // `gitdir` names the .git file in the worktree; `index` changes with every use.
        const tree = local(paths.dirname(paths.resolve(own, await read(paths.join(own, 'gitdir')))));
        const used = await fsp.stat(paths.join(own, 'index')).then(stat => stat.mtimeMs, () => 0);
        return tree && { path: tree, label: `Worktree ${name}`, used };
      } catch { return null; }
    }));
    const main = paths.basename(shared) === '.git' ? local(paths.dirname(shared)) : null;
    const same = folder => (platform === 'win32' ? folder.toLowerCase() : folder);
    return [...(main ? [{ path: main, label: 'Main worktree', used: Infinity }] : []),
      ...found.filter(Boolean).sort((a, b) => b.used - a.used)]
      .filter(tree => same(tree.path) !== same(paths.resolve(root)))
      .slice(0, MAX_WORKTREES).map(({ path: tree, label }) => ({ path: tree, label }));
  }

  async function sessionParts(found, hint, limit) {
    const launch = found
      ? local(found.session?.projectPath) || local(safe(() => getCachedSession(found.id))?.projectPath)
      : null;
    const current = local(hint) || (found ? await limit.within(() => latestCwd(found.id)) : null);
    const root = await limit.within(() => gitRoot(current || launch));
    const projectId = found ? safe(() => getSessionProjectId(found.id)) : null;
    const project = found ? safe(() => sessionProjectFolders({ projectId, cwd: current || launch }), []) : [];
    return { current, launch, root, project };
  }

  const addProject = (list, project) => project.forEach((folder, index) =>
    list.add(folder, index === 0 ? 'Project folder' : 'Attached folder'));

  const within = (parent, file) => {
    const relative = parent ? paths.relative(parent, file) : '';
    return relative && !relative.startsWith('..') && !paths.isAbsolute(relative) ? relative : null;
  };

  // The project a plan or a note belongs to, when its place or name says so.
  function ownersOf(file) {
    if (within(plansDir, file)) {
      const slug = paths.basename(file, paths.extname(file));
      return safe(() => getProjectPathsBySlug(slug), []).map(local).filter(Boolean);
    }
    const note = within(projectsDir, file)?.split(/[/\\]/);
    if (!note || note.length < 2) return [];
    return [local(safe(() => getFolderProjectPath(note[0])))].filter(Boolean);
  }

  // Whether `folder` is `parent` or lies in it.
  const holds = (parent, folder) => {
    const relative = paths.relative(parent, folder);
    return relative !== '..' && !relative.startsWith(`..${paths.sep}`) && !paths.isAbsolute(relative);
  };

  // Walking a whole drive or the home folder would find other projects' files.
  const indexable = folder => {
    const userHome = local(home);
    return !!folder && paths.dirname(folder) !== folder && !(userHome && holds(folder, userHome));
  };

  // The trees bare names are looked up in: none twice, so a folder inside
  // another counts only where the outer walk would not reach it.
  function indexRootsOf(candidates) {
    const covers = (outer, inner) => holds(outer.path, inner.path)
      && (!paths.relative(outer.path, inner.path) || !walkSkips(outer.path, inner.path, platform));
    let kept = [];
    for (const candidate of candidates) {
      const folder = local(candidate.path);
      const root = { path: folder, label: candidate.label };
      if (!indexable(folder) || kept.some(other => covers(other, root))) continue;
      const at = kept.findIndex(other => covers(root, other));
      kept = kept.filter(other => !covers(root, other));
      kept.splice(at < 0 ? kept.length : at, 0, root);
    }
    return kept.slice(0, MAX_INDEX_ROOTS);
  }

  /** `{ bases, guesses, indexRoots, worktrees, fromDir, rootDir, mode, incomplete? }` for resolveFileReferences. */
  const forContext = context => limited(limit => foldersFor(context, limit));

  async function foldersFor(context, limit) {
    const source = context && typeof context === 'object' && !Array.isArray(context) ? context : {};
    const text = key => (typeof source[key] === 'string' && source[key] ? source[key] : null);
    const fromFile = local(text('fromFile'));
    const found = locate(text('sessionId'));
    const bases = collector(MAX_FOLDERS);
    const guesses = collector(RECENT_PROJECTS);

    let fromDir;
    let fromRoot = null;
    let owners = [];
    let ownerRoot = null;
    const trees = [];
    // A plan or a note lives under ~/.claude, whose own root says nothing about
    // where its `/docs/x.md` points.
    const stored = !!fromFile && !!(within(plansDir, fromFile) || within(projectsDir, fromFile));
    if (fromFile) {
      fromDir = paths.dirname(fromFile);
      fromRoot = await limit.within(() => gitRoot(fromDir));
      bases.add(fromDir, 'Beside the file');
      bases.add(fromRoot, 'Repository of the file');
      owners = ownersOf(fromFile);
      if (!stored) trees.push({ path: fromRoot, label: 'Repository of the file' });
      for (const owner of owners) {
        const root = await limit.within(() => gitRoot(owner));
        ownerRoot ||= root;
        bases.add(owner, 'Project of the file');
        bases.add(root, 'Repository root');
        trees.push({ path: root || owner, label: 'Project of the file' });
      }
    }

    const { current, launch, root, project } = await sessionParts(found, text('cwd'), limit);
    bases.add(current, 'Current folder');
    bases.add(launch, 'Launch folder');
    bases.add(root, 'Repository root');
    addProject(bases, project);

    // The current folder's repository, or the folder where that is not one to index.
    trees.push(root && root !== current && indexable(root) ? { path: root, label: 'Repository root' }
      : { path: current, label: 'Current folder' });
    trees.push({ path: launch, label: 'Launch folder' });
    project.forEach((folder, index) => trees.push({ path: folder, label: index === 0 ? 'Project folder' : 'Attached folder' }));

    if (fromFile && !found && !owners.length) {
      for (const folder of safe(() => getRecentProjectPaths(), [])) guesses.add(folder, 'Recent project');
    }

    const worktrees = await limit.within(() => otherWorktrees(root || fromRoot)) || [];
    const rootDir = (stored ? null : fromRoot) || ownerRoot || owners[0] || root || current || launch || fromDir;

    return { bases: bases.list, guesses: guesses.list, indexRoots: indexRootsOf(trees), ...(worktrees.length ? { worktrees } : {}), fromDir, rootDir: rootDir || undefined,
      mode: source.mode === 'link' ? 'link' : undefined, ...(limit.late ? { incomplete: true } : {}) };
  }

  /** The folders a session's files are expected under, as `[{ path, label }]`. */
  async function rootsFor(sessionId) {
    const found = locate(sessionId);
    if (!found) return [];
    const { launch, root, project } = await limited(limit => sessionParts(found, null, limit));
    const roots = collector(MAX_ROOTS);
    roots.add(launch, 'Launch folder');
    roots.add(root, 'Repository root');
    addProject(roots, project);
    return roots.list;
  }

  return { latestCwd, forContext, rootsFor };
}

module.exports = { createSessionFolders };
