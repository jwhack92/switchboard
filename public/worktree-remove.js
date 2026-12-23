// worktree-remove.js: a worktree of the list of sessions is merged or removed from
// its own menu there. The Worktrees view (git-worktrees-view.js) needs a project for
// the same, and most folders are in none.
//
//   WorktreeRemove.merge(folder)    "Merge into…", which offers to remove it afterwards
//   WorktreeRemove.remove(folder)   asks, and removes it. The branch stays
//
// What can go is decided in main (git-worktrees.js), as for the view. A session that
// rests at an empty prompt is not in the way: it is stopped first, for its conversation
// stays. One that works, asks, has text at its prompt or is in another window is. The
// question names each one that is stopped, no other one is, and none before main has
// looked once more and found nothing against removing the worktree.
//
// Depends on globals, when called: GitLand (git-land.js), GitWorktrees
// (git-worktrees-view.js), sessionMap, activePtyIds, openSessions, stopSessionPlain,
// refreshSidebar (app.js), sessionSignals (signals-client.js), SessionState,
// archiveAsks, archivedName (archive-undo.js), samePathKey (worktree-groups.js),
// confirmDialog, alertDialog (dialogs.js), showStatusNote (status-note.js),
// pathBasename (projects-view.js), window.api.

(function () {
  'use strict';

  const busy = new Set();
  const MOST_NAMES = 5; // in one sentence

  const ask = async (action, known, tree, ...args) => {
    try { return await window.api.gitWorktrees(action, null, known, tree, ...args); } catch (err) { return { ok: false, error: err.message }; }
  };

  const quoted = (sessions) => {
    const names = sessions.slice(0, sessions.length > MOST_NAMES + 1 ? MOST_NAMES : undefined).map((session) => `“${archivedName(session)}”`);
    if (names.length < sessions.length) names.push(`${sessions.length - names.length} more`);
    return names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
  };

  function runningIn(folder) {
    const key = samePathKey(folder);
    return [...sessionMap.values()].filter((session) => activePtyIds.has(session.sessionId) && samePathKey(session.projectPath || '') === key);
  }

  /** It works, asks, holds text at its prompt or cannot be seen here, or it goes on by itself once a limit of the plan is over. */
  const isInTheWay = (session) => archiveAsks(session, { typed: false }) || !!sessionSignals.get(session.sessionId)?.limit?.goOn;

  /** The sessions that run in it and rest: all of them, or none when another one runs there too. */
  function resting(folder) {
    const running = runningIn(folder);
    return running.some(isInTheWay) ? [] : running;
  }

  /** Why a session in it is not stopped for this, one line for each. Main only counts them. */
  function inTheWay(folder) {
    return runningIn(folder).filter(isInTheWay).map((session) => {
      const { sessionId } = session;
      const signals = sessionSignals.get(sessionId);
      const why = signals?.isTerminal ? 'is a terminal. Close it first.'
        : signals?.needsYou ? 'asks you something. Answer it, or stop it.'
          : signals?.limit?.goOn ? 'goes on by itself when the limit of your plan is over. Stop it first.'
            : SessionState.turnOf(signals).running ? 'is working. Wait for it, or stop it.'
              : openSessions.has(sessionId) ? 'has text at its prompt, or something of it still runs. Look at it, or stop it.'
                : 'is not open in this window, so its prompt cannot be seen from here. Open it here, or stop it.';
      return `“${archivedName(session)}” ${why}`;
    });
  }

  const isSame = (now, asked) => now.length === asked.length && now.every((session) => asked.some(({ sessionId }) => sessionId === session.sessionId));

  /**
   * Stops those the question named, and only once nothing else is against removing it: what
   * stops a session for a worktree that then stays has taken something for nothing.
   * Answers why it did not come to that, or ''.
   */
  async function stopThose(those, folder, known, check, seen) {
    if (!isSame(resting(folder), those)) return CHANGED;
    const ready = await ask('check', known, check.path, { atRest: those.map((session) => session.sessionId), seen });
    if (!ready.ok) return `${ready.error}\n\nNo session was stopped.`;
    // That took a look through the whole folder.
    if (!isSame(resting(folder), those)) return CHANGED;
    const stopped = [];
    try {
      for (const session of those) {
        if (!await stopSessionPlain(session.sessionId)) return [`${quoted([session])} did not stop, so the worktree stays.`, wasStopped(stopped)].filter(Boolean).join('\n\n');
        activePtyIds.delete(session.sessionId);
        stopped.push(session);
      }
    } finally { refreshSidebar(); }
    return '';
  }
  const CHANGED = 'The sessions in it are doing something else than when you were asked: one began, ended, or is not at rest any more. Nothing was stopped or removed.';
  const wasStopped = (sessions) => (sessions.length ? `${quoted(sessions)} ${sessions.length === 1 ? 'was' : 'were'} stopped before that. A click in the list starts ${sessions.length === 1 ? 'it' : 'them'} again.` : '');

  /**
   * known: a folder of the same repository that a session was in, for main; without it the worktree itself.
   * Not twice at the same time: the look reads the whole folder.
   */
  async function remove(folder, known = folder) {
    if (busy.has(folder)) return;
    busy.add(folder);
    const name = pathBasename(folder);
    const notRemoved = async (why) => { await alertDialog(why, { title: `“${name}” was not removed` }); };
    try {
      const those = resting(folder);
      const check = await ask('check', known, folder, { atRest: those.map((session) => session.sessionId) });
      if (!check.ok || check.stays.length) {
        await alertDialog(check.ok ? [...check.stays, ...inTheWay(folder)].join('\n\n') : check.error, { title: `“${name}” cannot be removed` });
        return;
      }
      const one = those.length === 1;
      const stops = those.length ? `${quoted(those)} ${one ? 'rests in it, and is' : 'rest in it, and are'} stopped first.` : '';
      const question = [stops, GitWorktrees.questionFor(check)].filter(Boolean).join('\n');
      const title = `Remove the worktree “${name}”?`;
      const confirm = those.length ? 'Stop and remove' : 'Remove';
      if (!await confirmDialog(question, { title, confirm, danger: true })) return;
      const seen = { branch: check.branch, head: check.head, question: check.question };
      const why = those.length ? await stopThose(those, folder, known, check, seen) : '';
      if (why) { await notRemoved(why); return; }
      const result = await ask('remove', known, check.path, seen);
      if (!result.ok) { await notRemoved([result.error, wasStopped(those)].filter(Boolean).join('\n\n')); return; }
      GitWorktrees.changed();
      const stopped = those.length ? ` ${quoted(those)} ${one ? 'was' : 'were'} stopped.` : '';
      showStatusNote({ key: 'worktree-removed', text: `Removed the worktree “${name}”.${stopped}${check.branch ? ` The branch “${check.branch}” stays.` : ''}`, ms: 8000 });
    } finally { busy.delete(folder); }
  }

  const merge = (folder) => GitLand.open({ place: { folder }, remove: (tree) => remove(tree, folder) });

  const api = { merge, remove, resting };
  if (typeof window !== 'undefined') window.WorktreeRemove = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
