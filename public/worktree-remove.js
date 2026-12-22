// worktree-remove.js: a worktree of the list of sessions is merged or removed from
// its own menu there. The Worktrees view (git-worktrees-view.js) needs a project for
// the same, and most folders are in none.
//
//   WorktreeRemove.merge(folder)    "Merge into…", which offers to remove it afterwards
//   WorktreeRemove.remove(folder)   asks, and removes it. The branch stays
//
// What can go is decided in main (git-worktrees.js), as for the view. A session that
// rests at an empty prompt is not in the way: it is stopped first, for its conversation
// stays. One that works, asks, or is in another window is, and main says so.
//
// Depends on globals, when called: GitLand (git-land.js), GitWorktrees
// (git-worktrees-view.js), sessionMap, activePtyIds, stopSessionPlain, refreshSidebar
// (app.js), archiveAsks (archive-undo.js), samePathKey (worktree-groups.js),
// confirmDialog, alertDialog (dialogs.js), showStatusNote (status-note.js),
// pathBasename (projects-view.js), window.api.

(function () {
  'use strict';

  const busy = new Set();

  const ask = async (action, known, tree, ...args) => {
    try { return await window.api.gitWorktrees(action, null, known, tree, ...args); } catch (err) { return { ok: false, error: err.message }; }
  };

  /** The sessions that run in it and rest: all of them, or none when another one runs there too. */
  function resting(folder) {
    const key = samePathKey(folder);
    const running = [...sessionMap.values()].filter((session) => activePtyIds.has(session.sessionId) && samePathKey(session.projectPath || '') === key);
    return running.some(archiveAsks) ? [] : running;
  }

  /**
   * known: a folder of the same repository that a session was in, for main; without it the worktree itself.
   * Not twice at the same time: the look reads the whole folder.
   */
  async function remove(folder, known = folder) {
    if (busy.has(folder)) return;
    busy.add(folder);
    const name = pathBasename(folder);
    try {
      const those = resting(folder);
      const check = await ask('check', known, folder, { atRest: those.length });
      if (!check.ok || check.stays.length) {
        await alertDialog(check.ok ? check.stays.join('\n\n') : check.error, { title: `“${name}” cannot be removed` });
        return;
      }
      const stops = !those.length ? '' : those.length === 1 ? 'The session in it rests. It is stopped first, and its conversation stays.'
        : `${those.length} sessions in it rest. They are stopped first, and their conversations stay.`;
      const question = [GitWorktrees.questionFor(check), stops].filter(Boolean).join('\n\n');
      const title = `Remove the worktree “${name}”?`;
      if (!await confirmDialog(question, { title, confirm: 'Remove', danger: true })) return;
      // Asked again: one can have begun to work while the question was open. Then main refuses.
      const now = resting(folder);
      for (const session of now) if (await stopSessionPlain(session.sessionId)) activePtyIds.delete(session.sessionId);
      if (now.length) refreshSidebar();
      const result = await ask('remove', known, check.path, { branch: check.branch, head: check.head, question: check.question });
      if (!result.ok) { await alertDialog(result.error, { title: `“${name}” was not removed` }); return; }
      GitWorktrees.changed();
      showStatusNote({ key: 'worktree-removed', text: `Removed the worktree “${name}”. Its branch and its conversations stay.`, ms: 8000 });
    } finally { busy.delete(folder); }
  }

  const merge = (folder) => GitLand.open({ place: { folder }, remove: (tree) => remove(tree, folder) });

  const api = { merge, remove, resting };
  if (typeof window !== 'undefined') window.WorktreeRemove = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
