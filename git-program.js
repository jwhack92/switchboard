// git-program.js: which program git.js starts, and what it hands to it.
//
// On Windows a program named without a path is looked for in the child's
// working folder before PATH, and for a git call that folder is the
// repository. So git is started by its full path, taken from the absolute
// entries of PATH.
//
// What PATH gives there is mostly the small starter of Git for Windows
// (cmd\git.exe or bin\git.exe). It starts the real git and waits, and a time
// limit ends only the starter: the real one runs on. So the real one is
// started directly, with the variables the starter would have given it.
// Compared with Git for Windows 2.33 by what a hook or an alias then sees.

const path = require('path').win32;
const { findExecutable } = require('./launch-plan');

// The folder that holds the real git, by the build of Git for Windows. The
// starter sets MSYSTEM to the same name in capitals.
const SYSTEMS = ['mingw64', 'clangarm64', 'mingw32'];

/** The name a variable has in env: Windows does not tell "Path" from "PATH", an object does. */
const nameIn = (env, name) => Object.keys(env).find(key => key.toUpperCase() === name) || name;

function isFolder(folder, fs) {
  try { return fs.statSync(folder).isDirectory(); } catch { return false; }
}

/** HOME as the starter sets it, and the real git too. Undefined when nothing says where it is. */
function homeOf(env, fs) {
  const value = (name) => env[nameIn(env, name)];
  if (value('HOME') !== undefined) return value('HOME');
  const roaming = value('HOMEPATH') && (value('HOMEDRIVE') || '') + value('HOMEPATH');
  return roaming && isFolder(roaming, fs) ? roaming : value('USERPROFILE');
}

function starterVars(root, system, env, fs) {
  const home = homeOf(env, fs);
  const pathName = nameIn(env, 'PATH');
  const plink = nameIn(env, 'PLINK_PROTOCOL');
  const folders = [path.join(root, system, 'bin'), path.join(root, 'usr', 'bin'), ...(home ? [path.join(home, 'bin')] : [])];
  return {
    ...(home === undefined ? {} : { [nameIn(env, 'HOME')]: home }),
    // Set even when it is there: from a Git Bash of another build it would
    // keep the real git from finding its own programs.
    [nameIn(env, 'MSYSTEM')]: system.toUpperCase(),
    [plink]: env[plink] === undefined ? 'ssh' : env[plink],
    [pathName]: [...folders, env[pathName]].join(';'),
  };
}

/**
 * { file, vars }: the program for git and the variables to set for it. Null
 * when PATH has none.
 */
function findGit({ platform = process.platform, env = process.env, fs = require('fs') } = {}) {
  if (platform !== 'win32') return { file: 'git', vars: {} };
  // Only what can be started without a shell.
  const found = findExecutable('git', { PATH: env[nameIn(env, 'PATH')], PATHEXT: '.COM;.EXE' }, fs);
  if (!found) return null;
  const folder = path.dirname(found.path);
  if (/^git\.exe$/i.test(path.basename(found.path)) && /^(?:cmd|bin)$/i.test(path.basename(folder))) {
    const root = path.dirname(folder);
    for (const system of SYSTEMS) {
      const file = path.join(root, system, 'bin', 'git.exe');
      if (fs.existsSync(file)) return { file, vars: starterVars(root, system, env, fs) };
    }
  }
  return { file: found.path, vars: {} };
}

module.exports = { findGit };
