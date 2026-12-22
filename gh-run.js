'use strict';
// gh-run.js: one call of the user's own `gh` (https://cli.github.com), for what the
// user asked for with a click (pull-make.js, pull-log.js). The app reads no token.
//
// Started by its full path, without a shell and without a window, off the main
// thread, with a limit on its time and its output. It runs in the home folder, so
// that it reads nothing of a repository. It is told github.com in every call.

const os = require('os');
const { findGh, troubleOf } = require('./pull-checks-read');

const VARS = { GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', GH_NO_EXTENSION_UPDATE_NOTIFIER: '1', GH_DEBUG: '', GH_FORCE_TTY: '', NO_COLOR: '1', CLICOLOR_FORCE: '0' };
const LIMIT_MS = 30000;

/** What is wrong, and what the user can do about it. */
const WORDS = {
  none: 'gh, the program of GitHub, was not found on this computer. Install it from cli.github.com, then sign in with “gh auth login” in a terminal.',
  signedOut: 'gh is not signed in. Run “gh auth login” in a terminal.',
  old: 'This gh is too old. Install a newer one from cli.github.com.',
  many: 'GitHub says there were too many requests. Wait a while.',
  gone: 'GitHub does not let the account that gh is signed in with do this here. “gh auth status” in a terminal says which one it is.',
};

/**
 * createGh() → call(args, { input, timeout, maxBytes }) → { stdout, cut }. cut: there was more.
 * It throws an Error with kind (troubleOf in pull-checks-read.js), said (what gh printed) and timedOut.
 */
function createGh({ run = (...args) => require('./git-off-main').runGit(...args), find = findGh, home = os.homedir() } = {}) {
  return (args, { input, timeout = LIMIT_MS, maxBytes = 1024 * 1024 } = {}) => new Promise((resolve, reject) => {
    const fail = (kind, more) => reject(Object.assign(new Error(WORDS[kind] || 'gh gave no answer.'), { kind, said: '', timedOut: false, ...more }));
    const file = find();
    if (!file) { fail('none'); return; }
    run(file, args, { cwd: home, vars: VARS, timeout, maxBuffer: maxBytes, input }, (err, stdout, stderr) => {
      const cut = err?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER';
      if (!err || cut) { resolve({ stdout: String(stdout), cut }); return; }
      const said = String(stderr || '').trim();
      fail(troubleOf(err, said), { said, timedOut: !!err.killed });
    });
  });
}

module.exports = { createGh, VARS, WORDS };
