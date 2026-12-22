// git-lfs-store.js: a look at a file with Git LFS leaves no copy of it.
//
// To compare a changed file Git LFS makes its pointer, and stores the whole
// file on the way. In the repository's own store every version that was on disk
// during a look would stay until "git lfs prune". So a command that reads the
// files on disk gets a store of its own, which goes when the command has ended.
// One for each: two that store the same file at once get in each other's way,
// and the counted lines were then missing now and then.
//
// It is in the temp folder, not in .git: git-graph-watch.js watches that one.
// mkdtemp makes it readable for this user only, as the files in it may be
// private. Git LFS makes the folders in it only when it stores something, so
// everywhere else this costs an empty folder.

const fsp = require('fs/promises');
const os = require('os');
const path = require('path');

const READS_FILES = new Set(['status', 'diff']);

/** Calls run(args) for a git argv without the options that go before all others, and gives its answer. */
async function withOwnStore(args, run) {
  // The options before a command are "-c" and its value here.
  let at = 0;
  while (args[at] === '-c') at += 2;
  if (!READS_FILES.has(args[at])) return run(args);
  const made = await fsp.mkdtemp(path.join(os.tmpdir(), 'switchboard-lfs-')).catch(() => null);
  // Not made: then a place below a file, where there can be none. Git LFS says
  // so when it wants to store something, and every other repository is fine.
  const store = made || path.join(process.execPath, 'none');
  try {
    return await run(['-c', `lfs.storage=${store.split(path.sep).join('/')}`, ...args]);
  } finally {
    // On Windows a program that is just ending can still hold a file.
    if (made) await fsp.rm(made, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
  }
}

module.exports = { withOwnStore };
