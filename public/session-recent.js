// session-recent.js: which session comes on screen when the one there goes.
//
// After a Stop, an Archive or a move to another window the pane was empty,
// with nine other sessions open in the window. Now it shows the one that was
// on screen before, as a browser does when a tab is closed.
//
// Not when a program ends by itself: the user may be typing into it at that
// moment, and the next key would go to another session.
//
// The list does not go to its row: whoever presses Stop in the list goes on there.
//
// Depends on globals: openSessions, activeSessionId, activeTab, gridViewActive,
// terminalArea (app.js), ListPlace (list-place.js), showSession (terminal-manager.js), ignoreHeldKey (quick-switcher.js)

const SessionRecent = (() => {
  let recent = []; // session ids, the newest last
  // Stopped from this window: id -> its record in openSessions then. Started again it
  // has another one, and is no longer leaving. One that another window shows has none
  // here, and its end is told only there: it would stay in the list.
  const leaving = new Map();

  function note(id) {
    recent = [...recent.filter((other) => other !== id), id].slice(-200);
  }

  function rekey(oldId, newId) {
    recent = recent.map((id) => (id === oldId ? newId : id));
    const entry = leaving.get(oldId);
    if (leaving.delete(oldId)) leaving.set(newId, entry);
  }

  function leave(id) {
    for (const [other, entry] of leaving) if (openSessions.get(other) !== entry) leaving.delete(other);
    if (openSessions.has(id)) leaving.set(id, openSessions.get(id));
  }

  /** The one shown last that is still open here, or null. Not one that was told to stop: it takes no more keys. */
  function previous(goneId, open) {
    return recent.findLast((id) => id !== goneId && open.has(id) && !open.get(id).closed && leaving.get(id) !== open.get(id)) || null;
  }

  /** Call when the pane has just become empty. Shows the previous session, and says whether there was one. */
  function fill(goneId) {
    const free = !activeSessionId && !gridViewActive && activeTab === 'sessions' && terminalArea.style.display !== 'none';
    const id = free && previous(goneId, openSessions);
    if (!id) {
      globalThis.keyboardSomewhere?.(); // the terminal that went may have had it (dialogs.js)
      return false;
    }
    ignoreHeldKey(); // the Enter that said "Stop" may still be down
    if (typeof ListPlace !== 'undefined') ListPlace.stay(id);
    const show = () => showSession(id);
    if (globalThis.CardTexts) CardTexts.byItself(show); else show();
    return true;
  }

  /** The higher, the later it was on screen here; -1 when it never was. */
  const rank = (id) => recent.lastIndexOf(id);

  return { note, rekey, rank, previous, fill, leave, wasLeft: (id) => leaving.delete(id) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SessionRecent;
