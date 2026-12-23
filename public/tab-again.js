// tab-again.js: a click on the tab that is open already. Settings, a message history or a
// note can lie over what the tab shows, and the click seemed to do nothing. Now what the
// tab is for comes back.
//
// Plans and Agent files have only a list: there the Settings go, and the note is left.
//
// Reads when called: showSessionsArea, the elements of the views (app.js), hideAllViewers
// (plans-memory-view.js), uncoverPage, isViewShown (view-history.js), closeSettingsViewer
// (settings-panel.js), showProjectHome (projects-view.js)

function showTabAgain(name) {
  if (isViewShown(settingsViewer) && name !== 'sessions') closeSettingsViewer({ isKept: true });
  if (name === 'sessions') {
    if (!isViewShown(terminalArea)) showSessionsArea();
  } else if (name === 'stats') {
    if (!isViewShown(statsViewer)) uncoverPage(statsViewer);
  } else if (name === 'projects') {
    if (![jsonlViewer, planViewer, memoryViewer, statsViewer].some(isViewShown)) return;
    hideAllViewers();
    showProjectHome();
  }
}

if (typeof module !== 'undefined' && module.exports) module.exports = { showTabAgain };
