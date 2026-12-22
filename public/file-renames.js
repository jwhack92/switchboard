// file-renames.js: a file or a folder was renamed in a project's file list. The
// other places of this window that show the file follow, so that unsaved text
// stays and is saved where the file is now.
//
// The Files tab does this for itself (applyProjectFileAction in
// projects-view.js). file-actions.js calls both after a rename here; main tells
// the other windows, and there it is the listener below that does.
//
// Uses, when it runs: remapFileActionPath (file-actions.js), ViewerPanel,
// moveTabs and renderPanel (file-panel.js).

async function applyBrowserFileAction(change) {
  if (!change.newFilePath) return;
  const newPath = (filePath) => remapFileActionPath(filePath, change);
  await Promise.all([...ViewerPanel.all].map((panel) => panel.saveDone()));

  // Without a pause in between: a tab and the viewer that shows it must never
  // have two different paths. The tabs first: the text of one that gives way
  // to a renamed file is then in the viewer when that learns the new names.
  const redraw = moveTabs(newPath);
  for (const panel of ViewerPanel.all) panel.relocate(newPath);
  if (redraw) renderPanel();
}

window.api.onProjectEntryRenamed?.((change) => Promise.all([applyProjectFileAction(change), applyBrowserFileAction(change)]));
