'use strict';
// kept-notice.js: what the user is told about sessions that go on without the app
// (kept-sessions.js), when they cannot or when they cannot be had. Every window
// shows it in its status bar (public/kept-notice.js); the settings ask for the limit.

const { endsWithStarter } = require('./windows-job');

const OWN = 'Sessions you start now end with Switchboard';

/** { text, older, isError, ms } or null. older: they can be ended from the window. */
function noticeOf(trouble) {
  if (!trouble) return null;
  const { state, count } = trouble;
  if (state === 'other-version') {
    return { text: `${count === 1 ? '1 session runs' : `${count} sessions run`} in an older version of Switchboard and cannot be shown here. ${OWN}.`, older: count, isError: false, ms: 0 };
  }
  if (state === 'in-use') return { text: `${OWN}: another Switchboard is using the part that keeps them running.`, isError: false, ms: 0 };
  if (state === 'late') return { text: `${OWN}: the part that keeps them running is not ready yet. Later ones go on.`, isError: false, ms: 20000 };
  if (state === 'no-answer') return { text: `${OWN}: the part that keeps them running does not answer. If this stays, restart the computer.`, isError: true, ms: 0 };
  return { text: `${OWN}: the part that keeps them running could not be started. The log file says why.`, isError: true, ms: 0 };
}

/** ask: windows-job.js endsWithStarter */
function createKeptNotice({ ipcMain, registry, kept, ask = endsWithStarter }) {
  let limit = null; // the answer stays the same for the life of the app
  ipcMain.handle('kept-notice', () => noticeOf(kept.trouble()));
  ipcMain.handle('kept-end-older', () => kept.endOlder());
  ipcMain.handle('kept-end-with-starter', () => (limit ||= ask()));
  return { changed: () => registry.broadcast('kept-notice', noticeOf(kept.trouble())) };
}

module.exports = { createKeptNotice, noticeOf };
