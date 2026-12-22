// scripted-runs.js: runs of "claude -p" and of the Agent SDK are not listed.
//
// A script or a CI job starts them by the dozen, nobody goes on with them, and
// between them the sessions of the user are hard to find. Their transcripts say
// what they are (harnesses/claude.js, `scripted`). The button beside the filters
// shows them; it is there only when there is something to show. Search, the
// quick switcher and the Projects tab follow it.
//
// One that is pinned, or open in this window, stays listed.

/**
 *   button      the filter button
 *   isOpen(id)  whether this window has the session open, or it runs
 *   reload()    reads the lists again
 */
function createScriptedRuns({ button, isOpen, reload }) {
  let shown = false;
  const runs = {
    /** The sessions the last leaveOut() took away. Each once. */
    leftOut: [],
    leaveOut,
  };

  /**
   * Takes them out of the folder lists and the project trees, in place. A folder that had
   * nothing else goes too, as one whose sessions are all archived does; an empty one stays.
   */
  function leaveOut(folderLists, trees) {
    const found = new Map();
    const goes = (session) => {
      if (!session.scripted) return false;
      found.set(session.sessionId, session);
      return !shown && !session.starred && !isOpen(session.sessionId);
    };
    const out = new Set();
    const without = (sessions) => sessions.filter((session) => {
      if (!goes(session)) return true;
      out.add(session);
      return false;
    });
    for (const list of folderLists) {
      const kept = list.filter((folder) => {
        const before = folder.sessions.length;
        folder.sessions = without(folder.sessions);
        return folder.sessions.length > 0 || !before;
      });
      list.splice(0, list.length, ...kept);
    }
    for (const tree of trees) {
      for (const project of tree?.projects || []) {
        const parts = [project, ...(project.tracks || [])];
        for (const part of parts) part.sessions = without(part.sessions);
        project.sessionCount = parts.reduce((sum, part) => sum + part.sessions.length, 0);
      }
    }
    runs.leftOut = [...out];
    paint(found.size);
  }

  function paint(count) {
    button.hidden = !count && !shown;
    button.classList.toggle('active', shown);
    button.setAttribute('aria-pressed', String(shown));
    button.title = `Show scripted runs (${count} of claude -p or the Agent SDK)`;
  }

  button.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 8 4 4-4 4"/><path d="M12 16h7"/></svg>';
  button.addEventListener('click', () => {
    shown = !shown;
    button.classList.toggle('active', shown);
    button.setAttribute('aria-pressed', String(shown));
    reload();
  });
  paint(0);
  return runs;
}

if (typeof module !== 'undefined') module.exports = { createScriptedRuns };
