// unsaved-reload.js: text that was typed in a file and not saved outlives a
// reload of the page.
//
// Ctrl+R outside a terminal and View > Reload load the page again, and asked
// nothing: whatever was not saved in the file panel, a plan or a project's file
// was gone. It is kept in the session storage, which is this window's own and
// goes with it, and comes back when its file is opened again, with the notice
// that says so (viewer-panel.js _takeDraft).
//
// Depends on: ViewerPanel, unsavedIn (viewer-panel.js), filePanelState
// (file-panel.js), showStatusNote (status-note.js).
(function () {
  const KEY = 'unsavedText';
  const NOTE_MS = 20000;

  /** Every unsaved text of this page: [{ filePath, text, base }]. */
  function collect() {
    const found = [];
    const add = (filePath, text, doc) => { if (text !== null && text !== doc.base) found.push({ filePath, text, base: doc.base }); };
    const addSnapshot = (snapshot) => { if (snapshot) add(snapshot.filePath, unsavedIn(snapshot), snapshot.doc); };
    for (const panel of ViewerPanel.all) {
      if (panel.isDirty()) add(panel.filePath, panel.getContent(), panel._doc);
      panel._back.forEach(addSnapshot);
      for (const [filePath, draft] of panel._drafts) add(filePath, draft.text, draft.doc);
      for (const [filePath, drafts] of panel._aside) for (const draft of drafts) add(filePath, draft.text, draft.doc);
    }
    for (const state of filePanelState.values()) for (const tab of state.tabs.tabs) addSnapshot(tab.snapshot);
    // What came over the last reload and was not looked at since.
    for (const [filePath, drafts] of ViewerPanel.reloaded) for (const draft of drafts) add(filePath, draft.text, draft.doc);
    return found;
  }

  window.unsavedTexts = collect;

  function keep() {
    try {
      const found = collect();
      if (found.length) sessionStorage.setItem(KEY, JSON.stringify(found));
    } catch (err) {
      console.warn('[viewer] the unsaved text could not be kept for the reload', err);
    }
  }

  function takeBack() {
    let found = [];
    try { found = JSON.parse(sessionStorage.getItem(KEY)) || []; } catch {}
    sessionStorage.removeItem(KEY);
    for (const { filePath, text, base } of found) {
      ViewerPanel.reloaded.set(filePath, [...(ViewerPanel.reloaded.get(filePath) || []), { text, doc: { base, failed: '' } }]);
    }
    const names = [...ViewerPanel.reloaded.keys()].map((filePath) => filePath.split(/[\\/]/).pop()).sort();
    if (!names.length) return;
    const list = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : names[0];
    showStatusNote({ key: 'unsaved', text: `Unsaved text in ${list} was kept. Open the file again to see it.`, ms: NOTE_MS });
  }

  addEventListener('pagehide', keep);
  takeBack();
})();
