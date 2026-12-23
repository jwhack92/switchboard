'use strict';

// Puts the stand-in where the app looks for claude, and proves that it is what
// a session would start. The proof asks the app's own launch plan, in the
// environment the app gets: a login shell can put another folder first in PATH.

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const isWindows = process.platform === 'win32';
const slashes = (file) => file.replace(/\\/g, '/');
const shQuote = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

/** bin has to be a folder `name` directly in the home: the login file names it from there. */
function writeStandin({ home, bin, runDir, word, program = path.join(__dirname, 'claude-standin.js') }) {
  const command = [process.execPath, program, runDir, word];
  fs.writeFileSync(path.join(bin, 'claude'), `#!/bin/sh\nexec ${command.map((c) => shQuote(slashes(c))).join(' ')} "$@"\n`, { mode: 0o755 });
  if (isWindows) fs.writeFileSync(path.join(bin, 'claude.cmd'), `@echo off\r\n${command.map((c) => `"${c}"`).join(' ')} %*\r\n`);
  // /etc/profile sets PATH anew on many systems; this file is read after it.
  fs.writeFileSync(path.join(home, '.bash_profile'), `export PATH="$HOME/${path.basename(bin)}:$PATH"\n`);
}

/** The PATH of the run: the stand-in first, and no folder that has a claude of its own, unless git is there too. */
function pathDirs(pathValue, bin) {
  const has = (dir, name) => ['', '.exe', '.cmd', '.bat', '.com'].some((ext) => fs.existsSync(path.join(dir, name + ext)));
  return [bin, ...String(pathValue || '').split(path.delimiter).filter((dir) => dir && (!has(dir, 'claude') || has(dir, 'git')))];
}

/** Throws unless `claude` is the stand-in. It is only looked up first: a wrong one is never run. appDir: the app's folder. */
function proveStandin({ env, bin, word, appDir = path.join(__dirname, '..', '..') }) {
  const ask = (what) => {
    const run = spawnSync(process.execPath, [__filename, what, appDir], {
      // Its own session: an interactive shell would otherwise take the terminal from this run.
      env, encoding: 'utf8', timeout: 20000, detached: !isWindows, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (run.error) throw new Error(`the check of the claude program did not run: ${run.error.message}`);
    return run.stdout + run.stderr;
  };
  const clean = (file) => { const real = slashes(fs.realpathSync.native(file)); return isWindows ? real.toLowerCase() : real; };
  const found = /^claude is (.+)$/m.exec(ask('where'));
  const foundFile = found && found[1].trim();
  if (!foundFile || !fs.existsSync(foundFile) || clean(foundFile) !== clean(path.join(bin, 'claude'))) {
    throw new Error(`a session would not start the stand-in but: ${foundFile || 'nothing that can be found'}`);
  }
  if (!ask('run').includes(`stand-in ${word}`)) throw new Error('the stand-in was found but did not answer');
}

// Runs in the environment of the app, with the app's own modules.
function asTheAppWould(what, appDir) {
  const { buildPtyEnv } = require(path.join(appDir, 'pty-env'));
  const { windowsEnvFacts, resolveShell } = require(path.join(appDir, 'shell-profiles'));
  const { planLaunch } = require(path.join(appDir, 'launch-plan'));
  const facts = windowsEnvFacts();
  const env = buildPtyEnv(process.env, process.platform, facts);
  const where = isWindows ? 'echo "claude is $(cygpath -m "$(command -v claude)")"' : 'echo "claude is $(command -v claude)"';
  const plan = planLaunch({
    platform: process.platform, fs, gitBash: facts && facts.git, binary: 'claude', args: ['--smoke-proof'],
    profile: resolveShell('auto'), env, target: 'child', shellCommand: what === 'where' ? where : undefined,
  });
  // A claude.exe that would be started directly is not the stand-in.
  if (plan.how !== 'shell') { console.log(`claude is ${plan.file}`); return; }
  spawnSync(plan.file, plan.args, { env, stdio: 'inherit', timeout: 15000, windowsHide: true });
}

module.exports = { writeStandin, pathDirs, proveStandin };

if (require.main === module) asTheAppWould(process.argv[2], process.argv[3]);
