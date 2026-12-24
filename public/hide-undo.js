// hide-undo.js: hides a folder from the lists and says so, with Undo, as the
// line after an archive does (archive-undo.js). Nothing is deleted, so nothing
// is asked first. The line has no key: that of a second folder must not take Undo
// from the first, which comes back when the second is undone or gone.
//
// Depends on globals: showStatusNote (status-note.js), alertDialog (dialogs.js),
// loadProjects, cachedAllProjects (app.js)

const HIDE_UNDO_MS = 8000;

/** what: 'folder' or 'worktree', for the messages. Answers whether it is hidden. */
async function hideFolder(projectPath, name, what = 'folder') {
  let result;
  try { result = await window.api.removeProject(projectPath); } catch (err) { result = { error: err.message }; }
  if (result?.error) {
    await alertDialog(`The ${what} is still in the list. ${result.error}\n\nTry it again.`, { title: 'Not hidden' });
    return false;
  }
  loadProjects();
  showStatusNote({
    text: `Hid the ${what} “${name}”. “Add folder…” shows it again`,
    ms: HIDE_UNDO_MS,
    action: { label: 'Undo', run: () => undoHide(projectPath, name, what), still: () => !cachedAllProjects.some((one) => one.projectPath === projectPath) },
  });
  return true;
}

async function undoHide(projectPath, name, what) {
  let result;
  try { result = await window.api.unhideProject(projectPath); } catch (err) { result = { error: err.message }; }
  if (result?.error) {
    await alertDialog(`The ${what} “${name}” is still hidden. ${result.error}\n\nAdd it again with “Add folder…”: ${projectPath}`, { title: 'Not shown again' });
    return;
  }
  loadProjects();
}
