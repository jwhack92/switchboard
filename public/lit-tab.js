// lit-tab.js: a click on the sidebar tab that is lit already.
//
// Settings, a message history or a page opened from the list lie over what the tab
// shows, while the tab stays lit. The click on it did nothing then, though it says
// "Sessions" and the sessions were not to be seen. Now it brings them back, and
// nothing in the list moves. A click while nothing covers them still does nothing.
//
// The tab Projects always opens the overview of all projects (projects-overview.js).
//
// What was typed in the settings is kept, as when another tab is clicked: Back leads there.
//
// Reads when called: activeTab, gridViewActive, activeSessionId, activeTaskView, openSessions,
// the elements of the views (app.js), hideAllViewers (plans-memory-view.js), SessionRecent
// (session-recent.js), showSession, fitAndScroll (terminal-manager.js), markGridCardAgain
// (grid-view.js), isViewShown, uncoverPage (view-history.js), openedNote (note-view.js),
// takeViewTurn (view-turn.js), ProjectsOverview (projects-overview.js), ChangesPage (changes-page.js).

/** The terminals, or the grid, in place of whatever page is there. */
function showTerminalsAgain() {
  hideAllViewers();
  if (gridViewActive) {
    // Grid is still set up — just re-show it and refit
    placeholder.style.display = 'none';
    terminalHeader.style.display = 'none';
    gridViewer.style.display = 'block';
    for (const entry of openSessions.values()) {
      if (!entry.closed) fitAndScroll(entry);
    }
    markGridCardAgain();
  } else if (activeSessionId && openSessions.has(activeSessionId)) {
    showSession(activeSessionId);
  } else if (activeTaskView || !SessionRecent.fill(null)) { // the one from before the project; a task log stays
    placeholder.style.display = '';
  }
}

/** Is another page over what the lit tab shows? */
function isTabCovered() {
  if (activeTab === 'sessions') return !isViewShown(terminalArea);
  if (activeTab === 'stats') return !isViewShown(statsViewer); // the grid or a session can have come by its key
  if (activeTab === 'changes') return !globalThis.ChangesPage?.isOpen();
  return isViewShown(settingsViewer) || isViewShown(jsonlViewer) || !!globalThis.AskPage?.isOpen() || !!globalThis.FolderPage?.isOpen() || !!globalThis.ProjectsOverview?.isOpen();
}

function showLitTab() {
  if (!isTabCovered()) return;
  takeViewTurn(); // a session that opens late stays behind this
  if (activeTab === 'stats') uncoverPage(statsViewer);
  else if (activeTab === 'changes') window.ChangesPage.show();
  else if (activeTab !== 'sessions' && openedNote) uncoverPage(openedNote.kind === 'plan' ? planViewer : memoryViewer);
  else showTerminalsAgain();
}
