// file-sessions.js: "Sessions that changed it…", in the menu of a file. The Changes view says it
// for what is not committed; for any other file one opened "Changed files" of one session after
// the other, for a search finds no file that was only changed and not spoken of.
//
// The answer takes the place of the menu, the last change first. A click shows that change in the
// message history: no session is started.
//
// Main reads it out of the transcripts (changed-by.js). Names come from there: showContextMenu
// writes them as text.
//
// Reads when called: showContextMenu (projects-view.js), sessionFilesName, showSessionFileEvent
// (session-files.js), formatDate (utils.js).

(function () {
  'use strict';

  const ROWS_MAX = 12;

  /** The rows for an answer of main: { sessions: [{ sessionId, ms, event, tree }], left, elsewhere, unread } or { error }. */
  function rowsOf({ sessions = [], left = 0, elsewhere = 0, unread = 0, error = '' }, { nameOf, ago, open }) {
    const none = (label, title) => ({ label, title, disabled: true });
    const some = (count, kind) => `${count} ${kind}${count === 1 ? 'session' : 'sessions'}`;
    if (error) return [none('It cannot be told', error)];
    const rows = sessions.slice(0, ROWS_MAX).map((one) => ({
      label: nameOf(one.sessionId), hint: [one.ms ? ago(one.ms) : '', one.tree && `in ${one.tree}`].filter(Boolean).join(' '),
      title: `Show this change in the message history of \u201c${nameOf(one.sessionId)}\u201d`, onClick: () => open(one),
    }));
    const more = sessions.length - rows.length;
    return [
      ...(rows.length ? rows : [none('No session is known', '')]),
      more > 0 && none(`${more} more before that`, ''),
      left > 0 && none(`Not looked at: ${some(left, 'older ')}`, 'It would take too long'),
      elsewhere > 0 && none(`Not looked at: ${some(elsewhere, '')} in other folders`, 'They ran outside the repository or folder of this file'),
      unread > 0 && none(`Not readable: ${some(unread, '')}`, 'The conversation is gone, or cannot be opened'),
      none('Not known: shell commands, former names', 'What a shell command changed is not reported, and neither is a rename'),
    ].filter(Boolean);
  }

  /** The place of a menu, also when what it was opened at is gone by then. */
  function placeOf(position) {
    const box = position.anchor?.getBoundingClientRect();
    return () => (box && !position.anchor.isConnected ? { x: box.left, y: box.bottom } : position);
  }

  async function show(filePath, place) {
    const waiting = showContextMenu([{ label: 'Looking through the sessions…', disabled: true }], place());
    const answer = await window.api.fileSessions(filePath).catch((err) => ({ error: err.message }));
    if (!waiting.isConnected) return;    // the user has closed it, or gone on
    showContextMenu(rowsOf(answer, {
      nameOf: sessionFilesName, ago: (ms) => formatDate(new Date(ms)),
      open: ({ sessionId, event }) => showSessionFileEvent(sessionId, event),
    }), place());
  }

  /** position: where the menu of the file opens, as showContextMenu takes it. */
  function item(filePath, position) {
    return { label: 'Sessions that changed it…', onClick: () => show(filePath, placeOf(position)) };
  }

  if (typeof window !== 'undefined') window.FileSessions = { item };
  if (typeof module !== 'undefined' && module.exports) module.exports = { rowsOf };
})();
