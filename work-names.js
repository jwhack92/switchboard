'use strict';
// work-names.js: what the row of a running session is called when the row stands
// for work that went on in it (public/session-chains.js). Main would name it by
// itself alone, "Fix the lamp 3", and the list says "Fix the lamp".
//
// A page tells it: only there is known which numbers the app counted up
// (public/continue-name.js). Each message has all of them, so the last one counts.

const MOST = 500;
const LONGEST = 2000;

function createWorkNames({ ipcMain }) {
  let names = new Map();
  ipcMain.on('work-names', (_event, told) => {
    if (!told || typeof told !== 'object') return;
    names = new Map(Object.entries(told).slice(0, MOST)
      .filter(([, name]) => typeof name === 'string' && name)
      .map(([id, name]) => [id, name.slice(0, LONGEST)]));
  });
  return {
    /** The name of the work, or '' when the session is called what it is called alone. */
    of: (id) => names.get(id) || '',
  };
}

module.exports = { createWorkNames };
