'use strict';

// The folders and the environment of a smoke run. Everything the app or a
// session could write to is in one temporary folder, and refuseFolders says no
// when one of them would be a real one. Pure, but for the last function.

const os = require('os');
const path = require('path');

const pathsOf = (platform) => (platform === 'win32' ? path.win32 : path.posix);

/** Where the real data is: `bases` are shared folders, `data` belongs to the app or to Claude Code. */
function realFolders(env, homes, platform = process.platform) {
  const p = pathsOf(platform);
  const known = [...new Set([...homes, env.HOME, env.USERPROFILE].filter(Boolean))];
  const config = platform === 'win32'
    ? [env.APPDATA, env.LOCALAPPDATA, ...known.flatMap((h) => [p.join(h, 'AppData', 'Roaming'), p.join(h, 'AppData', 'Local')])]
    : [env.XDG_CONFIG_HOME, ...known.map((h) => p.join(h, '.config'))];
  const bases = [...known, ...config.filter(Boolean)];
  const data = [
    env.CLAUDE_CONFIG_DIR, env.SWITCHBOARD_DATA_DIR,
    ...known.flatMap((h) => [p.join(h, '.claude'), p.join(h, '.switchboard')]),
    ...config.filter(Boolean).flatMap((c) => [p.join(c, 'switchboard'), p.join(c, 'Switchboard'), p.join(c, 'claude-ctx')]),
  ].filter(Boolean);
  return { bases, data };
}

/**
 * Why the run may not use these folders, or null.
 * Being inside a base is fine: on Windows the temporary folder is in the home.
 */
function refuseFolders(root, folders, real, platform = process.platform) {
  const p = pathsOf(platform);
  const clean = (dir) => (platform === 'win32' ? p.resolve(dir).toLowerCase() : p.resolve(dir));
  const contains = (parent, child) => {
    const rel = p.relative(clean(parent), clean(child));
    return rel === '' || (rel !== '..' && !rel.startsWith('..' + p.sep) && !p.isAbsolute(rel));
  };
  for (const [name, dir] of Object.entries({ root, ...folders })) {
    if (!dir || !p.isAbsolute(dir)) return `${name} is not an absolute path`;
    if (name !== 'root' && (!contains(root, dir) || contains(dir, root))) return `${name} is not inside the temporary folder`;
    for (const base of real.bases) if (contains(dir, base)) return `${name} would be or hold a real folder: ${base}`;
    for (const own of real.data) if (contains(dir, own) || contains(own, dir)) return `${name} overlaps real data: ${own}`;
  }
  return null;
}

// What must not reach the app: a real login, a real data folder, a switch that
// changes how Electron, Node, git or the shell starts.
const DROPPED = /^(AI_AGENT|ANTHROPIC_.*|CLAUDE.*|SWITCHBOARD_.*|ELECTRON_.*|FORCE_UPDATER|NODE_OPTIONS|GIT_.*|BASH_ENV|ENV|ZDOTDIR|XDG_(CONFIG|DATA|CACHE|STATE)_HOME|HOME|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|SHELL|PATH)$/i;

/** pathDirs: the PATH of the run, the stand-in's folder first. */
function smokeEnv(env, { home, data, pathDirs }, platform = process.platform) {
  const p = pathsOf(platform);
  // Windows calls it Path, and a second key in another case would win or lose at random.
  const out = Object.fromEntries(Object.entries(env).filter(([key]) => !DROPPED.test(key)));
  Object.assign(out, { HOME: home, USERPROFILE: home, SWITCHBOARD_DATA_DIR: data, PATH: pathDirs.join(p.delimiter) });
  if (platform === 'win32') {
    Object.assign(out, { APPDATA: p.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: p.join(home, 'AppData', 'Local') });
  } else {
    out.SHELL = '/bin/bash'; // its login file is the one the run writes
  }
  return out;
}

/** The homes of this account: the environment's, and the system's own record of it. */
const accountHomes = () => [os.homedir(), os.userInfo().homedir];

module.exports = { realFolders, refuseFolders, smokeEnv, accountHomes };
