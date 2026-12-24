// undo-list.js: every Undo that was offered can still be pressed after its line in the
// status bar is gone, or another line took its place: the quick switcher lists them, the
// newest first ("Undo: Archived ..."), for whoever types undo, or a word like it. Nothing of it is on the screen before somebody types there.
//
//   UndoList.add({ text, run, still, one, main })   something was done that run() takes back; answers what drop() takes
//       still()   whether there is anything left to take back, asked when the list is shown; without it: always
//       one       only the newest with this word is kept (run() goes on to the one before it itself)
//       main      the number main keeps the way back under (project-undo.js). Only such a one outlives a reload
//   UndoList.drop(entry)     it was taken back where it was offered
//   UndoList.actions()       for the quick switcher (switcher-actions.js)
//
// Of this window, and until it closes. What is offered in the status bar comes here by itself (status-note.js).
//
// Looks up when it is called: formatDate (utils.js), undoRemoved (project-undo.js).
(function () {
  'use strict';

  const MOST = 20;       // main keeps more, for all windows (projects.js)
  // Its text has any word: a deleted task "Stats" would else be the first hit for "stats", and Enter would bring it back.
  const ASKED = 'undo take back restore revert bring back';
  const KEY = 'undoList';

  let entries = [];      // the newest last

  function keep() {
    const lasting = entries.filter(({ main }) => main).map(({ text, main, at }) => ({ text, main, at }));
    try { sessionStorage.setItem(KEY, JSON.stringify(lasting)); } catch { /* then it does not outlive a reload */ }
  }

  function start() {
    let stored = null;
    try { stored = JSON.parse(sessionStorage.getItem(KEY)); } catch { /* none */ }
    for (const { text, main, at } of Array.isArray(stored) ? stored : []) {
      if (typeof text === 'string' && typeof main === 'string') entries.push({ text, main, at, run: () => undoRemoved(main, text) });
    }
  }

  function add({ text, run, still = null, one = null, main = null }) {
    const entry = { text, run, still, one, main, at: Date.now(), taken: null };
    entries = [...entries.filter((other) => !one || other.one !== one), entry].slice(-MOST);
    keep();
    return entry;
  }

  function drop(entry) {
    if (!entries.includes(entry)) return;
    entries = entries.filter((other) => other !== entry);
    keep();
  }

  function take(entry) {
    if (!entries.includes(entry)) return undefined; // pressed in the status bar while the switcher was open
    drop(entry);
    entry.taken?.(); // its line, if that is still there
    return entry.run();
  }

  function actions() {
    return entries.filter(({ still }) => !still || still()).reverse().map((entry, i) => ({
      id: `undo-${i}`, name: `Undo: ${entry.text}`, where: formatDate(new Date(entry.at)), also: ASKED, asked: ASKED, run: () => take(entry),
    }));
  }

  start();
  const api = { add, drop, actions };
  if (typeof window !== 'undefined') window.UndoList = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
