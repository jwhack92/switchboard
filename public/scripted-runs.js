// scripted-runs.js: runs of "claude -p" and of the Agent SDK are not listed.
//
// A script or a CI job starts them by the dozen, nobody goes on with them, and
// between them the sessions of the user are hard to find. Their transcripts say
// what they are (harnesses/claude.js, `scripted`). A line of the View menu shows
// them (view-menu.js); it is there only when there is something to show. Search,
// the quick switcher and the Projects tab follow it.
//
// One that is pinned, named or put into a project, or open in this window, stays listed.

/**
 *   isOpen(id)  whether this window has the session open, or it runs
 *   reload()    reads the lists again
 *   onChange()  how many there are, or whether they are shown, may be different now
 */
function createScriptedRuns({ isOpen, reload, onChange = () => {} }) {
  let shown = false;
  const runs = {
    count: 0,
    isShown: () => shown,
    toggle() {
      shown = !shown;
      onChange();
      reload();
    },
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
      return !shown && !session.starred && !session.name && !session.projectId && !isOpen(session.sessionId);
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
    runs.count = found.size;
    onChange();
  }

  return runs;
}

if (typeof module !== 'undefined') module.exports = { createScriptedRuns };
