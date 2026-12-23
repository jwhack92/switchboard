// review-place.js: where the changes of a session can be reviewed and committed.
//
//   placeToReview(sessionId, paths, title)
//       { projectId, folderPath, inside } for reviewChanges (changed-by.js), or null
//       when there is none; then the user knows why.
//
// The Changes view belongs to a project, and most folders are in none. The way there
// was: read that, close two boxes, make a project, find the folder again, open its Git
// tab. Here it is one question. It is asked, because a project gets a folder of its own.
//
// Depends on globals: confirmDialog, alertDialog (dialogs.js), loadProjects (app.js).

async function placeToReview(sessionId, paths, title = 'Review changes') {
  const ask = (call) => call.catch((err) => ({ error: err.message }));
  const place = await ask(window.api.sessionReviewPlace(sessionId, paths));
  if (place && !place.error) return place;
  const repo = place ? null : await ask(window.api.sessionReviewRepo(paths));
  const error = place?.error || repo?.error;
  if (error || !repo) {
    await alertDialog(error || 'None of these files is in a Git repository, so there are no changes to show.', { title });
    return null;
  }
  const name = repo.folderPath.split(/[\\/]/).filter(Boolean).pop() || repo.folderPath;
  const question = `Changes are shown and committed in a project, and “${name}” is in none yet. Make a project of it?\n\nNothing in the folder changes. The project keeps its brief in a folder of its own.`;
  if (!await confirmDialog(question, { title, confirm: 'Make the project' })) return null;
  const made = await ask(window.api.createProject({ name, folders: [{ path: repo.folderPath, mode: 'in-place' }] }));
  if (made?.error || !made?.project) {
    await alertDialog(made?.error || 'The project was not made.', { title });
    return null;
  }
  await loadProjects();
  return { projectId: made.project.id, ...repo };
}

if (typeof module !== 'undefined' && module.exports) module.exports = { placeToReview };
