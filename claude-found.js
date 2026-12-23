'use strict';
// Whether a session would find the program claude. For the page before the
// first session (public/first-start.js): without this, the first thing a new
// user reads is an error in a terminal.
//
// The program itself is never started. On Windows the launch plan looks through
// PATH. Elsewhere only the login shell knows its PATH, so it is asked, once, when
// a page has no session to show.

const ASK = 'command -v claude >/dev/null 2>&1';
const TIMEOUT_MS = 8000;

/**
 * plan(shellCommand): the launch plan of a session (launch-plan.js), for a child process.
 * Resolves true or false, or null when nobody could say. A null must not be shown as "not installed".
 */
function findClaude({ plan, env, platform = process.platform, execFile = require('./spawn-off-main').execFile }) {
  return new Promise((resolve) => {
    let found;
    try { found = plan(ASK); } catch { resolve(null); return; }
    if (found.how === 'none') { resolve(false); return; }
    if (platform === 'win32') { resolve(true); return; }
    // Only these know "command -v".
    if (!/(?:^|\/)(?:ba|z|da|k)?sh$|(?:^|\/)fish$/.test(found.file)) { resolve(null); return; }
    // A session of its own: an interactive shell would take the terminal the app was started from.
    execFile(found.file, found.args, { env, timeout: TIMEOUT_MS, detached: true }, (err) => {
      // "command -v" ends with 1 when there is none, dash with 127. Anything else is a shell that failed.
      resolve(!err ? true : err.code === 1 || err.code === 127 ? false : null);
    });
  });
}

module.exports = { findClaude };
