'use strict';
// shown-log.js: one line in main.log for each question or notice a window has shown.
//
// Without it a report such as "it asked me something and then the session was
// gone" leaves nothing to look for. The line says when, which kind, in which
// window and from which place in the code, and never what it said: that has the
// names of sessions, files and projects in it. So a page can send nothing else:
// a kind that is not in this list is not written, and the place has one form.
//
// Notifications of the system have such a line already (session-notify.js).

const KINDS = new Set([
  // Questions: something waits for the answer.
  'question', 'question before something is stopped or lost', 'question before a quit',
  // Said, with nothing to decide.
  'message', 'status line', 'status line, an error', 'notice in a file', 'notice of an update', 'notice of a limit',
]);
// The notices in the corner are named after the kind of their fault (main-faults.js).
const FAULT_KIND = /^fault notice [a-z][a-z-]{0,29}$/;
const PLACE = /^[\w-]{1,60}\.js:\d{1,6}$/;

/** The line, or null for what is none. */
function shownLine(kind, place, windowId) {
  if (typeof kind !== 'string' || !(KINDS.has(kind) || FAULT_KIND.test(kind))) return null;
  return `[shown] ${kind}${windowId == null ? '' : `, window ${windowId}`}${typeof place === 'string' && PLACE.test(place) ? `, from ${place}` : ''}`;
}

function registerShownLog({ ipcMain, log, registry }) {
  ipcMain.on('shown', (event, kind, place) => {
    const line = shownLine(kind, place, registry.windowIdOf(event));
    if (line) log.info(line);
  });
}

module.exports = { registerShownLog, shownLine };
