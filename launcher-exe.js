'use strict';
// launcher-exe.js: makes scripts/Switchboard.exe anew, the icon on the taskbar of a
// Switchboard that runs from a source folder on Windows.
//
// Somebody made it once with scripts/build-launcher.ps1, and git does not carry it.
// So a new version of its source, scripts/launcher.cs, would never get into it.
//
// The app looks some seconds after its start. An exe that is older than what it is
// made of is compiled as build-launcher.ps1 does it (scripts/launcher.rsp has the
// options), in a folder beside it, and renamed over the old one. Where there is no
// exe none is made: nobody wanted one. Shortcuts stay as they are.

const nodeFs = require('fs');
const path = require('path');
const { execFile } = require('./spawn-off-main');
const { tryWhileHeld } = require('./write-whole');
const { begin } = require('./unfinished');

const NAME = 'Switchboard.exe';
const MADE_OF = ['launcher.cs', 'launcher.rsp', path.join('..', 'build', 'icon.ico')];
const REFUSED_KEY = 'launcherRefused';
const COMPILE_WITHIN_MS = 60_000;

/** The compiler that every Windows has, the newest one. Null when there is none. */
async function findCompiler({ env = process.env, fs = nodeFs } = {}) {
  for (const kind of ['Framework64', 'Framework']) {
    const dir = path.join(env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', kind);
    const versions = (await fs.promises.readdir(dir).catch(() => [])).filter((name) => name.startsWith('v')).sort().reverse();
    for (const version of versions) {
      const file = path.join(dir, version, 'csc.exe');
      if (await fs.promises.access(file).then(() => true, () => false)) return file;
    }
  }
  return null;
}

/** Compiles the launcher of this scripts folder into the file `out`. An error with a number as its code is the compiler's own. */
async function compile({ scripts, out }) {
  const compiler = await findCompiler();
  if (!compiler) throw new Error('this Windows has no C# compiler');
  await new Promise((resolve, reject) => {
    execFile(compiler, [`/out:${out}`, '@launcher.rsp'], { cwd: scripts, windowsHide: true, timeout: COMPILE_WITHIN_MS },
      (err, stdout) => (err ? reject(Object.assign(new Error(String(stdout || '').trim() || err.message), { code: err.code })) : resolve()));
  });
}

/** Answers whether there is a new exe. Never throws: with the old one the app starts too. */
async function renewLauncher({ root, log, getSetting, setSetting, platform = process.platform, fs = nodeFs, build = compile }) {
  if (platform !== 'win32') return false;
  const scripts = path.join(root, 'scripts');
  const exe = path.join(scripts, NAME);
  const changedAt = (file) => fs.promises.stat(file).then(({ mtimeMs }) => mtimeMs);
  let source = '';
  let folder = null;
  let end = () => {};
  try {
    const madeAt = await changedAt(exe).catch(() => null);
    if (madeAt === null) return false;
    const newest = Math.max(...await Promise.all(MADE_OF.map((name) => changedAt(path.join(scripts, name)))));
    if (madeAt >= newest) return false;
    source = `${scripts} ${newest}`;
    if (getSetting(REFUSED_KEY) === source) return false; // the compiler would say the same again

    // A folder, so that the exe has its right name from the start: the compiler writes that into it.
    folder = `${exe}.${process.pid}.tmp`;
    end = begin([folder]);
    const made = path.join(folder, NAME);
    await fs.promises.mkdir(folder, { recursive: true });
    await build({ scripts, out: made });
    // As old as its source, and not as new as now: that can change while the compiler works.
    const at = new Date(Math.ceil(newest) + 1);
    await fs.promises.utimes(made, at, at);
    await tryWhileHeld(() => fs.promises.rename(made, exe));
    log.info(`[startup] made scripts/${NAME} anew: it was older than its source`);
    return true;
  } catch (err) {
    if (source && Number.isInteger(err.code)) setSetting(REFUSED_KEY, source);
    log.warn(`[startup] scripts/${NAME} is older than its source and could not be made anew. The old one stays:`, String(err.message).slice(0, 2000));
    return false;
  } finally {
    if (folder) await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => {});
    end();
  }
}

module.exports = { renewLauncher, findCompiler, compile, MADE_OF };
