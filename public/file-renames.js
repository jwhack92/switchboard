// file-renames.js: a file or a folder was renamed in a project's file list. The
// other places of this window that show the file follow, so that unsaved text
// stays and is saved where the file is now.
//
// The Files tab does this for itself (applyProjectFileAction in
// projects-view.js). file-actions.js calls both after a rename here; main tells
// the other windows, and there it is the listener below that does.
//
// Uses, when it runs: remapFileActionPath (file-actions.js), ViewerPanel,
// filePanelState and basename (file-panel.js).

async function applyBrowserFileAction(change) {
  if (!change.newFilePath) return;
  const newPath = (filePath) => remapFileActionPath(filePath, change);
  await Promise.all([...ViewerPanel.all].map((panel) => panel.saveDone()));

  // From here to the last panel without a pause: a tab and the viewer that
  // keeps its text must never have two different paths.
  const pages = [];
  for (const state of filePanelState.values()) {
    for (const tab of [state.currentTab, ...state.covered]) {
      if (!tab?.filePath || newPath(tab.filePath) === tab.filePath) continue;
      tab.filePath = newPath(tab.filePath);
      if (tab.type === 'file') tab.label = basename(tab.filePath);   // a diff has the name Claude gave it
      if (tab.previewUrl) pages.push(tab);
    }
  }
  for (const panel of ViewerPanel.all) panel.relocate(newPath);

  // The address of an HTML page has the old path in it.
  for (const tab of pages) {
    const result = await window.api.readFileForPanel(tab.filePath).catch(() => null);
    tab.previewUrl = result?.previewUrl;
  }
}

window.api.onProjectEntryRenamed?.((change) => Promise.all([applyProjectFileAction(change), applyBrowserFileAction(change)]));
