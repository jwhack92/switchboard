// --- "Choose the folder…": a folder that was moved or renamed -----------------------
//
// Stands where a session did not open because its folder does not exist any more
// (open-failure.js). What Switchboard keeps for the folder goes to the chosen one
// (folder-moved.js in the root says what, and what stays).
//
// Reads when called: confirmDialog, alertDialog (dialogs.js), loadProjects (app.js),
// WORKTREE_PATH (worktree-groups.js)

(function () {
  'use strict';

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /** What moves, in words. count: from main. */
  function countText({ settings, schedules, prompts, projects, sessions }) {
    const parts = [
      'its place in the list',
      settings && 'its settings',
      schedules && plural(schedules, 'scheduled task'),
      prompts && plural(prompts, 'saved prompt'),
      projects && `the folder of ${plural(projects, 'project')}`,
    ].filter(Boolean);
    const list = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0];
    return `This goes along: ${list}.`
      + (sessions ? ` ${plural(sessions, 'session')} of the project stay${sessions === 1 ? 's' : ''} in it.` : '');
  }

  const questionText = (from, count) => `Instead of ${from}.\n${countText(count)} Its sessions stay under the old one, and open only when that is there. This cannot be undone.`;

  async function choose(from) {
    const chosen = await window.api.browseFolder();
    if (!chosen) return;
    const asked = await window.api.countFolderMoved(from, chosen);
    if (!asked.ok) { await alertDialog(asked.error, { title: 'Nothing was changed' }); return; }
    if (!await confirmDialog(questionText(from, asked.count), { title: `Use ${asked.to} from now on?`, confirm: 'Use the new folder', danger: true })) return;
    const done = await window.api.folderMoved(from, chosen);
    if (!done.ok) { await alertDialog(done.error, { title: 'Nothing was changed' }); return; }
    // The new folder gets a group in the list, also while it has no session.
    const added = await window.api.addProject(done.to);
    await loadProjects({ resort: true });
    if (added?.error) await alertDialog(added.error, { title: 'The folder is not in the list yet' });
  }

  /** The folder to choose for, or null. A worktree that is gone while its project is there was removed, not moved. */
  async function goneFolder(path) {
    const parent = WORKTREE_PATH.exec(path)?.[1];
    if (!parent) return path;
    return await window.api.folderExists(parent) ? null : goneFolder(parent);
  }

  const api = {
    countText,
    questionText,
    goneFolder,
    /** reason: what the panel says. button(className, label, onClick) adds one to it. */
    async offer(reason, button) {
      const path = /^This folder no longer exists: ([\s\S]+)$/.exec(reason)?.[1];
      const from = path && await goneFolder(path);
      if (!from) return;
      let working = false;
      button('', 'Choose the folder\u2026', async () => {
        if (working) return;
        working = true;
        try { await choose(from); } catch (err) { await alertDialog(err.message, { title: 'The folder was not changed' }); } finally { working = false; }
      });
    },
  };
  if (typeof window !== 'undefined') window.FolderMoved = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
