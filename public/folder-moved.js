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
      + (schedules ? ' The tasks that are on run in the new folder from now on.' : '')
      + (sessions ? ` ${plural(sessions, 'session')} of the project stay${sessions === 1 ? 's' : ''} in it.` : '');
  }

  const questionText = (from, to, count) => `${from}\nis now\n${to}\n\n${countText(count)} Switchboard cannot take this back.\n\nThe sessions of the old folder stay listed under it, and open only when there is a folder there. No file is moved or changed on the disk, but for the CLAUDE.md and AGENTS.md of a project, which name its folders.`;

  async function choose(from) {
    const chosen = await window.api.browseFolder();
    if (!chosen) return;
    const asked = await window.api.countFolderMoved(from, chosen);
    if (!asked.ok) { await alertDialog(asked.error, { title: 'Nothing was changed' }); return; }
    if (!await confirmDialog(questionText(from, asked.to, asked.count), { title: 'Was this folder moved?', confirm: 'Yes, use the new folder' })) return;
    const done = await window.api.folderMoved(from, chosen);
    if (!done.ok) { await alertDialog(done.error, { title: 'Nothing was changed' }); return; }
    // The new folder gets a group in the list, also while it has no session.
    const added = await window.api.addProject(done.to);
    await loadProjects({ resort: true });
    if (added?.error) await alertDialog(`The folder is not in the list yet: ${added.error}`);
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
      const path = /^The folder ([\s\S]+) does not exist any more\.$/.exec(reason)?.[1];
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
