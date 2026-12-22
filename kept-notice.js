'use strict';
// kept-notice.js: what the user is told about sessions that go on without the app
// (kept-sessions.js), when they cannot or when they cannot be had. Every window
// shows it in its status bar (public/kept-notice.js); the settings ask for the limit.

const { endsWithStarter } = require('./windows-job');

const OWN = 'Sessions you start now end with Switchboard';

/**
 * { text, older, isError, ms } or null. older: they can be ended from the window.
 * held: so many sessions of before may still run out of reach (session-restore.js)
 */
function noticeOf(trouble, held = 0) {
  if (!trouble) return null;
  const { state, count, isOn = true } = trouble;
  if (state === 'other-version') {
    return { text: `${count === 1 ? '1 session runs' : `${count} sessions run`} in an older version of Switchboard and cannot be shown here. ${OWN}.`, older: count, isError: false, ms: 0 };
  }
  if (state === 'in-use') return { text: `${OWN}: another Switchboard is using the part that keeps them running.`, isError: false, ms: 0 };
  if (state === 'late') return { text: `${OWN}: the part that keeps them running is not ready yet. Later ones go on.`, isError: false, ms: 20000 };
  if (state === 'no-answer') {
    if (!isOn && !held) return null;
    const before = held ? ` ${held === 1 ? '1 session' : `${held} sessions`} from last time may still run in it.` : '';
    return { text: `${isOn ? `${OWN}: the` : 'The'} part that keeps ${isOn ? 'them' : 'sessions'} running does not answer.${before} If this stays, restart the computer.`, isError: true, ms: 0 };
  }
  return { text: `${OWN}: the part that keeps them running could not be started. The log file says why.`, isError: true, ms: 0 };
}

/** ask: windows-job.js endsWithStarter */
function createKeptNotice({ ipcMain, registry, kept, held = () => 0, ask = endsWithStarter }) {
  let limit = null; // the answer stays the same for the life of the app
  const now = () => noticeOf(kept.trouble(), held());
  ipcMain.handle('kept-notice', now);
  ipcMain.handle('kept-end-older', () => kept.endOlder());
  ipcMain.handle('kept-end-with-starter', () => (limit ||= ask()));
  return { changed: () => registry.broadcast('kept-notice', now()) };
}

module.exports = { createKeptNotice, noticeOf };
