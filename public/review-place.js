// review-place.js: where the changes of a session can be reviewed and committed.
//
//   reviewPlaceOf(sessionId, paths)
//       { projectId, folderPath, inside } for reviewChanges (changed-by.js), or
//       { error } with the reason when there is none
//   placeToReview(sessionId, paths, title)
//       the same place, or null, and then the user was told why
//
// A folder that belongs to a project made by hand is shown in the Git tab of that project.
// Any other repository is shown on the page Changes (changes-page.js); its id is that of the
// folder (known-folders.js). Nothing is asked for it, and no project is made.
//
// Depends on globals: alertDialog (dialogs.js).

async function reviewPlaceOf(sessionId, paths) {
  try {
    const place = await window.api.sessionReviewPlace(sessionId, paths) || await window.api.sessionReviewRepo(paths, sessionId);
    if (!place) return { error: 'None of these files is in a Git repository, so there are no changes to show.' };
    if (place.unknown) return { error: 'No session known here has worked in the repository of these files.' };
    return place;
  } catch (err) { return { error: err.message }; }
}

async function placeToReview(sessionId, paths, title = 'Review changes') {
  const place = await reviewPlaceOf(sessionId, paths);
  if (!place.error) return place;
  await alertDialog(place.error, { title });
  return null;
}

if (typeof module !== 'undefined' && module.exports) module.exports = { reviewPlaceOf, placeToReview };
