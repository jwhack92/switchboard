// What a session at work changes in the lists is when it was last used and how many messages it has.
//
// Main says only that ('projects-changed' with the reason 'activity' and the sessions), and it is put
// into the lists this window has. Before, every window read all of them again for it: with twenty
// sessions at work forty times a minute, each time for all sessions there are. What a change does to
// the order is done here as main does it (session-cache.js, projects.js): the one that was used goes
// up to its place, and so do its folder and its project.
//
// Anything that does not fit is a reason to read the lists after all: a session this window does not
// know, or one that is older than it was. So is an old list: they also hold what is on disk in a
// project folder, which nobody tells of.
//
// Loaded before app.js.
(function () {
  'use strict';

  const READ_AGAIN_MS = 10000;

  const timeOf = (session) => new Date(session?.modified || 0).getTime() || 0;

  /** Moves an item up to before the first one that was used earlier. */
  function moveUp(list, item, usedMs, msOf) {
    const at = list.indexOf(item);
    if (at < 1) return;
    const to = list.findIndex((other, i) => i === at || msOf(other) < usedMs);
    if (to < at) list.splice(to, 0, ...list.splice(at, 1));
  }

  /**
   * sessions   id -> the session, the same object in all lists
   * lists()    { folders: [[{ projectPath, sessions }]], trees: [{ projects }] }, each newest first
   */
  function create({ sessions, lists, now = () => performance.now() }) {
    const told = new Map(); // id -> { sessionId, modified, messageCount }, the latest
    let readAt = -Infinity;

    function put({ sessionId, modified, messageCount }, { folders, trees }) {
      const session = sessions.get(sessionId);
      Object.assign(session, { modified, messageCount });
      const usedMs = timeOf(session);
      for (const list of folders) {
        const folder = list.find((one) => one.projectPath === session.projectPath);
        if (!folder?.sessions.includes(session)) continue; // archived, or a run that is not listed
        moveUp(folder.sessions, session, usedMs, timeOf);
        moveUp(list, folder, usedMs, (other) => timeOf(other.sessions[0]));
      }
      for (const tree of trees) {
        for (const project of tree?.projects || []) {
          const held = [project.sessions, ...(project.tracks || []).map((track) => track.sessions)].find((list) => list?.includes(session));
          if (!held) continue;
          moveUp(held, session, usedMs, timeOf);
          if (!(project.lastActivity > modified)) project.lastActivity = modified;
          // The active ones come first. The others stand by when they were changed themselves.
          if (project.status === 'active') moveUp(tree.projects, project, usedMs, (other) => (other.status === 'active' ? timeOf({ modified: other.lastActivity || other.modified }) : -Infinity));
          break;
        }
      }
    }

    return {
      /** What main said. Kept until the lists are drawn the next time. */
      note(rows) { for (const row of rows || []) told.set(row.sessionId, row); },
      /** The lists are about to be asked for: what main said until now is in the answer. */
      reading() { told.clear(); readAt = -Infinity; },
      /** The answer is here. One that does not come leaves the lists old, and the next change reads them. */
      read() { readAt = now(); },
      /** Puts it into the lists. False: they have to be read, and nothing was changed. */
      apply() {
        if (now() - readAt >= READ_AGAIN_MS) return false;
        const rows = [...told.values()];
        if (!rows.every((row) => sessions.has(row.sessionId) && timeOf(row) >= timeOf(sessions.get(row.sessionId)))) return false;
        const all = lists();
        for (const row of rows) put(row, all);
        told.clear();
        return true;
      },
    };
  }

  const api = { create, READ_AGAIN_MS };
  if (typeof window !== 'undefined') window.SessionActivity = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
