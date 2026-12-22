'use strict';
// ipc-named.js: questions of a page that are about one session, one setting, one folder or one
// file. When a page has none, SQLite or path.resolve threw, and the page got the inside of that
// as its answer. One place looks for all of them, before the handler is called.
//
// main.js loads this file after its reloader line: a change here needs an app restart.

// No path on Windows is longer, and no id or name of a setting comes near it.
const LONGEST = 32767;

const NOT_NAMED = 'It was not said which one.';
const refused = () => ({ ok: false, error: NOT_NAMED });

/** channel -> its answer when the first thing that is asked with names nothing. */
const ANSWERS = {
  'toggle-star': refused,
  'rename-session': refused,
  'archive-session': refused,
  'read-session-jsonl': refused,
  'get-session-last-message': refused,
  'list-session-agents': () => [],
  'read-session-agent': refused,
  'get-setting': () => null,
  'set-setting': refused,
  'set-project-star': () => null,
  'move-project': () => null,
  'create-schedule-session': refused,
  'watch-file': refused,
  'unwatch-file': refused,
  'list-project-tasks': () => ({ tasks: [], error: null, hasTaskFile: false }),
};

const isName = (value) => typeof value === 'string' && value !== '' && value.length <= LONGEST;

/** From here on every handler for one of these channels is only called with a name. */
function wrapIpc(ipcMain) {
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => {
    const answer = Object.hasOwn(ANSWERS, channel) ? ANSWERS[channel] : null;
    return handle(channel, answer ? (event, first, ...rest) => (isName(first) ? handler(event, first, ...rest) : answer()) : handler);
  };
}

module.exports = { wrapIpc, ANSWERS };
