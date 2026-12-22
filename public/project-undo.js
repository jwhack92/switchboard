// project-undo.js: the line after something was taken away in the Projects tab,
// with Undo (projects-view.js). Main has the rows as they were (projects.js
// undoRemoval) and answered with a number for them.
//
// Depends on globals: showStatusNote (status-note.js), alertDialog (dialogs.js),
// loadProjects (app.js)

const REMOVED_UNDO_MS = 10000;

/** undo: the number from main; without one the line has no button. No key: a second removal must not take Undo from the first. */
function noteRemoved(text, undo) {
  showStatusNote({ text, ms: REMOVED_UNDO_MS, action: undo ? { label: 'Undo', run: () => undoRemoved(undo) } : null });
}

async function undoRemoved(undo) {
  let result;
  try { result = await window.api.undoProjectRemoval(undo); } catch (err) { result = { error: err.message }; }
  await loadProjects();
  if (result?.error) await alertDialog(result.error, { title: 'Not undone' });
}
