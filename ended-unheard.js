'use strict';
// ended-unheard.js: the sessions that ended while nobody in their window could hear of it.
//
// A page is told when a session ends, and shows its last text with the reason below. One that
// crashed, hung or was still loading did not hear that. The next page asks for the sessions that
// run, and this one was simply gone from the window, with all it had printed. So each end is kept
// here until a page says that it has it, or the window closes. The next page is given the rest, and
// says so too: it can crash as well before it has shown them.
//
//   note(windowId, ids, session, { exitCode, signal })   it has ended. ids: all that the page can know it by, the newest first
//   heard(windowId, id)     the page shows its end
//   runs(id)                it runs again, in whatever window: no page is to say that it has ended
//   has(windowId)           there are some
//   list(windowId)          [{ sessionId, projectPath, type, history, lines, exitCode, signal }], for showEndedAway() in public/app.js
//   windowGone(windowId)

/** lastOf(session): its text, { history, rows } (session-handover.js). Here rows are `lines`: at a start `rows` is a height (kept-return.js). */
function createEndedUnheard({ lastOf }) {
  let ends = []; // { windowId, ids, session, exitCode, signal }, oldest first

  function takeOut(isIt) {
    const found = ends.filter(isIt);
    if (found.length) ends = ends.filter((one) => !found.includes(one));
    return found;
  }

  return {
    note(windowId, ids, session, { exitCode, signal }) {
      if (windowId != null) ends.push({ windowId, ids, session, exitCode, signal });
    },
    heard(windowId, id) { takeOut((one) => one.windowId === windowId && one.ids.includes(id)); },
    runs(id) { takeOut((one) => one.ids[0] === id); }, // under an earlier id it can be another conversation
    has: (windowId) => ends.some((one) => one.windowId === windowId),
    list: (windowId) => ends.filter((one) => one.windowId === windowId).map(({ ids, session, exitCode, signal }) => {
      const { history, rows: lines } = lastOf(session);
      return { sessionId: ids[0], projectPath: session.projectPath, type: session.isPlainTerminal ? 'terminal' : undefined, history, ...(lines && { lines }), exitCode, signal };
    }),
    windowGone(windowId) { takeOut((one) => one.windowId === windowId); },
  };
}

module.exports = { createEndedUnheard };
