// session-recent.js: which session comes on screen when the one there goes.
//
// After a Stop, an Archive or a move to another window the pane was empty,
// with nine other sessions open in the window. Now it shows the one that was
// on screen before, as a browser does when a tab is closed.
//
// Not when a program ends by itself: the user may be typing into it at that
// moment, and the next key would go to another session.
//
// Depends on globals: openSessions, activeSessionId, activeTab, gridViewActive,
// terminalArea (app.js), showSession (terminal-manager.js), ignoreHeldKey (quick-switcher.js)

const SessionRecent = (() => {
  let recent = []; // session ids, the newest last
  const leaving = new Set(); // stopped from this window

  function note(id) {
    recent = [...recent.filter((other) => other !== id), id].slice(-200);
  }

  function rekey(oldId, newId) {
    recent = recent.map((id) => (id === oldId ? newId : id));
    if (leaving.delete(oldId)) leaving.add(newId);
  }

  /** The one shown last that is still open here, or null. Not one that was told to stop: it takes no more keys. */
  function previous(goneId, open) {
    return recent.findLast((id) => id !== goneId && !leaving.has(id) && open.has(id) && !open.get(id).closed) || null;
  }

  /** Call when the pane has just become empty. Shows the previous session, and says whether there was one. */
  function fill(goneId) {
    if (activeSessionId || gridViewActive || activeTab !== 'sessions' || terminalArea.style.display === 'none') return false;
    const id = previous(goneId, openSessions);
    if (!id) return false;
    ignoreHeldKey(); // the Enter that said "Stop" may still be down
    showSession(id);
    return true;
  }

  return { note, rekey, previous, fill, leave: (id) => leaving.add(id), wasLeft: (id) => leaving.delete(id) };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SessionRecent;
